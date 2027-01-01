// Turn an old video (WMV, MPEG, AVI and others) into a WebM that Android shows, without its sound.
//   convert INPUT OUTPUT
// Prints how much is done, 0 to 100, one number per line. Exits with 0 only when OUTPUT is whole.
#include <stdio.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>

#define MOST_WIDTH 1280
#define MOST_HEIGHT 720
#define MOST_SECONDS 1200
#define LEAST_STEP 16 // milliseconds between two pictures: at most 60 a second

static AVFormatContext *in, *out;
static AVCodecContext *reader, *writer;
static AVStream *from, *to;
static struct SwsContext *scale;
static AVFrame *shown;
static AVPacket *packet, *coded;
static int64_t first = AV_NOPTS_VALUE, last = -1;
static int percent = -1;

static int fail(const char *what, int code) {
    fprintf(stderr, "%s: %s\n", what, code < 0 ? av_err2str(code) : "not possible");
    return 1;
}

static int even(double value) {
    int whole = (int) (value / 2 + .5) * 2;
    return whole < 16 ? 16 : whole;
}

static int start(const AVFrame *frame, const char *path) {
    AVRational shape = av_guess_sample_aspect_ratio(in, from, NULL), rate = av_guess_frame_rate(in, from, NULL);
    double wide = frame->width, high = frame->height, fit = 1, speed = rate.num > 0 && rate.den > 0 ? av_q2d(rate) : 30;
    if (shape.num > 0 && shape.den > 0 && av_q2d(shape) > .5 && av_q2d(shape) < 2) wide *= av_q2d(shape);
    if (wide > MOST_WIDTH) fit = MOST_WIDTH / wide;
    if (high * fit > MOST_HEIGHT) fit = MOST_HEIGHT / high;
    if (speed < 10 || speed > 60) speed = speed < 10 ? 10 : 60;
    const AVCodec *codec = avcodec_find_encoder_by_name("libvpx");
    if (!codec || !(writer = avcodec_alloc_context3(codec))) return AVERROR(ENOMEM);
    writer->width = even(wide * fit);
    writer->height = even(high * fit);
    writer->pix_fmt = AV_PIX_FMT_YUV420P;
    writer->time_base = (AVRational) {1, 1000};
    writer->framerate = av_d2q(speed, 1001000);
    writer->bit_rate = av_clip64((int64_t) (writer->width * writer->height * speed * .16), 800000, 5000000);
    writer->rc_max_rate = writer->bit_rate * 2;
    writer->rc_buffer_size = (int) writer->bit_rate * 2;
    writer->qmin = 4;
    writer->qmax = 46;
    writer->gop_size = (int) (speed * 2); // the player can jump to any two seconds quickly
    writer->thread_count = 4;
    av_opt_set(writer->priv_data, "deadline", "realtime", 0);
    av_opt_set_int(writer->priv_data, "cpu-used", 6, 0);
    av_opt_set_int(writer->priv_data, "lag-in-frames", 0, 0); // all that a realtime-only libvpx allows
    int code = avcodec_open2(writer, codec, NULL);
    if (code < 0) return code;
    if ((code = avformat_alloc_output_context2(&out, NULL, "webm", path)) < 0) return code;
    if (!(to = avformat_new_stream(out, NULL))) return AVERROR(ENOMEM);
    avcodec_parameters_from_context(to->codecpar, writer);
    to->time_base = writer->time_base;
    if ((code = avio_open(&out->pb, path, AVIO_FLAG_WRITE)) < 0) return code;
    if ((code = avformat_write_header(out, NULL)) < 0) return code;
    if (!(shown = av_frame_alloc())) return AVERROR(ENOMEM);
    shown->format = writer->pix_fmt;
    shown->width = writer->width;
    shown->height = writer->height;
    return av_frame_get_buffer(shown, 0);
}

static int write_coded(AVFrame *frame) {
    int code = avcodec_send_frame(writer, frame);
    while (code >= 0) {
        code = avcodec_receive_packet(writer, coded);
        if (code == AVERROR(EAGAIN) || code == AVERROR_EOF) return 0;
        if (code < 0) break;
        av_packet_rescale_ts(coded, writer->time_base, to->time_base);
        coded->stream_index = to->index;
        code = av_interleaved_write_frame(out, coded);
    }
    return code;
}

// Returns 1 when the video is longer than allowed.
static int take(AVFrame *frame, const char *path) {
    int code;
    if (!writer && (code = start(frame, path)) < 0) return code;
    int64_t at = frame->best_effort_timestamp;
    if (at == AV_NOPTS_VALUE) at = last < 0 ? 0 : AV_NOPTS_VALUE;
    else at = av_rescale_q(at, from->time_base, writer->time_base);
    if (at == AV_NOPTS_VALUE) at = last + (int64_t) (1000 / av_q2d(writer->framerate));
    else {
        if (first == AV_NOPTS_VALUE) first = at;
        at -= first;
    }
    if (last >= 0 && at < last + LEAST_STEP) return 0;
    if (at > MOST_SECONDS * 1000LL) return 1;
    scale = sws_getCachedContext(scale, frame->width, frame->height, frame->format,
                                 shown->width, shown->height, shown->format, SWS_BILINEAR, NULL, NULL, NULL);
    if (!scale) return AVERROR(ENOMEM);
    if ((code = av_frame_make_writable(shown)) < 0) return code;
    sws_scale(scale, (const uint8_t *const *) frame->data, frame->linesize, 0, frame->height, shown->data, shown->linesize);
    shown->pts = last = at;
    if ((code = write_coded(shown)) < 0) return code;
    int now = in->duration > 0 ? (int) (at * 100 * (AV_TIME_BASE / 1000) / in->duration) : 0;
    if (now > 99) now = 99;
    if (now > percent) {
        printf("%d\n", percent = now);
        fflush(stdout);
    }
    return 0;
}

int main(int count, char **words) {
    if (count != 3) return fail("usage: convert INPUT OUTPUT", 0);
    av_log_set_level(AV_LOG_ERROR);
    int code = avformat_open_input(&in, words[1], NULL, NULL);
    if (code < 0) return fail("open", code);
    if ((code = avformat_find_stream_info(in, NULL)) < 0) return fail("read", code);
    const AVCodec *codec = NULL;
    int index = av_find_best_stream(in, AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0);
    if (index < 0 || !codec) return fail("video", index);
    from = in->streams[index];
    for (unsigned i = 0; i < in->nb_streams; i++) if ((int) i != index) in->streams[i]->discard = AVDISCARD_ALL;
    if (!(reader = avcodec_alloc_context3(codec))) return fail("memory", 0);
    avcodec_parameters_to_context(reader, from->codecpar);
    reader->pkt_timebase = from->time_base;
    reader->thread_count = 4;
    if ((code = avcodec_open2(reader, codec, NULL)) < 0) return fail("decoder", code);
    AVFrame *frame = av_frame_alloc();
    packet = av_packet_alloc();
    coded = av_packet_alloc();
    if (!frame || !packet || !coded) return fail("memory", 0);
    for (int more = 1; more;) {
        code = av_read_frame(in, packet);
        if (code == AVERROR(EAGAIN)) continue;
        more = code >= 0; // a damaged end is an end
        if (more && packet->stream_index != index) {
            av_packet_unref(packet);
            continue;
        }
        avcodec_send_packet(reader, more ? packet : NULL); // a damaged picture is left out
        av_packet_unref(packet);
        while (avcodec_receive_frame(reader, frame) >= 0) {
            code = take(frame, words[2]);
            av_frame_unref(frame);
            if (code < 0) return fail("convert", code);
            if (code > 0) more = 0;
        }
    }
    if (!writer || last < 0) return fail("no pictures", 0);
    if ((code = write_coded(NULL)) < 0) return fail("finish", code);
    if ((code = av_write_trailer(out)) < 0) return fail("finish", code);
    if ((code = avio_closep(&out->pb)) < 0) return fail("finish", code);
    puts("100");
    return 0;
}
