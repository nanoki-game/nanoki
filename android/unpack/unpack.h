/* What unpack.c (ZIP and 7z, and the messages to the app) and rar.cpp (RAR) use of each other. */
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
void number(uint64_t value, int bytes);
void text(char kind, const char *what);
int64_t archive_size(void);
int64_t archive_bytes(int64_t from, void *to, int64_t length); /* fewer at the end; -1 when it fails */
void read_rar(int reads, const unsigned char *wanted, uint32_t count);
#ifdef __cplusplus
}
#endif
