#!/bin/bash
# Runs a plain JS file in the app's page in the iOS Simulator (no test driver) and prints the test log:
#   SDT_DEVICE=<simulator udid> tests/run-ios-js.sh <file.js> [timeout seconds]
# The script logs with call('test.log', {line}) and ends with a line containing DONE or FAILED; a line "SHOT <name>"
# takes a screenshot of the simulator into $SDT_OUT/<name>.png.
set -euo pipefail
DEV="${SDT_DEVICE:?simulator udid}"
C=$(xcrun simctl get_app_container "$DEV" app.souldew.mobile data)
rm -rf "$C/Documents/test"
ARGS=(-sdMute YES -sdTest "$1")
[ -n "${SDT_IMPORT:-}" ] && ARGS+=(-sdImport "$SDT_IMPORT")
xcrun simctl launch --terminate-running-process "$DEV" app.souldew.mobile "${ARGS[@]}" >/dev/null
LOG="$C/Documents/test/test.log"
OUT="${SDT_OUT:-$(pwd)}"
taken=""
END=$(( $(date +%s) + ${2:-120} ))
while [ "$(date +%s)" -lt "$END" ]; do
  sleep 0.4
  [ -f "$LOG" ] || continue
  for n in $(grep -o 'SHOT [A-Za-z0-9_-]*' "$LOG" | cut -d' ' -f2); do
    case " $taken " in *" $n "*) ;; *) mkdir -p "$OUT"; xcrun simctl io "$DEV" screenshot "$OUT/$n.png" >/dev/null 2>&1; taken="$taken $n" ;; esac
  done
  grep -q -E "(DONE|FAILED)" "$LOG" && break
done
cut -c 19- "$LOG" 2>/dev/null | cut -c 1-3000
