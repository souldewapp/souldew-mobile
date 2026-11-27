#!/bin/bash
# Builds the libretro cores for the mobile apps – the same sources and versions as the desktop's
# scripts/build-native.mjs, cross-compiled. Android: melonDS DS v1.4.0, mGBA 0.10.5, Gambatte 77f2567 (built without its
# GPL-3 cc_resampler, scripts/cores/gambatte). iOS: melonDS DS v1.4.0, mGBA at the link host's commit d58ea8a (desktop
# buildGba) and SameBoy v1.0.5's libretro core (desktop buildGb) – the desktop fast player's versions, so save states
# pass between phone, desktop and the in-process link host (scripts/build-link.sh) both ways. Gambatte is Android only
# (the iOS app plays the Game Boy on SameBoy and doesn't ship it):
#
#   scripts/build-cores.sh ios-sim     iOS Simulator (arm64)            → build/cores/ios-sim/*.framework
#   scripts/build-cores.sh ios         iOS devices (arm64)              → build/cores/ios/*.framework
#   scripts/build-cores.sh xcframework both of the above as .xcframework → ios/Cores/*.xcframework
#   scripts/build-cores.sh android     Android arm64-v8a (+ x86_64 with ABIS="arm64-v8a x86_64")
#                                                                       → android/app/src/main/jniLibs/<abi>/*.so
#   [ONLY="nds gba sameboy"] [JOBS=8]   (iOS: nds gba sameboy; Android: ONLY="nds gba gb" – gb = Gambatte, Android only)
#
# Sources: _ref/{nds,gba,gb} (+ _ref/nds-deps, melonDS DS's dependencies at the versions its CMake pins), cloned by
# scripts/fetch-sources.sh; iOS's gba and sameboy: _ref/native/{link-d58ea8a86f30,sameboy-v1.0.5} (scripts/build-link.sh
# sources fetches them). iOS forbids JIT: melonDS runs its interpreter there (CMake turns the JIT off for iOS).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:?target: ios-sim | ios | xcframework | android}"
ONLY="${ONLY:-$([ "$TARGET" = android ] && echo "nds gba gb" || echo "nds gba sameboy")}"
JOBS="${JOBS:-$(sysctl -n hw.ncpu 2>/dev/null || nproc)}"
REF="$ROOT/_ref"
OUT="$ROOT/build/cores/$TARGET"
NDK="${ANDROID_NDK_HOME:-$HOME/Library/Android/sdk/ndk/27.3.13750724}"
# iOS: the desktop fast player's GBA and GB/GBC cores – the link host's sources (scripts/build-link.sh)
LINK_MGBA="$REF/native/link-d58ea8a86f30"
LINK_SAMEBOY="$REF/native/sameboy-v1.0.5"
# no build machine paths in the binaries (desktop scripts/buildpaths.mjs)
PREFIX_MAP="-ffile-prefix-map=$ROOT=/souldew -ffile-prefix-map=$HOME=/build"

# melonDS DS fetches its dependencies with FetchContent; offline: their sources (the desktop build's pinned
# versions) are linked into <build>/_deps/<name>-src and FetchContent is told not to download anything
deps_args() { # $1 build dir
  mkdir -p "$1/_deps"
  for d in "$REF"/nds-deps/*; do ln -sfn "$d" "$1/_deps/$(basename "$d")-src"; done
  echo "-DFETCHCONTENT_BASE_DIR=$1/_deps -DFETCHCONTENT_FULLY_DISCONNECTED=ON"
}

# $1 = abi (android) → cmake toolchain args
toolchain() {
  case "$TARGET" in
    ios-sim) echo "-DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT=iphonesimulator -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=17.0" ;;
    ios) echo "-DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT=iphoneos -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=17.0" ;;
    android) echo "-DCMAKE_TOOLCHAIN_FILE=$NDK/build/cmake/android.toolchain.cmake -DANDROID_ABI=$1 -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_static" ;;
  esac
}

build_one() { # $1 key, $2 abi/arch, $3 build dir
  local key="$1" abi="$2" b="$3"
  # shellcheck disable=SC2046
  case "$key" in
    nds)
      cmake -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 $(toolchain "$abi") $(deps_args "$b") \
        -DENABLE_OPENGL=OFF -DENABLE_GLES=OFF -DENABLE_JIT=$([ "$TARGET" = android ] && echo ON || echo OFF) \
        -DENABLE_LTO_RELEASE=OFF -DBUILD_TESTING=OFF -DTRACY_ENABLE=OFF -S "$REF/nds" -B "$b" >"$b.log" 2>&1 || { tail -40 "$b.log"; exit 1; }
      cmake --build "$b" --parallel "$JOBS" >>"$b.log" 2>&1 || { tail -60 "$b.log"; exit 1; }
      find "$b/src/libretro" -maxdepth 1 \( -name 'melondsds_libretro*.so' -o -name 'melondsds_libretro*.dylib' \) | head -1
      ;;
    gba)
      local off=() no=() src="$REF/gba" extra=()
      for x in QT SDL GL GLES2 GLES3 EPOXY; do off+=("-DBUILD_${x}=OFF"); done
      if [ "$TARGET" = android ]; then
        for x in FFMPEG ZLIB LIBZIP MINIZIP PNG SQLITE3 ELF LUA EDITLINE DISCORD_RPC EPOXY JSON_C DEBUGGERS GDB_STUB; do no+=("-DUSE_${x}=OFF"); done
      else
        # iOS: the desktop's buildGba() – mGBA's libretro core at the link host's commit (one save-state format with it)
        src="$LINK_MGBA"
        for x in FFMPEG ZLIB LIBZIP MINIZIP PNG SQLITE3 ELF LUA EDITLINE DISCORD_RPC EPOXY JSON_C; do no+=("-DUSE_${x}=OFF"); done
        extra=(-DENABLE_SCRIPTING=OFF -DENABLE_DEBUGGERS=OFF -DENABLE_GDB_STUB=OFF -DBUILD_LTO=OFF "-DCMAKE_C_FLAGS=$PREFIX_MAP" "-DCMAKE_CXX_FLAGS=$PREFIX_MAP")
      fi
      cmake -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 $(toolchain "$abi") -DBUILD_LIBRETRO=ON -DBUILD_SHARED=OFF \
        -DBUILD_STATIC=OFF -DSKIP_LIBRARY=ON ${extra[@]+"${extra[@]}"} "${off[@]}" "${no[@]}" -S "$src" -B "$b" >"$b.log" 2>&1 || { tail -40 "$b.log"; exit 1; }
      cmake --build "$b" --parallel "$JOBS" --target mgba_libretro >>"$b.log" 2>&1 || { tail -60 "$b.log"; exit 1; }
      find "$b" -maxdepth 1 \( -name 'mgba_libretro*.so' -o -name 'mgba_libretro*.dylib' \) | head -1
      ;;
    gb)
      [ "$TARGET" = android ] || { echo "gb (Gambatte): Android only – the iOS app plays the Game Boy on SameBoy (ONLY=sameboy)" >&2; exit 1; }
      cmake -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 $(toolchain "$abi") -S "$ROOT/scripts/cores/gambatte" -B "$b" >"$b.log" 2>&1 || { tail -40 "$b.log"; exit 1; }
      cmake --build "$b" --parallel "$JOBS" >>"$b.log" 2>&1 || { tail -60 "$b.log"; exit 1; }
      find "$b" -maxdepth 1 \( -name 'gambatte_libretro*.so' -o -name 'gambatte_libretro*.dylib' \) | head -1
      ;;
    sameboy)
      # iOS: the desktop's buildGb() – SameBoy v1.0.5's libretro core (the link host's Game Boy / Game Boy Color emulator)
      # with the fast Game Boy Color boot ROM built in; its Makefile's macOS platform, cross-compiled (the desktop's
      # flags, only the target differs)
      [ "$TARGET" != android ] || { echo "sameboy: iOS only" >&2; exit 1; }
      local sb="$LINK_SAMEBOY" boot="$b-bootroms" sdk triple
      sdk=$([ "$TARGET" = ios ] && echo iphoneos || echo iphonesimulator)
      triple="arm64-apple-ios15.0$([ "$TARGET" = ios-sim ] && echo -simulator)"
      mkdir -p "$b" "$boot"
      make -C "$sb" bootroms build/bin/BootROMs/cgb_boot_fast.bin "CC=${HOST_CC:-cc}" >"$b.log" 2>&1 || { tail -40 "$b.log"; exit 1; } # (pb12: host)
      for r in agb cgb cgb0 dmg mgb sgb sgb2; do
        cp "$sb/build/bin/BootROMs/$([ "$r" = cgb ] && echo cgb_boot_fast || echo "${r}_boot").bin" "$boot/${r}_boot.bin" # (newer: libretro/*_boot.c are remade)
      done
      local mk=(-C "$sb/libretro" platform=osx CROSS_COMPILE=1 "LIBRETRO_APPLE_PLATFORM=$triple"
        "LIBRETRO_APPLE_ISYSROOT=$(xcrun --sdk "$sdk" --show-sdk-path)" ARCHFLAGS= "BOOTROMS_DIR=$boot" "BIN=$b" CC=cc 'GIT_VERSION=" souldew"')
      CFLAGS="$PREFIX_MAP" make "${mk[@]}" clean >>"$b.log" 2>&1 # (its objects sit next to the sources: none of another target's)
      CFLAGS="$PREFIX_MAP" make "${mk[@]}" -j"$JOBS" >>"$b.log" 2>&1 || { tail -60 "$b.log"; exit 1; }
      find "$b" -maxdepth 1 -name 'sameboy_libretro*.dylib' | head -1
      ;;
  esac
}

name_of() { case "$1" in nds) echo melondsds ;; gba) echo mgba ;; gb) echo gambatte ;; sameboy) echo sameboy ;; esac; }

# a dylib → <name>.framework (iOS loads embedded frameworks; loose dylibs aren't allowed in an app)
frameworkify() { # $1 dylib, $2 name, $3 out dir, $4 platform (iPhoneSimulator|iPhoneOS)
  local fw="$3/$2.framework"
  rm -rf "$fw"
  mkdir -p "$fw"
  cp "$1" "$fw/$2"
  install_name_tool -id "@rpath/$2.framework/$2" "$fw/$2"
  cat >"$fw/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>$2</string>
  <key>CFBundleIdentifier</key><string>app.souldew.core.$2</string>
  <key>CFBundleName</key><string>$2</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>$4</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
</dict></plist>
PLIST
  # (the cores stat() files in the app's container: a privacy manifest of their own, besides the app's)
  cp "$ROOT/scripts/cores/PrivacyInfo.xcprivacy" "$fw/PrivacyInfo.xcprivacy"
}

case "$TARGET" in
  ios-sim | ios)
    mkdir -p "$OUT"
    plat=$([ "$TARGET" = ios ] && echo iPhoneOS || echo iPhoneSimulator)
    case " $ONLY " in *" gba "* | *" sameboy "*) "$ROOT/scripts/build-link.sh" sources ;; esac
    for k in $ONLY; do
      echo "== $k ($TARGET)"
      # (gba: its own build folder – not one configured for Android's mGBA 0.10.5 source)
      lib=$(build_one "$k" arm64 "$OUT/build-$k$([ "$k" = gba ] && echo -link)" | tail -1)
      [ -f "$lib" ] || { echo "no library for $k"; exit 1; }
      frameworkify "$lib" "$(name_of "$k")" "$OUT" "$plat"
      echo "   → $OUT/$(name_of "$k").framework ($(du -h "$lib" | cut -f1))"
    done
    ;;
  xcframework)
    mkdir -p "$ROOT/ios/Cores"
    for k in $ONLY; do
      n=$(name_of "$k")
      rm -rf "$ROOT/ios/Cores/$n.xcframework"
      xcodebuild -create-xcframework -framework "$ROOT/build/cores/ios/$n.framework" -framework "$ROOT/build/cores/ios-sim/$n.framework" \
        -output "$ROOT/ios/Cores/$n.xcframework" >/dev/null
      echo "   → ios/Cores/$n.xcframework"
    done
    ;;
  android)
    for abi in ${ABIS:-arm64-v8a}; do
      dst="$ROOT/android/app/src/main/jniLibs/$abi"
      mkdir -p "$dst" "$OUT"
      for k in $ONLY; do
        echo "== $k (android $abi)"
        lib=$(build_one "$k" "$abi" "$OUT/build-$k-$abi" | tail -1)
        [ -f "$lib" ] || { echo "no library for $k"; exit 1; }
        "$NDK/toolchains/llvm/prebuilt/darwin-x86_64/bin/llvm-strip" --strip-unneeded -o "$dst/lib$(name_of "$k").so" "$lib"
        echo "   → $dst/lib$(name_of "$k").so ($(du -h "$dst/lib$(name_of "$k").so" | cut -f1))"
      done
    done
    ;;
esac
