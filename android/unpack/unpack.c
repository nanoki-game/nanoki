/* Reads a ZIP, 7z or RAR file for the app that starts it. It never opens a file itself: it asks for parts of the archive
 * on standard output and gets them on standard input, so the app needs no copy of the archive.
 *   unpack SIZE list    tells what is inside
 *   unpack SIZE read    first gets one byte for each entry, and then gives the contents of those that are not 0
 * A third number is the most bytes that it asks for at once, for an archive that is far away; else 256 KB.
 * Messages to the app, all numbers big-endian:
 *   R offset(8) length(4)              wants that part; the app answers with exactly these bytes
 *   E size(8) length(4) name           an entry; size -1 when the archive does not tell
 *   D length(4) bytes                  a part of the entry's contents
 *   N                                  the entry is complete
 *   B length(4) text                   the entry is broken
 *   X length(4) text                   the archive cannot be read further
 *   Z                                  the end
 * The names are bytes as the archive has them, often Shift-JIS in ZIP files; UTF-8 in the others. */
#include <archive.h>
#include <archive_entry.h>
#include <errno.h>
#include <locale.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "unpack.h"

#define BLOCK (256 * 1024)

static unsigned char block[BLOCK];
static int64_t size, place, most = BLOCK;

void number(uint64_t value, int bytes) {
  while (bytes--) putchar((value >> (8 * bytes)) & 255);
}

void text(char kind, const char *what) {
  if (!what) what = "unknown error";
  putchar(kind);
  number(strlen(what), 4);
  fputs(what, stdout);
}

/* Up to `most` bytes from there on, in `block`; -1 when the app has none. */
static int64_t fetch(int64_t from) {
  int64_t length = size - from < most ? size - from : most;
  if (length <= 0) return 0;
  putchar('R');
  number(from, 8);
  number(length, 4);
  fflush(stdout);
  return fread(block, 1, length, stdin) == (size_t)length ? length : -1;
}

/* For the RAR part, which reads as from a file: many small parts, so they come from the last block. */
int64_t archive_size(void) {
  return size;
}

int64_t archive_bytes(int64_t from, void *to, int64_t length) {
  static int64_t begin, end;
  int64_t done = 0;
  while (done < length && from + done < size) {
    int64_t at = from + done;
    if (at < begin || at >= end) {
      int64_t got = fetch(at);
      begin = at;
      end = at + (got < 0 ? 0 : got);
      if (got <= 0) return -1;
    }
    int64_t part = end - at < length - done ? end - at : length - done;
    memcpy((char *)to + done, block + (at - begin), part);
    done += part;
  }
  return done;
}

static la_ssize_t on_read(struct archive *a, void *data, const void **out) {
  (void)data;
  int64_t length = fetch(place);
  if (length < 0) {
    archive_set_error(a, EIO, "The file could not be read");
    return ARCHIVE_FATAL;
  }
  place += length;
  *out = block;
  return length;
}

static la_int64_t on_seek(struct archive *a, void *data, la_int64_t offset, int whence) {
  (void)a, (void)data;
  int64_t to = whence == SEEK_SET ? offset : whence == SEEK_CUR ? place + offset : size + offset;
  if (to < 0) to = 0;
  if (to > size) to = size;
  return place = to;
}

static la_int64_t on_skip(struct archive *a, void *data, la_int64_t length) {
  (void)a, (void)data;
  if (length > size - place) length = size - place;
  place += length;
  return length;
}

int main(int argc, char **argv) {
  if (argc != 3 && argc != 4) return 2;
  if (argc == 4) most = strtoll(argv[3], NULL, 10);
  if (most < 1024 || most > BLOCK) return 2;
  setlocale(LC_ALL, "C.UTF-8");
  size = strtoll(argv[1], NULL, 10);
  int reads = !strcmp(argv[2], "read");
  unsigned char *wanted = NULL;
  uint32_t count = 0;
  if (reads) { /* the number of entries, and a byte for each */
    unsigned char head[4];
    if (fread(head, 1, 4, stdin) != 4) return 2;
    count = (uint32_t)head[0] << 24 | head[1] << 16 | head[2] << 8 | head[3];
    wanted = malloc(count + 1);
    if (!wanted || fread(wanted, 1, count, stdin) != count) return 2;
  }
  char magic[7] = "";
  if (archive_bytes(0, magic, 7) == 7 && !memcmp(magic, "Rar!\x1a\x07", 6)) {
    read_rar(reads, wanted, count);
    fflush(stdout);
    return 0;
  }
  struct archive *a = archive_read_new();
  archive_read_support_format_zip_seekable(a);
  archive_read_support_format_7zip(a);
  archive_read_set_read_callback(a, on_read);
  archive_read_set_seek_callback(a, on_seek);
  archive_read_set_skip_callback(a, on_skip);
  struct archive_entry *entry;
  archive_read_set_callback_data(a, NULL);
  int state = archive_read_open1(a);
  for (uint32_t i = 0; state >= ARCHIVE_WARN; i++) {
    state = archive_read_next_header(a, &entry);
    if (state == ARCHIVE_EOF || state < ARCHIVE_WARN) break;
    const char *name = archive_entry_pathname(entry);
    if (!name) name = archive_entry_pathname_utf8(entry);
    int file = archive_entry_filetype(entry) == AE_IFREG;
    char unnamed[32];
    snprintf(unnamed, sizeof unnamed, "unreadable-name-%u", i + 1); /* better than leaving it out in silence */
    if (!name) name = unnamed;
    if (!reads) {
      putchar('E');
      number(archive_entry_size_is_set(entry) ? (uint64_t)archive_entry_size(entry) : (uint64_t)-1, 8);
      /* Folders and links have an empty name, so that the entries keep their numbers. */
      number(file ? strlen(name) : 0, 4);
      if (file) fputs(name, stdout);
      if (file && archive_entry_is_encrypted(entry) > 0) {
        text('X', "password");
        fflush(stdout);
        return 0;
      }
      continue;
    }
    if (i >= count || !wanted[i] || !file) continue;
    for (;;) {
      const void *data;
      size_t length;
      la_int64_t offset;
      int part = archive_read_data_block(a, &data, &length, &offset);
      if (part == ARCHIVE_EOF) {
        putchar('N');
        break;
      }
      if (part < ARCHIVE_WARN) {
        text('B', archive_error_string(a));
        if (part == ARCHIVE_FATAL) state = part;
        break;
      }
      if (!length) continue;
      putchar('D');
      number(length, 4);
      fwrite(data, 1, length, stdout);
    }
  }
  if (state == ARCHIVE_EOF) putchar('Z');
  else text('X', archive_read_has_encrypted_entries(a) > 0 ? "password" : archive_error_string(a));
  fflush(stdout);
  return 0;
}
