# Nanoki

A BMS rhythm game for Android tablets and phones, played by touch and always held sideways. It comes without songs: you add your own
BMS files. This is a beta.

[![Download APK](screenshots/download.svg)](https://github.com/nanoki-game/nanoki/releases/download/v0.94/nanoki-0.94.apk)

Version 0.94 beta, for Android 8 or later. [All versions](https://github.com/nanoki-game/nanoki/releases)

![Choosing a song](screenshots/select.png)
![Playing](screenshots/play.png)

*The songs in these pictures are made up.*

## What it does

- Plays charts for 5 and 7 keys with the scratch, by tapping or sliding at the judgment line.
- **Compact Mode** joins the seven keys into one field without lines, with a scratch that is tapped on its lane or swiped anywhere.
- Shows the video or pictures of a song behind the lanes. Old videos (`.wmv`, `.mpg`, `.avi`) are turned into WebM while importing.
- Easy, Normal, Hard and EX-Hard gauges, Mirror and Random, SUDDEN+, early and late, and a practice mode for a part of a chart.
- **Chill Mode** plays songs one after another to watch and listen to. **Courses Mode** is four songs in a row with one gauge.
- Works offline. The app asks for no permissions and has no access to the network.

## Install

Nanoki needs Android 8 or later on a 64-bit ARM device; old versions of Android may need a newer Android System WebView from the Play Store.

1. Download the [`.apk` file](https://github.com/nanoki-game/nanoki/releases/download/v0.94/nanoki-0.94.apk).
2. Open it, and let Android install apps from that source when it asks.

Later versions install over it and keep your songs and results. Some come as an `.update` file instead, which is smaller: open it in
**Settings**, **Data**, **Update**.

## Add songs

1. Press **Import Songs** and choose BMS songs as ZIP, 7z or RAR files, or a folder of extracted songs. "Open with" and "Share" in a
   file manager work too.
2. On Android 11 and later the songs are kept as plain files in `Documents/Nanoki`, with a copy of your results. Both stay when the app is uninstalled.
   After a new installation, **Scan** finds them again.

bmson files and charts for other numbers of keys cannot be played yet. Please get songs from their authors or from the pages of BMS events.

## Try it on a computer

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://localhost:8000/play.html>. A browser reads only ZIP files and does not convert videos.

## Build the app

On Ubuntu or Debian:

```sh
sudo apt install default-jdk aapt apksigner zipalign dalvik-exchange libandroid-23-java android-framework-res
VERSION=90 android/build.sh
```

The app is written to `android/build/nanoki.apk`. Raise `VERSION` each time. The first build
makes a signing key, `android/build/test.keystore`, which Git ignores. Keep it: a new version only
installs over an old one that was signed with the same key. To sign with a key of your own, set `KEY` to its file and `KEY_PASS` to its password.

Converting old videos needs one more step before that, with [Zig](https://ziglang.org) and the sources of FFmpeg and libvpx:

```sh
apt-get source ffmpeg libvpx   # needs "deb-src" among the sources of apt
pip download --no-deps ziglang && unzip ziglang-*.whl -d zig && chmod +x zig/ziglang/zig
ZIG=$PWD/zig/ziglang/zig FFMPEG=$PWD/ffmpeg-6.1.1 VPX=$PWD/libvpx-1.14.0 android/convert/build.sh
```

Without it the app still works, but only reports old videos. `android/unpack/build.sh` makes the program that reads 7z and RAR
files, as told at its top; without it the app reads only ZIP files.

## License

Nanoki is under the MIT license, in `LICENSE`. Much of its code was written with the help of an AI, Claude Code.

### Other software

The converter holds parts of FFmpeg (LGPL 2.1 or later), libvpx (BSD) and musl (MIT). Their licenses are in
`android/convert/licenses/` and in the app.
Archives are read with libarchive, zlib, bzip2, XZ Utils and the UnRAR source code. The UnRAR code may not be used to make RAR files or to
recreate the RAR compression. Their licenses are in `android/unpack/licenses/` and in the app.

### Font

The Google Sans font is under the SIL Open Font License, in `fonts/OFL.txt`.
