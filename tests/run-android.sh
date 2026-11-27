#!/bin/bash
# Runs the in-app test driver in an Android emulator/device: tests/run-android.sh '<config json>' [timeout seconds]
#   SDT_IMPORT=<folder with ROM copies to import first>  SDT_OUT=<folder for screenshots and the log>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${SDT_OUT:-$ROOT/build/test-android}"
PKG=app.souldew.mobile
IN=/data/user/0/$PKG/files/test
mkdir -p "$OUT"
{ echo "window.__SDT = $1;"; cat "$ROOT/tests/driver.js"; echo "0;"; } >"$OUT/script.js"
adb shell am force-stop $PKG
# files go into the app's own folder through run-as (an app can't read what adb pushed to shared storage)
put() { adb shell "run-as $PKG sh -c 'cat > $2'" <"$1"; }
adb shell "run-as $PKG sh -c 'rm -rf files/test; mkdir -p files/test/import'"
put "$OUT/script.js" files/test/script.js
EXTRA=()
if [ -n "${SDT_IMPORT:-}" ]; then
  for f in "$SDT_IMPORT"/*; do b=$(basename "$f" | tr -c 'A-Za-z0-9.\n' '_'); put "$f" "files/test/import/$b"; done
  EXTRA=(--es sdImport $IN/import)
fi
adb shell am start -n $PKG/.MainActivity --ez sdMute true --es sdTest $IN/script.js ${EXTRA[@]+"${EXTRA[@]}"} >/dev/null
taken=""
END=$(( $(date +%s) + ${2:-600} ))
while [ "$(date +%s)" -lt "$END" ]; do
  sleep 0.5
  adb shell run-as $PKG cat files/test/test.log > "$OUT/test.log" 2>/dev/null || continue
  for n in $(grep -o 'SHOT [A-Za-z0-9_-]*' "$OUT/test.log" | cut -d' ' -f2); do
    case " $taken " in *" $n "*) ;; *) adb exec-out screencap -p > "$OUT/$n.png"; taken="$taken $n" ;; esac
  done
  if grep -q -E " (DONE|FAILED)" "$OUT/test.log"; then break; fi
done
adb shell "run-as $PKG sh -c 'rm -rf files/test/import'"
cut -c 16- "$OUT/test.log" | cut -c 1-1500
