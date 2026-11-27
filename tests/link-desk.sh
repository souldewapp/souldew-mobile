#!/bin/bash
# The phone (iOS Simulator) linked with the real desktop app: the desktop's scripts/link-e2e.mjs --host (souldew 3.0.1,
# scratch data folder, hidden and muted Electron, its own port – never the installed app or its data) builds a SoulLink
# and prints an invite code; the phone joins with it (tests/link-desk.js), and the desktop invites it to trade.
#   SDT_DEVICE=<udid> SDT_DESKTOP=<desktop checkout with node_modules and tools/native> SDT_ROM=<ROM copy>
#   SDT_IMPORT=<folder with the same ROM copy> SDT_OUT=<folder> [SDT_FRAMES=3600] [SDT_GAME=pokemon-red] tests/link-desk.sh
set -euo pipefail
DEV="${SDT_DEVICE:?}"; DESK="${SDT_DESKTOP:?}"; OUT="${SDT_OUT:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/desk"
# (no production service from the test: the bot's address points nowhere, no TURN)
( cd "$DESK" && SOULDEW_LIVE_URL=http://127.0.0.1:9 node scripts/link-e2e.mjs --host --rom "$SDT_ROM" --data "$OUT/desk" --frames "${SDT_FRAMES:-3600}" --no-turn --name Lena > "$OUT/desk.log" 2>&1 ) &
DPID=$!
for i in $(seq 1 300); do sleep 0.5; grep -q 'INVITE CODE: [0-9]\{6\}' "$OUT/desk.log" 2>/dev/null && break; done
CODE=$(grep -o 'INVITE CODE: [0-9]\{6\}' "$OUT/desk.log" | head -1 | grep -o '[0-9]\{6\}')
[ -n "$CODE" ] || { echo "no invite code"; cat "$OUT/desk.log"; kill $DPID 2>/dev/null; exit 1; }
echo "code $CODE"
C=$(xcrun simctl get_app_container "$DEV" app.souldew.mobile data)
rm -rf "$C/Documents/test"
{ printf 'window.__mp = {"code":"%s","game":"%s"};\n' "$CODE" "${SDT_GAME:-pokemon-red}"; cat "$HERE/link-desk.js"; } > "$OUT/phone.js"
xcrun simctl launch --terminate-running-process "$DEV" app.souldew.mobile -sdMute YES -sdTest "$OUT/phone.js" -sdImport "${SDT_IMPORT:?}" >/dev/null
LG="$C/Documents/test/test.log"
taken=""
END=$(( $(date +%s) + ${SDT_TIMEOUT:-900} ))
while [ "$(date +%s)" -lt "$END" ]; do
  sleep 0.5
  [ -f "$LG" ] || continue
  for n in $(grep -o 'SHOT [A-Za-z0-9_-]*' "$LG" | cut -d' ' -f2); do
    case " $taken " in *" $n "*) ;; *) xcrun simctl io "$DEV" screenshot "$OUT/$n.png" >/dev/null 2>&1; taken="$taken $n" ;; esac
  done
  grep -q -E "(DONE|FAILED)$" "$LG" && break
done
wait $DPID || true
echo "== desktop"; grep -v "^\s*$" "$OUT/desk.log" | tail -25 | cut -c 1-700
echo "== phone"; cut -c 19- "$LG" | grep -v '^page: ' | cut -c 1-700
