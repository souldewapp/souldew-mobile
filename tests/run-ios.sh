#!/bin/bash
# Runs the in-app test driver in the iOS Simulator: tests/run-ios.sh '<config json>' [timeout seconds]
#   SDT_DEVICE=<simulator udid>  SDT_IMPORT=<folder with ROM copies>  SDT_OUT=<folder for screenshots and the log>
# Needs a build with the test hooks: Debug, or Release built with SWIFT_ACTIVE_COMPILATION_CONDITIONS=SDTEST
#   xcodebuild -project ios/souldew.xcodeproj -scheme souldew -configuration Release -sdk iphonesimulator \
#     -derivedDataPath build/dd SWIFT_ACTIVE_COMPILATION_CONDITIONS=SDTEST build
# A store build (plain Release) has no test hooks and ignores every launch argument, -sdMute included – never run it
# with a game in tests.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEV="${SDT_DEVICE:?simulator udid}"
OUT="${SDT_OUT:-$ROOT/build/test-ios}"
mkdir -p "$OUT"
SCRIPT="$OUT/script.js"
{ echo "window.__SDT = $1;"; cat "$ROOT/tests/driver.js"; echo "0;"; } >"$SCRIPT"
C=$(xcrun simctl get_app_container "$DEV" app.souldew.mobile data)
rm -rf "$C/Documents/test"
# SDT_AUDIO=silent: the sound path runs, at volume 0 (never audible); default: no sound engine at all
if [ "${SDT_AUDIO:-}" = silent ]; then ARGS=(-sdSilent YES -sdTest "$SCRIPT"); else ARGS=(-sdMute YES -sdTest "$SCRIPT"); fi
[ -n "${SDT_IMPORT:-}" ] && ARGS+=(-sdImport "$SDT_IMPORT")
xcrun simctl launch --terminate-running-process "$DEV" app.souldew.mobile "${ARGS[@]}" >/dev/null
LOG="$C/Documents/test/test.log"
taken=""
END=$(( $(date +%s) + ${2:-600} ))
while [ "$(date +%s)" -lt "$END" ]; do
  sleep 0.3
  [ -f "$LOG" ] || continue
  for n in $(grep -o 'SHOT [A-Za-z0-9_-]*' "$LOG" | cut -d' ' -f2); do
    case " $taken " in *" $n "*) ;; *) xcrun simctl io "$DEV" screenshot "$OUT/$n.png" >/dev/null 2>&1; case "$n" in *landscape*) sips -r 270 "$OUT/$n.png" >/dev/null 2>&1 ;; esac; taken="$taken $n" ;; esac
  done
  if grep -q -E " (DONE|FAILED)" "$LOG"; then break; fi
done
cat "$LOG" 2>/dev/null | cut -c 19- | cut -c 1-1500
