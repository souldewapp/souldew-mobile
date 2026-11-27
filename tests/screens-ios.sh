#!/bin/bash
# The screenshot round on iOS (fresh install, German): Red (GB) to its first catch with an in-game save, Emerald
# (GBA) into Littleroot, Platinum (DS) to its first catch incl. landscape, then the restart check and the home tabs.
#   SDT_DEVICE=<udid> SDT_IMPORT=<folder with ROM copies> tests/screens-ios.sh <out folder>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:?out folder}"
DEV="${SDT_DEVICE:?}"
APP="$ROOT/build/ios-dd/Build/Products/Debug-iphonesimulator/souldew.app"
xcrun simctl uninstall "$DEV" app.souldew.mobile || true
xcrun simctl install "$DEV" "$APP"
SAVE='[{"do":"mash","keys":[["B"]],"max":300},{"do":"press","keys":"START","hold":6,"gap":40},{"do":"press","keys":"DOWN","hold":6,"gap":14,"times":3},{"do":"press","keys":"A","hold":6,"gap":120},{"do":"press","keys":"A","hold":6,"gap":500},{"do":"mash","keys":[["B"]],"max":200}]'
IMPORT="${SDT_IMPORT:-}"
unset SDT_IMPORT
run() { SDT_OUT="$OUT/$1" "$ROOT/tests/run-ios.sh" "$2" "${3:-1800}" | grep -v -E '^ *(step|check) ' | cut -c1-400; }
SDT_IMPORT="$IMPORT" run red "{\"crc\":\"9F7FDD53\",\"name\":\"Kims Nuzlocke\",\"trainer\":\"Kim\",\"lang\":\"de\",\"plan\":\"red\",\"split\":\"wild\",\"save\":$SAVE,\"prefix\":\"gb-\"}"
run gba '{"crc":"1F1C08FB","name":"Smaragd Nuzlocke","trainer":"Kim","lang":"de","plan":"emerald","stepsTo":100,"shots":true,"prefix":"gba-","bench":4}'
run ds '{"crc":"9253921D","name":"Platin Nuzlocke","trainer":"Kim","lang":"de","plan":"platinum","split":"wild","prefix":"ds-","landscape":true,"bench":6,"timeoutMs":3000000}' 3400
run persist '{"crc":"9F7FDD53","name":"Kims Nuzlocke","phase":"resume","bootSteps":[{"do":"wait","frames":300},{"do":"mash","keys":[["A"],["START"]],"max":3000,"until":"party>=2"},{"do":"wait","frames":120},{"do":"press","keys":"A","hold":6,"gap":200},{"do":"check","name":"booted"}],"prefix":"persist-","lang":"de"}' 300
run home '{"crc":"9F7FDD53","name":"Kims Nuzlocke","home":true,"prefix":"home-","lang":"de","shots":false,"leave":false}' 300
