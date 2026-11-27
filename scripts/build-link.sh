#!/bin/bash
# Builds the emulator libraries of the desktop's link host (souldew desktop native/link-host: N linked consoles in one
# process, lockstep – trades and battles) for the iOS app, which runs the link host in-process. Phone and desktop must
# compute bit-identical consoles, so these are the desktop's exact sources and options (scripts/build-native.mjs:
# buildLink, buildSameBoy, buildMelonDS, ninjaDefines, applyPatches), only cross-compiled:
#
#   mGBA       d58ea8a86f30598fbf3958585de3d33028535072  libmgba.a (BUILD_STATIC, LIBMGBA_ONLY, no LTO/scripting/debuggers)
#   SameBoy    v1.0.5 (ea667ad79aa2)                      libsameboylink.a (Core/*.c, time() → sbl_time(), boot ROMs as C)
#   melonDS    16f127dbb587a73371827ce79689c5d237c4b59b  libcore.a + libteakra.a (+ souldew's depth patch, no OpenGL/GDB)
#
#   scripts/build-link.sh ios-sim      iOS Simulator (arm64)  → build/link/ios-sim/libsouldewdeps.a (+ include/, cflags-*.txt)
#   scripts/build-link.sh ios          iOS devices (arm64)    → build/link/ios/…
#   scripts/build-link.sh xcframework  both slices            → ios/Link/souldewdeps.xcframework, build/link/include,
#                                                               build/link/cflags-c.txt, build/link/cflags-cxx.txt
#   scripts/build-link.sh all          ios-sim + ios + xcframework
#   scripts/build-link.sh macos        macOS arm64 (a check: the same libraries for the Mac, to compare with the desktop)
#   scripts/build-link.sh sources      only fetch the sources into _ref/native (+ the melonDS patch)
#   scripts/build-link.sh proof <ios-sim|ios|macos>
#                                      compiles the desktop's link host sources (unchanged, from $SOULDEW_DESKTOP,
#                                      default ../souldew) against build/link/<target> and links an executable – no
#                                      undefined symbols, or it fails. macOS: build/link/macos/proof/linkhost runs
#                                      (--bench 600 --rom … --rom …: its hash must equal the desktop linkhost's)
#   [JOBS=8] [SOURCES_FROM=<dir with link-d58ea8a86f30, sameboy-v1.0.5, melonds-16f127dbb587 checkouts>]
#
# Differences to the desktop, all outside what a console computes: melonDS without its JIT (iOS forbids JIT; the desktop
# switches it off per console in a link session anyway – interpreter only, so every peer computes the same), and the
# iOS deployment target (15.0, like scripts/build-cores.sh). Needs Xcode, cmake, ninja, make, RGBDS (brew install rgbds).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:?target: ios-sim | ios | xcframework | all | macos | sources | proof <target>}"
JOBS="${JOBS:-$(sysctl -n hw.ncpu)}"
NATIVE="$ROOT/_ref/native"
OUT="$ROOT/build/link"
DESKTOP="${SOULDEW_DESKTOP:-$ROOT/../souldew}"

MGBA_REF=d58ea8a86f30598fbf3958585de3d33028535072
SAMEBOY_REF=v1.0.5
SAMEBOY_COMMIT=ea667ad79aa28409f034b1fd6da7304e1844750d
MELONDS_REF=16f127dbb587a73371827ce79689c5d237c4b59b
MGBA_SRC="$NATIVE/link-${MGBA_REF:0:12}"
SB_SRC="$NATIVE/sameboy-$SAMEBOY_REF"
MD_SRC="$NATIVE/melonds-${MELONDS_REF:0:12}"
PATCHES="$ROOT/scripts/link/melonds-patch" # = souldew desktop native/melonds-patch

# no build machine paths in the binaries (desktop scripts/buildpaths.mjs): the checkout reads /souldew, the home /build
PREFIX_MAP=("-ffile-prefix-map=$ROOT=/souldew" "-ffile-prefix-map=$HOME=/build")

log() { echo "== $*"; }
fail() { echo "build-link: $*" >&2; exit 1; }
quiet() { # $1 log file, rest: the command – its output in the log, the log's end on failure
  local f="$1"; shift
  "$@" >>"$f" 2>&1 || { tail -40 "$f"; fail "failed: $* (log: $f)"; }
}

# ---- sources --------------------------------------------------------------------------------------------------------
fetch() { # $1 dir, $2 repo, $3 ref, $4 the commit it must be
  if [ ! -d "$1/.git" ]; then
    if [ -n "${SOURCES_FROM:-}" ]; then
      git clone -q "$SOURCES_FROM/$(basename "$1")" "$1"
    else
      mkdir -p "$1"
      git init -q "$1"
      git -C "$1" remote add origin "$2"
      git -C "$1" fetch -q --depth 1 origin "$3"
      git -C "$1" checkout -q FETCH_HEAD
    fi
  fi
  [ "$(git -C "$1" rev-parse HEAD)" = "$4" ] || fail "$1 is not at $4"
}

sources() {
  mkdir -p "$NATIVE"
  fetch "$MGBA_SRC" https://github.com/mgba-emu/mgba.git "$MGBA_REF" "$MGBA_REF"
  fetch "$SB_SRC" https://github.com/LIJI32/SameBoy.git "$SAMEBOY_REF" "$SAMEBOY_COMMIT"
  fetch "$MD_SRC" https://github.com/JesseTG/melonDS.git "$MELONDS_REF" "$MELONDS_REF"
  # souldew's patches, each once (one whose reverse applies is in already) – applyPatches(src, 'melonds-patch')
  for p in "$PATCHES"/*.patch; do
    git -C "$MD_SRC" apply --reverse --check "$p" 2>/dev/null || git -C "$MD_SRC" apply "$p"
  done
}

# ---- the target -----------------------------------------------------------------------------------------------------
setup() { # $1 target → SDK, TFLAGS (compiler), CMAKE_T (cmake), JIT, TOUT
  case "$1" in
    ios-sim) SDK=iphonesimulator; TRIPLE=arm64-apple-ios15.0-simulator
      CMAKE_T=(-DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT=iphonesimulator -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0) ;;
    ios) SDK=iphoneos; TRIPLE=arm64-apple-ios15.0
      CMAKE_T=(-DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT=iphoneos -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0) ;;
    # (the desktop's: -arch arm64 -mmacosx-version-min=11.0)
    macos) SDK=macosx; TRIPLE=arm64-apple-macos11.0
      CMAKE_T=(-DCMAKE_OSX_SYSROOT=macosx -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0) ;;
    *) fail "unknown target $1" ;;
  esac
  # the JIT: never on iOS; the Mac check builds what the phone builds (MELONDS_JIT=ON: the desktop's own configuration)
  JIT=OFF
  [ "$1" = macos ] && JIT="${MELONDS_JIT:-OFF}"
  SYSROOT="$(xcrun --sdk "$SDK" --show-sdk-path)"
  CC="$(xcrun --sdk "$SDK" -f clang)"
  CXX="$(xcrun --sdk "$SDK" -f clang++)"
  TFLAGS=(-target "$TRIPLE" -isysroot "$SYSROOT")
  TOUT="$OUT/$1"
  mkdir -p "$TOUT"
}

cmake_common() { # the desktop's cmakeTarget() (+ the prefix map through CMAKE_*_FLAGS)
  echo -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5
}

# the -D flags a target's object was compiled with (ninjaDefines: the first DEFINES after its build edge)
ninja_defines() { # $1 build.ninja, $2 the edge's start
  awk -v pre="$2" 'index($0, pre) == 1 { f = 1; next } f && /^  DEFINES = / { sub(/^  DEFINES = /, ""); print; exit }' "$1" |
    tr ' ' '\n' | grep '^-D' | tr '\n' ' ' | sed 's/ $//'
}

# ---- (a) libmgba ------------------------------------------------------------------------------------------------------
build_mgba() {
  local b="$TOUT/mgba" off=() no=()
  for x in QT SDL GL GLES2 GLES3 LIBRETRO SHARED; do off+=("-DBUILD_$x=OFF"); done
  for x in FFMPEG ZLIB LIBZIP MINIZIP PNG SQLITE3 ELF LUA EDITLINE DISCORD_RPC EPOXY JSON_C; do no+=("-DUSE_$x=OFF"); done
  log "mGBA ${MGBA_REF:0:12} → $b/libmgba.a"
  : >"$b.log"
  # shellcheck disable=SC2046
  quiet "$b.log" cmake $(cmake_common) "-DCMAKE_C_FLAGS=${PREFIX_MAP[*]}" "-DCMAKE_CXX_FLAGS=${PREFIX_MAP[*]}" "${CMAKE_T[@]}" \
    -DBUILD_STATIC=ON -DLIBMGBA_ONLY=ON -DBUILD_LTO=OFF -DENABLE_SCRIPTING=OFF -DENABLE_DEBUGGERS=OFF -DENABLE_GDB_STUB=OFF \
    "${off[@]}" "${no[@]}" -S "$MGBA_SRC" -B "$b"
  quiet "$b.log" cmake --build "$b" --parallel "$JOBS" --target mgba
  MGBA_DEFS="$(ninja_defines "$b/build.ninja" 'build CMakeFiles/mgba.dir/src/core/core.c.o')"
  [ -n "$MGBA_DEFS" ] || fail "no DEFINES for libmgba in $b/build.ninja"
  echo "$MGBA_DEFS" >"$b/DEFINES.txt"
}

# ---- (b) SameBoy's core (buildSameBoy) -------------------------------------------------------------------------------
SB_DEFS=(-DGB_INTERNAL -DGB_DISABLE_TIMEKEEPING -DGB_DISABLE_REWIND -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -DGB_DISABLE_CHEAT_SEARCH
  -D_GNU_SOURCE -D_USE_MATH_DEFINES -DNDEBUG "-DGB_VERSION=\"${SAMEBOY_REF#v}\"")
SB_FILES=(gb sgb apu memory mbc timing display camera sm83_cpu joypad save_state random rumble)
# what code compiled against SameBoy's headers needs (buildSameBoy's cflags, besides -I)
SB_API_DEFS=(-DGB_DISABLE_REWIND -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -DGB_DISABLE_CHEAT_SEARCH)

sameboy_bootroms() { # (pb12 is a build-time helper: the host compiler) – shared by every target
  quiet "$OUT/sameboy-bootroms.log" make -C "$SB_SRC" build/bin/BootROMs/cgb_boot.bin build/bin/BootROMs/cgb_boot_fast.bin \
    build/bin/BootROMs/dmg_boot.bin "CC=${HOST_CC:-cc}"
}

c_array() { # $1 name, $2 .bin → `const unsigned char sbl_<name>_boot[] = {…};` as the desktop writes it
  printf 'const unsigned char sbl_%s_boot[] = {%s};\nconst unsigned sbl_%s_boot_length = %s;\n' "$1" \
    "$(od -An -v -tu1 "$2" | tr -s ' \n' '\n\n' | grep -v '^$' | paste -sd, -)" "$1" "$(wc -c <"$2" | tr -d ' ')"
}

build_sameboy() {
  local o="$TOUT/sameboy" bin="$SB_SRC/build/bin/BootROMs"
  mkdir -p "$o"
  log "SameBoy $SAMEBOY_REF → $o/libsameboylink.a"
  sameboy_bootroms
  # (cgb_fast: the Game Boy Color's boot ROM without the logo animation – the engine's solo mode)
  { echo "/* SameBoy's boot ROMs (MIT), assembled from BootROMs/cgb_boot.asm and dmg_boot.asm */"
    c_array cgb "$bin/cgb_boot.bin"; c_array cgb_fast "$bin/cgb_boot_fast.bin"; c_array dmg "$bin/dmg_boot.bin"; } >"$o/sbl_boot.c"
  # the core's time() → the session clock (a header included first – not -Dtime=…)
  printf '%s\n' "/* souldew: SameBoy's clock is the link session's (backend_sameboy.c) */" '#include <time.h>' \
    'time_t sbl_time(time_t *t);' '#define time(t) sbl_time(t)' >"$o/sbl_time.h"
  local objs=()
  for f in "${SB_FILES[@]}"; do
    "$CC" "${PREFIX_MAP[@]}" -O2 -std=gnu11 -w "${TFLAGS[@]}" "${SB_DEFS[@]}" -include "$o/sbl_time.h" -I "$SB_SRC" \
      -c "$SB_SRC/Core/$f.c" -o "$o/$f.o"
    objs+=("$o/$f.o")
  done
  "$CC" "${PREFIX_MAP[@]}" -O2 "${TFLAGS[@]}" -c "$o/sbl_boot.c" -o "$o/sbl_boot.o"
  objs+=("$o/sbl_boot.o")
  xcrun libtool -static -o "$o/libsameboylink.a" "${objs[@]}" 2>/dev/null
}

# ---- (c) melonDS's core (buildMelonDS, without the JIT on iOS) -------------------------------------------------------
build_melonds() {
  local b="$TOUT/melonds"
  log "melonDS ${MELONDS_REF:0:12} (JIT $JIT) → $b/src/libcore.a + libteakra.a"
  : >"$b.log"
  # shellcheck disable=SC2046
  quiet "$b.log" cmake $(cmake_common) "-DCMAKE_C_FLAGS=${PREFIX_MAP[*]}" "-DCMAKE_CXX_FLAGS=${PREFIX_MAP[*]}" "${CMAKE_T[@]}" \
    -DBUILD_QT_SDL=OFF -DENABLE_OGLRENDERER=OFF -DENABLE_GDBSTUB=OFF "-DENABLE_JIT=$JIT" -DENABLE_LTO_RELEASE=OFF -DENABLE_LTO=OFF \
    -DUSE_VCPKG=OFF -DMELONDS_EMBED_BUILD_INFO=OFF -S "$MD_SRC" -B "$b"
  quiet "$b.log" cmake --build "$b" --parallel "$JOBS" --target core
  MD_DEFS="$(ninja_defines "$b/build.ninja" 'build src/CMakeFiles/core.dir/NDS.cpp.o')"
  [ -n "$MD_DEFS" ] || fail "no DEFINES for melonDS in $b/build.ninja"
  echo "$MD_DEFS" >"$b/DEFINES.txt"
}

# ---- (d) one library, the headers, the flags ---------------------------------------------------------------------------
copy_headers() { # $1 source dir, $2 destination – every header below it, same layout
  (cd "$1" && find . \( -name '*.h' -o -name '*.hpp' -o -name '*.inc' \) -not -path './frontend/*' -print) | while read -r h; do
    mkdir -p "$2/$(dirname "$h")"
    cp "$1/$h" "$2/$h"
  done
}

export_target() {
  local i="$TOUT/include"
  log "headers + flags → $i, $TOUT/cflags-{c,cxx}.txt"
  copy_headers "$MGBA_SRC/include" "$i/mgba"
  copy_headers "$TOUT/mgba/include" "$i/mgba" # (mgba/flags.h: the build's)
  mkdir -p "$i/sameboy/Core"
  cp "$SB_SRC"/Core/*.h "$i/sameboy/Core/"
  copy_headers "$MD_SRC/src" "$i/melonds"
  copy_headers "$TOUT/melonds/src" "$i/melonds" # (version.h & co: the build's)
  cp "$TOUT/sameboy/sbl_time.h" "$i/sbl_time.h"
  # the desktop's compile lines for the link host (buildLink): C – the engine, its mGBA/SameBoy backends, native/common;
  # C++ – backend_melonds.cpp. No target/sysroot here (Xcode or proof adds them).
  echo "-O2 -std=gnu11 -Wall -Wno-unused-function $MGBA_DEFS -I $i/mgba -I $i/sameboy ${SB_API_DEFS[*]}" >"$TOUT/cflags-c.txt"
  echo "-O2 -std=c++17 -Wall -Wno-unused-function $MD_DEFS -I $i/melonds" >"$TOUT/cflags-cxx.txt"
}

merge_target() {
  log "→ $TOUT/libsouldewdeps.a"
  xcrun libtool -static -o "$TOUT/libsouldewdeps.a" "$TOUT/mgba/libmgba.a" "$TOUT/sameboy/libsameboylink.a" \
    "$TOUT/melonds/src/libcore.a" "$TOUT/melonds/src/teakra/src/libteakra.a" 2>"$TOUT/libtool.log" ||
    { cat "$TOUT/libtool.log"; fail "libtool failed"; }
  echo "   $(du -h "$TOUT/libsouldewdeps.a" | cut -f1)"
}

build_target() {
  setup "$1"
  sources
  build_mgba
  build_sameboy
  build_melonds
  export_target
  merge_target
}

xcframework() {
  for t in ios ios-sim; do [ -f "$OUT/$t/libsouldewdeps.a" ] || fail "build $t first (scripts/build-link.sh $t)"; done
  # the simulator and the device must agree on every definition (one set of flags for both)
  for f in cflags-c.txt cflags-cxx.txt; do
    [ "$(sed "s#$OUT/ios/#X#g" "$OUT/ios/$f")" = "$(sed "s#$OUT/ios-sim/#X#g" "$OUT/ios-sim/$f")" ] || fail "$f differs between ios and ios-sim"
  done
  diff -r "$OUT/ios/include" "$OUT/ios-sim/include" >/dev/null || fail "the generated headers differ between ios and ios-sim"
  mkdir -p "$ROOT/ios/Link" "$OUT/include"
  rm -rf "${ROOT:?}/ios/Link/souldewdeps.xcframework"
  xcodebuild -create-xcframework -library "$OUT/ios/libsouldewdeps.a" -library "$OUT/ios-sim/libsouldewdeps.a" \
    -output "$ROOT/ios/Link/souldewdeps.xcframework" >/dev/null
  cp -R "$OUT/ios/include/." "$OUT/include/"
  for f in cflags-c.txt cflags-cxx.txt; do sed "s#$OUT/ios/include#$OUT/include#g" "$OUT/ios/$f" >"$OUT/$f"; done
  log "→ ios/Link/souldewdeps.xcframework ($(du -sh "$ROOT/ios/Link/souldewdeps.xcframework" | cut -f1)), $OUT/include, $OUT/cflags-{c,cxx}.txt"
}

# ---- (e) proof: the desktop's link host, unchanged, against these libraries --------------------------------------------
proof() { # $1 target
  setup "$1"
  [ -f "$TOUT/libsouldewdeps.a" ] || fail "build $1 first"
  local lh="$DESKTOP/native/link-host" cm="$DESKTOP/native/common" o="$TOUT/proof" cf cx objs=()
  [ -f "$lh/linkhost.c" ] || fail "no souldew desktop checkout at $DESKTOP (SOULDEW_DESKTOP=…)"
  mkdir -p "$o"
  read -ra cf <"$TOUT/cflags-c.txt"
  read -ra cx <"$TOUT/cflags-cxx.txt"
  if [ "$1" != macos ]; then
    # common/hostio.c → ctr-host/compat.h includes <mach/mach_vm.h>, which the iOS SDK refuses (#error) although
    # mach_vm_region is in iOS's libSystem: for the proof only, a header that declares it (the app replaces hostio.c's
    # stdin/stdout protocol anyway)
    mkdir -p "$o/shim/mach"
    printf '%s\n' '#pragma once' '#include <mach/mach_types.h>' \
      'extern kern_return_t mach_vm_region(vm_map_read_t, mach_vm_address_t *, mach_vm_size_t *, vm_region_flavor_t, vm_region_info_t, mach_msg_type_number_t *, mach_port_t *);' \
      >"$o/shim/mach/mach_vm.h"
    cf+=(-I "$o/shim")
  fi
  log "proof ($1): the link host from $DESKTOP → $o/linkhost"
  for f in "$lh"/{linkhost,seats,session,avout,backend_mgba,backend_sameboy}.c "$cm"/{hostio,ramstream,ffaudio,cadence,depth}.c; do
    local n; n="$(basename "$f" .c)"; [[ "$f" == "$cm/"* ]] && n="common-$n"
    "$CC" "${PREFIX_MAP[@]}" "${cf[@]}" "${TFLAGS[@]}" -c "$f" -o "$o/$n.o"
    objs+=("$o/$n.o")
  done
  "$CXX" "${PREFIX_MAP[@]}" "${cx[@]}" "${TFLAGS[@]}" -c "$lh/backend_melonds.cpp" -o "$o/backend_melonds.o"
  objs+=("$o/backend_melonds.o")
  # (-undefined error is ld's default: a missing symbol fails here)
  "$CXX" "${TFLAGS[@]}" -o "$o/linkhost" "${objs[@]}" "$TOUT/libsouldewdeps.a" -framework CoreFoundation
  echo "   linked: $(file -b "$o/linkhost")"
}

case "$TARGET" in
  sources) sources ;;
  ios-sim | ios | macos) build_target "$TARGET" ;;
  xcframework) xcframework ;;
  all) build_target ios-sim; build_target ios; xcframework ;;
  proof) proof "${2:?proof <ios-sim|ios|macos>}" ;;
  *) fail "unknown target $TARGET" ;;
esac
