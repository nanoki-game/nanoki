/* The RAR part, with the UnRAR source code of Alexander Roshal (licenses/unrar.txt). build.sh lets its file.cpp call the
 * rar_… functions here in place of the system's, so that it reads through the app and can never open or write a file. */
#include "rar.hpp"
#include "dll.hpp"
#include "unpack.h"

static int64_t place;

extern "C" int rar_open(const char *, int, ...) { place = 0; return 100; }
extern "C" int rar_close(int) { return 0; }
extern "C" ssize_t rar_read(int, void *to, size_t length) {
  int64_t got = archive_bytes(place, to, length);
  if (got > 0) place += got;
  return got;
}
extern "C" off_t rar_seek(int, off_t offset, int whence) {
  int64_t to = whence == SEEK_SET ? offset : whence == SEEK_CUR ? place + offset : archive_size() + offset;
  return to < 0 ? -1 : place = to;
}
extern "C" ssize_t rar_write(int, const void *, size_t) { return -1; }

static bool wants, locked, split;

static int CALLBACK on_event(UINT what, LPARAM, LPARAM data, LPARAM length) {
  if (what == UCM_PROCESSDATA) {
    if (wants && length > 0) {
      putchar('D');
      number(length, 4);
      fwrite((const void *)data, 1, length, stdout);
    }
    return 1;
  }
  if (what == UCM_NEEDPASSWORD || what == UCM_NEEDPASSWORDW) locked = true;
  if (what == UCM_CHANGEVOLUME || what == UCM_CHANGEVOLUMEW) split = true;
  return -1;
}

static const char *reason(int code) {
  if (locked || code == ERAR_MISSING_PASSWORD || code == ERAR_BAD_PASSWORD) return "password";
  if (split || code == ERAR_EOPEN) return "split";
  return code == ERAR_BAD_DATA ? "wrong checksum" : code == ERAR_NO_MEMORY || code == ERAR_LARGE_DICT ? "too little memory"
    : code == ERAR_UNKNOWN_FORMAT ? "unknown format" : "it ends too early";
}

void read_rar(int reads, const unsigned char *wanted, uint32_t count) {
  char name[] = "archive.rar";
  RAROpenArchiveDataEx open = {};
  open.ArcName = name;
  open.OpenMode = reads ? RAR_OM_EXTRACT : RAR_OM_LIST;
  open.Callback = on_event;
  HANDLE rar = RAROpenArchiveEx(&open);
  if (!rar || open.OpenResult) return text('X', reason(open.OpenResult));
  if (open.Flags & ROADF_ENCHEADERS) return text('X', "password");
  if (open.Flags & ROADF_VOLUME) return text('X', "split");
  static RARHeaderDataEx entry;
  int code;
  for (uint32_t i = 0;; i++) {
    memset(&entry, 0, sizeof entry);
    if ((code = RARReadHeaderEx(rar, &entry))) break;
    bool file = !(entry.Flags & RHDF_DIRECTORY);
    if (file && (entry.Flags & RHDF_ENCRYPTED)) return text('X', "password");
    wants = false;
    if (!reads) {
      putchar('E');
      number((uint64_t)entry.UnpSizeHigh << 32 | entry.UnpSize, 8);
      number(file ? strlen(entry.FileName) : 0, 4);
      if (file) fputs(entry.FileName, stdout);
    } else {
      wants = file && i < count && wanted[i];
    }
    /* A solid archive has to be read from its beginning on; UnRAR does that when it skips. */
    int done = RARProcessFile(rar, wants ? RAR_TEST : RAR_SKIP, NULL, NULL);
    if (!wants) {
      if (!done) continue;
      code = done;
      break;
    }
    if (entry.RedirType) text('B', "it only points to another file");
    else if (done) text('B', reason(done));
    else putchar('N');
    if (done && done != ERAR_BAD_DATA) {
      code = done;
      break;
    }
  }
  if (code == ERAR_END_ARCHIVE) putchar('Z');
  else text('X', reason(code));
}
