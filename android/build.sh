#!/bin/sh
# Build the Android test app from play.html, with Ubuntu's own packages:
#   apt-get install aapt apksigner zipalign dalvik-exchange libandroid-23-java android-framework-res
# The key is made on the first run and never committed. A later version installs over an
# earlier one only when it is signed with the same key.
set -eu
cd "$(dirname "$0")/.."
KEY=${KEY:-android/build/test.keystore}
export KEY_PASS="${KEY_PASS:-testtest}" # for a key of your own; an app for others needs one with a real password
APK=android/build/nanoki.apk
API=/usr/lib/android-sdk/platforms/android-23/android.jar
RES=/usr/share/android-framework-res/framework-res.apk
mkdir -p android/build
WORK=$(mktemp -d)
mkdir -p "$WORK/classes" "$WORK/dex" "$WORK/assets/js" "$WORK/assets/css" "$WORK/assets/fonts"
cp play.html "$WORK/assets/"
cp js/*.js "$WORK/assets/js/"
cp css/play.css "$WORK/assets/css/"
cp fonts/google-sans-latin-wght-normal.woff2 fonts/OFL.txt "$WORK/assets/fonts/"

# The program that converts old videos is made by android/convert/build.sh; without it the app only reports them.
if [ -f android/build/lib/arm64-v8a/libconvert.so ]; then
  mkdir -p "$WORK/dex"
  mkdir -p "$WORK/dex/lib/arm64-v8a" "$WORK/assets/licenses"
  cp android/build/lib/arm64-v8a/libconvert.so "$WORK/dex/lib/arm64-v8a/"
  cp android/convert/licenses/* "$WORK/assets/licenses/"
else
  echo "Without android/convert: old videos cannot be converted" >&2
fi
# The program that reads 7z and RAR files is made by android/unpack/build.sh; without it the app reads only ZIP files.
if [ -f android/build/lib/arm64-v8a/libunpack.so ]; then
  mkdir -p "$WORK/dex/lib/arm64-v8a" "$WORK/assets/licenses"
  cp android/build/lib/arm64-v8a/libunpack.so "$WORK/dex/lib/arm64-v8a/"
  cp android/unpack/licenses/* "$WORK/assets/licenses/"
else
  echo "Without android/unpack: 7z and RAR files cannot be read" >&2
fi

javac -nowarn -source 8 -target 8 -bootclasspath "$API" -d "$WORK/classes" android/src/org/bmsarchiver/*/*.java
dalvik-exchange --dex --min-sdk-version=26 --output="$WORK/dex/classes.dex" "$WORK/classes"
aapt package -f -M android/AndroidManifest.xml -S android/res -A "$WORK/assets" -I "$RES" \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$((${VERSION:-1} * 100))" --version-name "0.${VERSION:-1}" \
  -0 mp3 -0 arsc -F "$WORK/unsigned.apk" "$WORK/dex"
zipalign -f 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
[ -f "$KEY" ] || keytool -genkeypair -keystore "$KEY" -storepass:env KEY_PASS -alias test -keyalg RSA \
  -keysize 2048 -validity 10000 -dname "CN=BMS play test"
apksigner sign --ks "$KEY" --ks-pass env:KEY_PASS --out "$APK" "$WORK/aligned.apk"
apksigner verify --verbose --print-certs "$APK"
