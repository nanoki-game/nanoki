#!/bin/sh
# Make an update package for the Android app: VERSION=87 or VERSION=87.1 android/update/build.sh
# The APK of 0.86 has the number 8600; 0.86.1 is 8601, so there can be up to 99 updates between two versions.
# It holds the page, scripts and styles, signed with the key of the APK. The app takes it in Settings, Data.
# Anything that needs a change in android/ needs a new APK: raise SHELL in MainActivity.java then.
set -eu
cd "$(dirname "$0")/../.."
: "${VERSION:?}"
case $VERSION in *.*) CODE=$((${VERSION%.*} * 100 + ${VERSION#*.})) ;; *) CODE=$((VERSION * 100)) ;; esac
NAME=${NAME:-0.$VERSION}
KEY=${KEY:-android/build/test.keystore}
export KEY_PASS="${KEY_PASS:-testtest}"
[ -f "$KEY" ] || { echo "The key of the APK is needed: $KEY" >&2; exit 1; }
SHELL_=$(sed -n 's/.* SHELL = \([0-9]*\);.*/\1/p' android/src/org/bmsarchiver/play/MainActivity.java)
python3 tools/stamp.py
OUT=${OUT:-android/build/nanoki-$NAME.update}
java android/update/Pack.java "$KEY" "$OUT" "$CODE" "$NAME" "$SHELL_" play.html js/*.js css/play.css
ls -l "$OUT"
