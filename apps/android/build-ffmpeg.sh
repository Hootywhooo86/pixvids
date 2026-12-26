#!/usr/bin/env bash
# Builds ffmpeg and ffprobe for Android, with only what Pixvids uses added to ffmpeg's own codecs.
# Usage: ANDROID_NDK=… SRC=<folder with the source archives> build-ffmpeg.sh arm64-v8a|x86_64 <output folder>
# The sources, all unchanged:
#   https://code.videolan.org/videolan/x264/-/archive/stable/x264-stable.tar.gz
#   https://github.com/FFmpeg/FFmpeg/archive/refs/tags/n8.0.tar.gz
#   https://github.com/libass/libass/releases/download/0.17.4/libass-0.17.4.tar.xz
#   https://github.com/harfbuzz/harfbuzz/releases/download/11.4.5/harfbuzz-11.4.5.tar.xz
#   https://github.com/fribidi/fribidi/releases/download/v1.0.16/fribidi-1.0.16.tar.xz
#   https://github.com/freetype/freetype/archive/refs/tags/VER-2-13-3.tar.gz
#   https://github.com/videolan/dav1d/archive/refs/tags/1.5.1.tar.gz (saved as dav1d.tar.gz)
set -euo pipefail
ABI=$1; OUT=$(realpath -m "$2"); SRC=$(realpath "$SRC"); API=28
case $ABI in arm64-v8a) T=aarch64-linux-android CPU=aarch64;; x86_64) T=x86_64-linux-android CPU=x86_64;; *) exit 2;; esac
BIN=$ANDROID_NDK/toolchains/llvm/prebuilt/linux-x86_64/bin
export CC=$BIN/$T$API-clang CXX=$BIN/$T$API-clang++ AR=$BIN/llvm-ar RANLIB=$BIN/llvm-ranlib STRIP=$BIN/llvm-strip NM=$BIN/llvm-nm
W=$(mktemp -d); P=$W/out; mkdir -p "$P" "$OUT"; cd "$W"
export PKG_CONFIG_LIBDIR=$P/lib/pkgconfig PKG_CONFIG_PATH= CFLAGS="-O2 -fPIC" CXXFLAGS="-O2 -fPIC"
for f in x264-stable.tar.gz n8.0.tar.gz libass-0.17.4.tar.xz harfbuzz-11.4.5.tar.xz fribidi-1.0.16.tar.xz VER-2-13-3.tar.gz dav1d.tar.gz; do tar xf "$SRC/$f"; done
cat > cross.txt <<X
[binaries]
c='$CC'
cpp='$CXX'
ar='$AR'
strip='$STRIP'
pkg-config='pkg-config'
[host_machine]
system='android'
cpu_family='$CPU'
cpu='$CPU'
endian='little'
X
m() { (cd "$1"; shift; meson setup b --cross-file "$W/cross.txt" --prefix "$P" --libdir lib --buildtype release --default-library static "$@" && ninja -C b install) ; }
m freetype-VER-2-13-3 -Dharfbuzz=disabled -Dpng=disabled -Dbzip2=disabled -Dbrotli=disabled -Dzlib=disabled
m fribidi-1.0.16 -Ddocs=false -Dtests=false -Dbin=false
m harfbuzz-11.4.5 -Dfreetype=enabled -Dglib=disabled -Dgobject=disabled -Dcairo=disabled -Dicu=disabled -Dtests=disabled -Ddocs=disabled -Dutilities=disabled -Dbenchmark=disabled
m dav1d-1.5.1 -Denable_tools=false -Denable_tests=false
(cd libass-0.17.4; ./configure --host=$T --prefix="$P" --disable-shared --enable-static --disable-fontconfig --disable-require-system-font-provider --disable-asm; make -j4 install)
(cd x264-stable; [ $ABI = x86_64 ] && unset CC_AS || true; AS=$([ $ABI = x86_64 ] && echo nasm || echo $CC) ./configure --host=$CPU-linux-android --cross-prefix=$BIN/llvm- --sysroot=$ANDROID_NDK/toolchains/llvm/prebuilt/linux-x86_64/sysroot --prefix="$P" --enable-static --enable-pic --disable-cli --disable-opencl; make -j4 install)
cd FFmpeg-n8.0
./configure --prefix="$P" --target-os=android --arch=$CPU --enable-cross-compile --cc=$CC --cxx=$CXX --ar=$AR --ranlib=$RANLIB --strip=$STRIP --nm=$NM --pkg-config=pkg-config --pkg-config-flags=--static \
  --enable-gpl --enable-libx264 --enable-libass --enable-libfreetype --enable-libharfbuzz --enable-libfribidi --enable-libdav1d --enable-pic --disable-network --disable-devices --enable-indev=lavfi --disable-doc --disable-ffplay --disable-debug --disable-vulkan --disable-mediacodec --disable-jni \
  --extra-cflags="-I$P/include" --extra-ldflags="-L$P/lib -Wl,-z,max-page-size=16384 -static-libstdc++" --extra-libs="-lm -lc++_static -lc++abi"
make -j4 ffmpeg ffprobe
# Android only unpacks and runs files named like libraries.
cp ffmpeg "$OUT/libffmpeg.so"; cp ffprobe "$OUT/libffprobe.so"; $STRIP "$OUT"/libff*.so; ls -la "$OUT"; rm -rf "$W"
