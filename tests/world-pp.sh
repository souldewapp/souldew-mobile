#!/bin/bash
# Two iOS Simulators linked (tests/world-pp.js): A creates the SoulLink, B joins it, A invites B to trade (or battle),
# the session runs, A leaves; both logs and screenshots end up in $SDT_OUT.
#   SDT_A=<udid> SDT_B=<udid> SDT_IMPORT=<folder with the ROM copy> SDT_OUT=<folder> SDT_GAME=pokemon-red \
#   [SDT_SECS=40] [SDT_KIND=trade|battle] tests/link-pp.sh
set -euo pipefail
A="${SDT_A:?}"; B="${SDT_B:?}"; OUT="${SDT_OUT:?}"; IMP="${SDT_IMPORT:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
CA=$(xcrun simctl get_app_container "$A" app.souldew.mobile data)
CB=$(xcrun simctl get_app_container "$B" app.souldew.mobile data)
rm -rf "$CA/Documents/test" "$CB/Documents/test"
mkjs() { printf 'window.__mp = %s;\n' "$1"; cat "$HERE/world-pp.js"; }
mkjs "{\"role\":\"A\",\"game\":\"${SDT_GAME:-pokemon-red}\",\"secs\":${SDT_SECS:-40},\"kind\":\"${SDT_KIND:-trade}\"}" > "$OUT/a.js"
xcrun simctl launch --terminate-running-process "$A" app.souldew.mobile -sdMute YES -sdTest "$OUT/a.js" -sdImport "$IMP" >/dev/null
LA="$CA/Documents/test/test.log"; LB="$CB/Documents/test/test.log"
for i in $(seq 1 150); do sleep 0.4; [ -f "$LA" ] && grep -q '^[0-9.]* CONFIG ' "$LA" && break; done
CFG=$(grep '^[0-9.]* CONFIG ' "$LA" | head -1 | sed 's/^[0-9.]* CONFIG //')
[ -n "$CFG" ] || { echo "no CONFIG from A"; cut -c 19- "$LA"; exit 1; }
for C in "$CA" "$CB"; do mkdir -p "$C/Library/Application Support/souldew/saves"; cp "${SDT_SAVE:?}" "$C/Library/Application Support/souldew/saves/run-$(echo "$CFG" | sed 's/.*"id":"\([0-9a-f]*\)".*/\1/').sav"; done
mkjs "{\"role\":\"B\",\"cfg\":$CFG,\"game\":\"${SDT_GAME:-pokemon-red}\",\"secs\":${SDT_SECS:-40},\"kind\":\"${SDT_KIND:-trade}\"}" > "$OUT/b.js"
xcrun simctl launch --terminate-running-process "$B" app.souldew.mobile -sdMute YES -sdTest "$OUT/b.js" -sdImport "$IMP" >/dev/null
taken=""
END=$(( $(date +%s) + ${SDT_TIMEOUT:-600} ))
while [ "$(date +%s)" -lt "$END" ]; do
  sleep 0.4
  for pair in "$A:$LA" "$B:$LB"; do
    dev="${pair%%:*}"; lg="${pair#*:}"
    [ -f "$lg" ] || continue
    for n in $(grep -o 'SHOT [A-Za-z0-9_-]*' "$lg" | cut -d' ' -f2); do
      case " $taken " in *" $n "*) ;; *) xcrun simctl io "$dev" screenshot "$OUT/$n.png" >/dev/null 2>&1; taken="$taken $n" ;; esac
    done
  done
  if [ -z "${REC:-}" ] && grep -q "REC start" "$LA" 2>/dev/null; then xcrun simctl io "$A" recordVideo --codec h264 --force "$OUT/A.mp4" >/dev/null 2>&1 & REC=$!; fi
  if [ -n "${REC:-}" ] && grep -q "REC stop" "$LA" 2>/dev/null && kill -0 $REC 2>/dev/null; then kill -INT $REC; fi
  da=$(grep -c -E "(DONE|FAILED)$" "$LA" 2>/dev/null || true); db=$(grep -c -E "(DONE|FAILED)$" "$LB" 2>/dev/null || true)
  [ "${da:-0}" -gt 0 ] && [ "${db:-0}" -gt 0 ] && break
done
if [ -n "${REC:-}" ] && kill -0 $REC 2>/dev/null; then kill -INT $REC; wait $REC 2>/dev/null || true; fi
echo "== A"; cut -c 19- "$LA" | grep -v '^page: ' | cut -c 1-900
echo "== B"; cut -c 19- "$LB" | grep -v '^page: ' | cut -c 1-900
