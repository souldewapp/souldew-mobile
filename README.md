# souldew for iPhone and Android

souldew is a Nuzlocke and SoulLink companion with built-in emulators: play your own Game Boy, Game Boy Color, Game Boy
Advance and Nintendo DS games, and souldew tracks the run live – catches, deaths, the team, badges and level caps –
alone or linked with up to three friends. This repository is the phone app. The desktop app (macOS, Windows, Linux)
lives in [souldewapp/souldew](https://github.com/souldewapp/souldew); much of the app's logic is shared with it.

Website, downloads, support and privacy policy: **[souldew.app](https://souldew.app)**

souldew includes no games and downloads none. Use only games you own and dumped yourself.

## How it is built

- `ios/` – the iOS shell (Swift): a `WKWebView` for the interface, a Core Animation game view (IOSurface), audio, the souldew
  account (Sign in with Apple / Discord), souldew+ through StoreKit 2 and the in-process link host for trades and
  battles. The Xcode project is generated from `ios/project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen).
- `android/` – the Android shell (Kotlin, Gradle).
- `core/` – the C host that runs the libretro cores (`sdhost.c`) and the link session host (`sdlink.c`, `core/link/`).
- `web/` – the interface, the live readers and the run logic (Preact + htm, plain ES modules, no build step). Parts are
  copied unchanged from the desktop app by `scripts/sync-desktop.mjs`.
- `randomizer/` – Universal Pokémon Randomizer ZX compiled to JavaScript with TeaVM (`web/rando/upr.js`).
- `scripts/` – builds of the emulator cores and the link host's libraries.
- `tests/` – simulator drivers and end-to-end tests. Some of them need a souldew desktop checkout or a local copy of
  souldew's accounts service and are meant for the maintainers.

## Building for the iOS Simulator

Needs a Mac with Apple silicon, Xcode (iOS 17 SDK or newer), XcodeGen, CMake, Ninja, Make and
[RGBDS](https://rgbds.gbdev.io) (`brew install xcodegen cmake ninja rgbds`). Everything is arm64 only.

1. **Link host libraries** (mGBA d58ea8a, SameBoy v1.0.5, melonDS 16f127d with souldew's patch – the desktop's exact
   sources and flags; fetched into `_ref/native/`):

   ```sh
   scripts/build-link.sh all        # → ios/Link/souldewdeps.xcframework, build/link/include, build/link/cflags-*.txt
   ```

2. **Emulator cores** (melonDS DS v1.4.0, mGBA d58ea8a, SameBoy v1.0.5). mGBA and SameBoy come from the sources step 1
   fetched. For melonDS DS, clone [melonDS DS](https://github.com/JesseTG/melonds-ds) at tag `v1.4.0` into `_ref/nds`
   and its dependencies at the versions its CMake files pin into `_ref/nds-deps/<name>` (`date`, `embed-binaries`,
   `fmt`, `glm`, `libretro-common`, `libslirp`, `melonds`, `pntr`, `span-lite`, `yamc`, `zlib`) – the build runs
   CMake offline against them. Then:

   ```sh
   scripts/build-cores.sh ios-sim
   scripts/build-cores.sh ios
   scripts/build-cores.sh xcframework   # → ios/Cores/{melondsds,mgba,sameboy}.xcframework
   ```

3. **The app:**

   ```sh
   cd ios && xcodegen
   xcodebuild -project souldew.xcodeproj -scheme souldew -sdk iphonesimulator -configuration Debug \
     -derivedDataPath ../build/dd CODE_SIGNING_ALLOWED=NO build
   ```

   For a device, set your own team and bundle id (`DEVELOPMENT_TEAM` and `PRODUCT_BUNDLE_IDENTIFIER` in `ios/project.yml`).
   Debug builds contain the test hooks the scripts in `tests/` use; a plain Release build has none.

`build/`, `_ref/`, `ios/Cores/` and `ios/Link/souldewdeps.xcframework` are build outputs and stay out of git.

## Building for Android

`scripts/build-cores.sh android` (Android NDK 27.3.13750724; sources in `_ref/nds`, `_ref/gba` = mGBA 0.10.5,
`_ref/gb` = Gambatte 77f2567), then `cd android && ./gradlew assembleDebug` (JDK 21).

## The randomizer

`web/rando/upr.js` and `web/rando/upr-res.bin` are committed. To rebuild them: `node randomizer/prepare.mjs && node
randomizer/build.mjs` (fetches UPR ZX at tag v4.6.1 and compiles it with TeaVM via Gradle; see the scripts' headers).

## License

The source code is free software under the **GNU General Public License v3.0 or later** – see [LICENSE](LICENSE). The
DS core (melonDS) is GPL-3.0, so the app as a whole is too. Third-party components and their licenses are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); their texts are in `web/licenses/`.

Not covered by the GPL: the souldew name, logo and app icon, souldew+ content and store material – see
[ASSETS.md](ASSETS.md). The app icon in this repository is a neutral placeholder.

## Trademarks

"souldew", the souldew logo and the app icon are trademarks of the souldew team. Forks are welcome under the GPL, but
they must use their own name and icon, must not look official and must not use souldew's servers or accounts – see
[TRADEMARKS.md](TRADEMARKS.md).

souldew is a fan project. It is not affiliated with, endorsed or sponsored by Nintendo, Game Freak, Creatures Inc. or
The Pokémon Company. Pokémon and all related names are trademarks of their respective owners.
