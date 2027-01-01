#!/bin/sh
# Build the program that turns old videos into WebM, for 64-bit ARM: android/build/lib/arm64-v8a/libconvert.so.
# It is a whole program and not a library; Android only runs programs that are packed under such a name.
# Needs FFmpeg 6.1 and libvpx 1.14 sources and Zig (`pip download ziglang`), which brings the C library with it:
#   ZIG=…/zig FFMPEG=…/ffmpeg-6.1.1 VPX=…/libvpx-1.14.0 android/convert/build.sh
# The sources are those of Ubuntu 24.04 (`apt-get source ffmpeg libvpx`), with its security fixes.
set -eu
cd "$(dirname "$0")/../.."
HERE=$PWD OUT=$PWD/android/build/lib/arm64-v8a WORK=${WORK:-$PWD/android/build/convert}
mkdir -p "$OUT" "$WORK/bin" "$WORK/vpx" "$WORK/ffmpeg"
for tool in cc c++ ar ranlib; do
  target=; case $tool in c*) target='-target aarch64-linux-musl';; esac
  printf '#!/bin/sh\nexec "%s" %s %s "$@"\n' "$ZIG" "$tool" "$target" > "$WORK/bin/$tool"
  chmod +x "$WORK/bin/$tool"
done
BIN=$WORK/bin JOBS=$(nproc)

cd "$WORK/vpx"
[ -f built ] || {
  CC=$BIN/cc CXX=$BIN/c++ AR=$BIN/ar AS=$BIN/cc LD=$BIN/cc STRIP=true NM=nm "$VPX/configure" --target=arm64-linux-gcc \
    --prefix="$WORK/root" --disable-vp9 --disable-vp8-decoder --disable-examples --disable-tools --disable-docs \
    --disable-unit-tests --disable-webm-io --disable-libyuv --enable-realtime-only --disable-runtime-cpu-detect \
    --disable-sve --disable-neon-i8mm --disable-neon-dotprod
  make -j"$JOBS"
  make install
  touch built
}

cd "$WORK/ffmpeg"
[ -f built ] || {
  PKG_CONFIG_LIBDIR=$WORK/root/lib/pkgconfig "$FFMPEG/configure" --enable-cross-compile --arch=aarch64 --target-os=linux \
    --cc="$BIN/cc" --cxx="$BIN/c++" --ar="$BIN/ar" --ranlib="$BIN/ranlib" --nm=nm --pkg-config=pkg-config --pkg-config-flags=--static \
    --disable-everything --disable-autodetect --disable-programs --disable-doc --disable-network --disable-debug \
    --disable-avdevice --disable-avfilter --disable-swresample --disable-stripping --enable-small --enable-libvpx \
    --enable-encoder=libvpx_vp8 --enable-muxer=webm --enable-protocol=file \
    --enable-demuxer=asf,avi,mpegps,mpegts,mpegvideo,mov,flv,ogg,m4v \
    --enable-parser=mpegvideo,mpeg4video,vc1,h263,h264,mjpeg,vp3,vp8 \
    --enable-decoder=wmv1,wmv2,wmv3,vc1,mpeg1video,mpeg2video,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4v3,h263,h263i,h264,flv \
    --enable-decoder=mjpeg,cinepak,indeo2,indeo3,indeo4,indeo5,msvideo1,msrle,rawvideo,huffyuv,ffvhuff,utvideo,lagarith \
    --enable-decoder=svq1,svq3,vp3,theora,vp6,vp6f,vp8,dvvideo,qtrle,rpza,tscc,wmv3image,vc1image
  make -j"$JOBS"
  touch built
}
"$BIN/cc" -Os -static -s -Wall -Wl,-z,max-page-size=16384 -Wl,--gc-sections -I"$FFMPEG" -I. "$HERE/android/convert/convert.c" \
  libavformat/libavformat.a libavcodec/libavcodec.a libswscale/libswscale.a libavutil/libavutil.a "$WORK/root/lib/libvpx.a" \
  -lm -o "$OUT/libconvert.so"
ls -la "$OUT/libconvert.so"
