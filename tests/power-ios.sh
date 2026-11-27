#!/bin/bash
# CPU and wake-ups of the app while a game runs untouched (iOS Simulator, the app's processes are Mac processes):
#   SDT_DEVICE=<simulator udid> tests/power-ios.sh '<driver config with "hold": seconds>' [label]
# Starts the app with the test driver (tests/run-ios.sh), waits for "HOLD START" in the test log and samples with
# `top` for the hold window: CPU % and idle wake-ups per second of the app, its WebContent process and the
# simulator's backboardd (compositing), and per thread of the app (`ps -M`). Prints one summary line per process.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEV="${SDT_DEVICE:?simulator udid}"
LABEL="${2:-hold}"
OUT="${SDT_OUT:-$ROOT/build/test-ios}"
mkdir -p "$OUT"
HOLD=$(echo "$1" | sed -E 's/.*"hold": *([0-9]+).*/\1/')
C=$(xcrun simctl get_app_container "$DEV" app.souldew.mobile data)
rm -rf "$C/Documents/test"
SDT_OUT="$OUT" "$ROOT/tests/run-ios.sh" "$1" $((HOLD + 200)) >"$OUT/$LABEL.log" 2>&1 &
RUN=$!
LOG="$C/Documents/test/test.log"
for _ in $(seq 1 600); do grep -q "HOLD START" "$LOG" 2>/dev/null && break; grep -q -E " (DONE|FAILED)" "$LOG" 2>/dev/null && break; sleep 0.5; done
LD=$(pgrep -f "launchd_sim.*$DEV" | head -1)
kids() { pgrep -P "$LD" -f "$1" | head -1; }
APP=$(kids "souldew.app/souldew")
WEB=$(pgrep -P "$LD" -f "WebContent" | head -1)
BB=$(kids "backboardd")
echo "app=$APP web=$WEB backboardd=$BB" >"$OUT/$LABEL.top"
N=$(( HOLD / 5 ))
# top: first sample has no CPU delta – dropped below
top -l $((N + 1)) -s 5 -pid "$APP" -pid "$WEB" -pid "$BB" -stats pid,command,cpu,idlew,csw,power,threads >>"$OUT/$LABEL.top" 2>/dev/null &
TOP=$!
# per thread of the app, halfway through
sleep $(( HOLD / 2 ))
LC_ALL=C ps -M -p "$APP" >"$OUT/$LABEL.threads" 2>/dev/null || true
wait $TOP || true
wait $RUN || true
# the busiest threads of the app (ps -M thread lines: pid, %CPU, state, priority, system time, user time)
awk 'NR == 2 {printf "   thread  cpu %5s %%  priority %s (main)\n", $4, $6} NR > 2 && NF <= 6 && $2+0 >= 0.5 {printf "   thread  cpu %5s %%  priority %s\n", $2, $4}' "$OUT/$LABEL.threads" 2>/dev/null | sort -k3 -nr | head -6
grep -E "HOLD (START|END)|FAILED" "$OUT/$LABEL.log" | cut -c 1-300
python3 - "$OUT/$LABEL.top" "$APP" "$WEB" "$BB" <<'PY'
import sys, collections
f, app, web, bb = sys.argv[1:5]
names = {app: 'app', web: 'WebContent', bb: 'backboardd'}
rows = collections.defaultdict(list)
for line in open(f):
    p = line.split()
    if len(p) >= 7 and p[0] in names:
        try:
            rows[p[0]].append((float(p[2]), float(p[3].rstrip('+-')), float(p[4].rstrip('+-')), float(p[5])))
        except ValueError:
            pass
for pid, n in names.items():
    v = rows.get(pid, [])[1:]  # (the first sample has no CPU delta)
    if len(v) < 2: continue
    avg = lambda i: sum(x[i] for x in v) / len(v)
    span = 5 * (len(v) - 1)
    # IDLEW and CSW are running totals: per second over the window
    print(f"{n:11s} cpu {avg(0):6.1f} %   energy impact {avg(3):6.1f}   idle wake-ups {(v[-1][1]-v[0][1])/span:6.0f}/s   context switches {(v[-1][2]-v[0][2])/span:6.0f}/s   ({len(v)} samples)")
PY
