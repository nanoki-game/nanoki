#!/bin/sh
# Build the program that reads ZIP, 7z and RAR files: android/build/lib/arm64-v8a/libunpack.so, a whole program and not a
# library; Android only runs programs that are packed under such a name. It is made from the sources of Ubuntu 24.04, with
# its security fixes (`apt-get source libarchive xz-utils bzip2 zlib unrar-nonfree`, all in the folder SOURCES), and Zig:
#   ZIG=…/zig SOURCES=… android/unpack/build.sh            for Android
#   ZIG=…/zig SOURCES=… android/unpack/build.sh x86_64     for the tests
set -eu
cd "$(dirname "$0")"
HERE=$PWD CPU=${1:-aarch64}
WORK=${WORK:-$HERE/../build/unpack}-$CPU
[ "$CPU" = aarch64 ] && OUT=$HERE/../build/lib/arm64-v8a/libunpack.so || OUT=$HERE/../build/unpack-$CPU-test
mkdir -p "$WORK/bin" "$WORK/root/lib" "$WORK/root/include" "$WORK/xz" "$WORK/archive" "$(dirname "$OUT")"
for tool in cc c++ ar ranlib; do
  target=; case $tool in c*) target="-target $CPU-linux-musl";; esac
  printf '#!/bin/sh\nexec "%s" %s %s "$@"\n' "$ZIG" "$tool" "$target" > "$WORK/bin/$tool"
  chmod +x "$WORK/bin/$tool"
done
BIN=$WORK/bin ROOT=$WORK/root FLAGS="-O2 -ffunction-sections -fdata-sections"
Z=$(echo "$SOURCES"/zlib-1*/) B=$(echo "$SOURCES"/bzip2-1*/) X=$(echo "$SOURCES"/xz-utils-5*/) A=$(echo "$SOURCES"/libarchive-3*/) R=$(echo "$SOURCES"/unrar-nonfree-*/)

[ -f "$ROOT/lib/libz.a" ] || (
  mkdir -p "$WORK/zlib" && cd "$WORK/zlib"
  for f in adler32 crc32 inffast inflate inftrees trees zutil deflate; do "$BIN/cc" $FLAGS -DHAVE_UNISTD_H -c "$Z$f.c"; done
  cp "$Z/zlib.h" "$Z/zconf.h" "$ROOT/include/"
  "$BIN/ar" rcs "$ROOT/lib/libz.a" ./*.o
)
[ -f "$ROOT/lib/libbz2.a" ] || (
  mkdir -p "$WORK/bz2" && cd "$WORK/bz2"
  for f in blocksort huffman crctable randtable compress decompress bzlib; do "$BIN/cc" $FLAGS -c "$B$f.c"; done
  cp "$B/bzlib.h" "$ROOT/include/"
  "$BIN/ar" rcs "$ROOT/lib/libbz2.a" ./*.o
)
[ -f "$ROOT/lib/liblzma.a" ] || (
  cd "$WORK/xz"
  CC=$BIN/cc AR=$BIN/ar RANLIB=$BIN/ranlib CFLAGS=$FLAGS "$X/configure" --host="$CPU-linux-musl" --prefix="$ROOT" --disable-shared \
    --disable-xz --disable-xzdec --disable-lzmadec --disable-lzmainfo --disable-lzma-links --disable-scripts --disable-doc \
    --disable-nls --disable-threads
  make -j"$(nproc)" install
)
[ -f "$WORK/archive/libarchive/libarchive.a" ] || (
  cd "$WORK/archive"
  cmake "$A" -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR="$CPU" -DCMAKE_C_COMPILER="$BIN/cc" -DCMAKE_AR="$BIN/ar" \
    -DCMAKE_RANLIB="$BIN/ranlib" -DCMAKE_C_FLAGS="$FLAGS" -DCMAKE_BUILD_TYPE=Release -DCMAKE_FIND_ROOT_PATH="$ROOT" \
    -DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=ONLY -DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=ONLY -DCMAKE_PREFIX_PATH="$ROOT" \
    -DBUILD_SHARED_LIBS=OFF -DENABLE_WERROR=OFF -DENABLE_TEST=OFF -DENABLE_TAR=OFF -DENABLE_CPIO=OFF -DENABLE_CAT=OFF -DENABLE_UNZIP=OFF \
    -DENABLE_OPENSSL=OFF -DENABLE_MBEDTLS=OFF -DENABLE_NETTLE=OFF -DENABLE_LIBB2=OFF -DENABLE_LZ4=OFF -DENABLE_LZO=OFF -DENABLE_ZSTD=OFF \
    -DENABLE_LIBXML2=OFF -DENABLE_EXPAT=OFF -DENABLE_ACL=OFF -DENABLE_XATTR=OFF -DENABLE_PCREPOSIX=OFF -DENABLE_PCRE2POSIX=OFF
  grep -E "HAVE_(LIBZ|LIBLZMA|LIBBZ2|ICONV)\b" config.h
  make -j"$(nproc)" archive_static
)
[ -f "$ROOT/lib/libunrar.a" ] || (
  mkdir -p "$WORK/unrar" && cd "$WORK/unrar"
  # Its files are read by rar.cpp instead.
  { echo 'extern "C" int rar_open(const char *, int, ...); extern "C" int rar_close(int);'
    echo '#include <sys/types.h>'
    echo 'extern "C" ssize_t rar_read(int, void *, size_t); extern "C" ssize_t rar_write(int, const void *, size_t);'
    echo 'extern "C" off_t rar_seek(int, off_t, int);'
    sed -E 's/\bopen\(NameA/rar_open(NameA/; s/\bclose\((handle|hFile)/rar_close(\1/; s/\bread\(hFile/rar_read(hFile/; s/\blseek\(hFile/rar_seek(hFile/; s/\bwrite\(hFile/rar_write(hFile/' "$R/file.cpp"
  } > file_app.cpp
  FILES="filestr scantree dll qopen rar strlist strfn pathfn smallfn global filefn filcreat archive arcread unicode system crypt crc
    rawread encname resource match timefn rdwrfn consio options errhnd rarvm secpassword rijndael getbits sha1 sha256 blake2s hash
    extinfo extract volume list find unpack headers threadpool rs16 cmddata ui largepage"
  for f in $FILES; do [ ! -f "$R/$f.cpp" ] || echo "$R/$f.cpp"; done | { cat; echo file_app.cpp; } |
    xargs -P "$(nproc)" -n 1 "$BIN/c++" $FLAGS -w -std=c++11 -DRARDLL -DSILENT -D_FILE_OFFSET_BITS=64 -I"$R" -c
  "$BIN/ar" rcs "$ROOT/lib/libunrar.a" ./*.o
)
"$BIN/cc" $FLAGS -Wall -Wextra -DLIBARCHIVE_STATIC -I"$A/libarchive" -c "$HERE/unpack.c" -o "$WORK/unpack.o"
"$BIN/c++" $FLAGS -Wall -std=c++11 -DRARDLL -DSILENT -D_FILE_OFFSET_BITS=64 -I"$R" -I"$HERE" -c "$HERE/rar.cpp" -o "$WORK/rar.o"
"$BIN/c++" -static -s -Wl,-z,max-page-size=16384 -Wl,--gc-sections "$WORK/unpack.o" "$WORK/rar.o" \
  "$WORK/archive/libarchive/libarchive.a" "$ROOT/lib/libunrar.a" "$ROOT/lib/liblzma.a" "$ROOT/lib/libbz2.a" "$ROOT/lib/libz.a" -o "$OUT"
ls -la "$OUT"
