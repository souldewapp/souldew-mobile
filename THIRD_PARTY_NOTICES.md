# Third-party notices

souldew for iPhone and Android is licensed under the GNU General Public License v3.0 or later ([LICENSE](LICENSE)).
It includes, or bundles into the built app, the third-party components below under their own licenses. The license
texts are in [`web/licenses/`](web/licenses/) and ship inside the app (More › About souldew › Open-source licenses);
the list is generated from [`web/licenses/index.json`](web/licenses/index.json), which the app's licenses screen reads.
Assets that are not covered by the GPL are listed in [ASSETS.md](ASSETS.md).

| Component | Version | License | Text | Platform | Project |
|---|---|---|---|---|---|
| melonDS DS | 1.4.0 (commit f394adb) | GPL-3.0-or-later | [GPL-3.0.txt](web/licenses/GPL-3.0.txt) | iOS, Android | https://github.com/JesseTG/melonds-ds |
| melonDS | 1.1 (JesseTG/melonDS fork, commit 16f127d) | GPL-3.0-or-later | [GPL-3.0.txt](web/licenses/GPL-3.0.txt) | iOS, Android | https://github.com/melonDS-emu/melonDS |
| teakra | as bundled in melonDS 16f127d | MIT | [MIT-teakra.txt](web/licenses/MIT-teakra.txt) | iOS, Android | https://github.com/wwylele/teakra |
| blip_buf | 1.1.0 (bundled in melonDS; on Android also in mGBA 0.10.5) | LGPL-2.1-or-later | [LGPL-2.1.txt](web/licenses/LGPL-2.1.txt) | iOS, Android | http://www.slack.net/~ant/ |
| FatFs | R0.14b (bundled in melonDS) | BSD-1-Clause (FatFs license) | [BSD-FatFs.txt](web/licenses/BSD-FatFs.txt) | iOS, Android | http://elm-chan.org/fsw/ff/ |
| FreeBIOS (DraStic BIOS replacement) | as bundled in melonDS 16f127d | BSD-2-Clause | [BSD-FreeBIOS.txt](web/licenses/BSD-FreeBIOS.txt) | iOS, Android | https://github.com/melonDS-emu/melonDS/tree/master/freebios |
| xxHash | 0.8.3 (bundled in melonDS) | BSD-2-Clause | [BSD-xxHash.txt](web/licenses/BSD-xxHash.txt) | iOS, Android | https://github.com/Cyan4973/xxHash |
| SHA-1 in C | as bundled in melonDS 16f127d | Public domain | [PD-sha1.txt](web/licenses/PD-sha1.txt) | iOS, Android | https://github.com/clibs/sha1 |
| Tiny AES in C | as bundled in melonDS 16f127d | Unlicense | [Unlicense.txt](web/licenses/Unlicense.txt) | iOS, Android | https://github.com/kokke/tiny-AES-c |
| libpcap / WinPcap headers | as bundled in melonDS 16f127d | BSD-4-Clause-UC AND BSD-3-Clause | [BSD-pcap.txt](web/licenses/BSD-pcap.txt) | iOS, Android | https://www.tcpdump.org/ |
| Dolphin (JIT code emitters) | as bundled in melonDS 16f127d | GPL-2.0-or-later | [GPL-2.0.txt](web/licenses/GPL-2.0.txt) | android | https://github.com/dolphin-emu/dolphin |
| libslirp | 4.8.0 (JesseTG/libslirp-mirror, commit e61dbd4) | BSD-3-Clause (and others, see text) | [BSD-libslirp.txt](web/licenses/BSD-libslirp.txt) | iOS, Android | https://gitlab.freedesktop.org/slirp/libslirp |
| libretro-common | commit fa8a1b5 (melonDS DS); retro_inline.h bundled in SameBoy 1.0.5 (iOS); copy bundled in Gambatte 77f2567 (Android) | MIT | [MIT-libretro-common.txt](web/licenses/MIT-libretro-common.txt) | iOS, Android | https://github.com/libretro/libretro-common |
| {fmt} | 12.2.0 | MIT | [MIT-fmt.txt](web/licenses/MIT-fmt.txt) | iOS, Android | https://github.com/fmtlib/fmt |
| OpenGL Mathematics (GLM) | commit 6f14f47 (1.1.0 development) | MIT (or Happy Bunny License) | [MIT-glm.txt](web/licenses/MIT-glm.txt) | iOS, Android | https://github.com/g-truc/glm |
| pntr | commit a47fe16 | Zlib | [Zlib-pntr.txt](web/licenses/Zlib-pntr.txt) | iOS, Android | https://github.com/robloach/pntr |
| stb_image, stb_image_write, stb_truetype | stb_image 2.30, stb_image_write 1.16, stb_truetype 1.26 (bundled in pntr) | MIT OR Unlicense | [MIT-stb.txt](web/licenses/MIT-stb.txt) | iOS, Android | https://github.com/nothings/stb |
| font8x8 | bundled in pntr | Public domain | [PD-font8x8.txt](web/licenses/PD-font8x8.txt) | iOS, Android | https://github.com/dhepper/font8x8 |
| span lite | commit f63fe29 (0.11.0+) | BSL-1.0 | [BSL-1.0.txt](web/licenses/BSL-1.0.txt) | iOS, Android | https://github.com/martinmoene/span-lite |
| yamc | commit 4e015a7 | MIT | [MIT-yamc.txt](web/licenses/MIT-yamc.txt) | iOS, Android | https://github.com/yohhoy/yamc |
| date | 3.0.5 | MIT | [MIT-date.txt](web/licenses/MIT-date.txt) | iOS, Android | https://github.com/HowardHinnant/date |
| zlib | 1.3.2 | Zlib | [Zlib-zlib.txt](web/licenses/Zlib-zlib.txt) | iOS, Android | https://zlib.net/ |
| Open Sans (font) | as bundled in melonDS DS 1.4.0 | OFL-1.1 | [OFL-OpenSans.txt](web/licenses/OFL-OpenSans.txt) | iOS, Android | https://github.com/googlefonts/opensans |
| mGBA | commit d58ea8a (0.11 development, the souldew desktop’s) | MPL-2.0 | [MPL-2.0.txt](web/licenses/MPL-2.0.txt) | ios | https://github.com/mgba-emu/mgba |
| mGBA | 0.10.5 (commit 26b7884) | MPL-2.0 | [MPL-2.0.txt](web/licenses/MPL-2.0.txt) | android | https://github.com/mgba-emu/mgba |
| inih | as bundled in mGBA (d58ea8a on iOS, 0.10.5 on Android) | BSD-3-Clause | [BSD-inih.txt](web/licenses/BSD-inih.txt) | iOS, Android | https://github.com/benhoyt/inih |
| vita-mksfoex / pspsdk mksfoex (in mGBA’s SFO writer) | as bundled in mGBA d58ea8a | MIT AND BSD-3-Clause | [MIT-BSD-sfo.txt](web/licenses/MIT-BSD-sfo.txt) | ios | https://github.com/mgba-emu/mgba/blob/d58ea8a86f30598fbf3958585de3d33028535072/src/util/sfo.c |
| SameBoy | 1.0.5 (commit ea667ad) | MIT (Expat) | [MIT-sameboy.txt](web/licenses/MIT-sameboy.txt) | ios | https://github.com/LIJI32/SameBoy |
| Gambatte (libretro) | commit 77f2567 | GPL-2.0-only | [GPL-2.0.txt](web/licenses/GPL-2.0.txt) | android | https://github.com/libretro/gambatte-libretro |
| blipper | as bundled in Gambatte 77f2567 | MIT | [MIT-blipper.txt](web/licenses/MIT-blipper.txt) | android | https://github.com/libretro/gambatte-libretro |
| libretro API header (libretro.h) | as in souldew’s core host and the cores | MIT | [MIT-libretro-api.txt](web/licenses/MIT-libretro-api.txt) | iOS, Android | https://github.com/libretro/libretro-common |
| Universal Pokemon Randomizer ZX | 4.6.1 | GPL-3.0-or-later | [GPL-3.0.txt](web/licenses/GPL-3.0.txt) | iOS, Android | https://github.com/Ajarmar/universal-pokemon-randomizer-zx |
| DSDecmp (Java port) | as bundled in UPR ZX 4.6.1 | MIT | [MIT-DSDecmp.txt](web/licenses/MIT-DSDecmp.txt) | iOS, Android | https://github.com/Barubary/dsdecmp |
| TeaVM (runtime and class library) | 0.16.0 | Apache-2.0 | [Apache-2.0.txt](web/licenses/Apache-2.0.txt) | iOS, Android | https://github.com/konsoletyper/teavm |
| JZlib | 1.1.3 | BSD-3-Clause | [BSD-jzlib.txt](web/licenses/BSD-jzlib.txt) | iOS, Android | https://github.com/ymnk/jzlib |
| htm | 3.1.1 (htm/preact standalone build) | Apache-2.0 | [Apache-2.0.txt](web/licenses/Apache-2.0.txt) | iOS, Android | https://github.com/developit/htm |
| Preact | 10.x (bundled in htm 3.1.1's standalone build) | MIT | [MIT-preact.txt](web/licenses/MIT-preact.txt) | iOS, Android | https://github.com/preactjs/preact |
| MQTT.js | 5.16.1 | MIT | [MIT-mqtt.txt](web/licenses/MIT-mqtt.txt) | iOS, Android | https://github.com/mqttjs/MQTT.js |
| mqtt-packet | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-mqtt-packet.txt](web/licenses/MIT-mqtt-packet.txt) | iOS, Android | https://github.com/mqttjs/mqtt-packet |
| bl (BufferList) | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-bl.txt](web/licenses/MIT-bl.txt) | iOS, Android | https://github.com/rvagg/bl |
| debug | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-debug.txt](web/licenses/MIT-debug.txt) | iOS, Android | https://github.com/debug-js/debug |
| ms | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-ms.txt](web/licenses/MIT-ms.txt) | iOS, Android | https://github.com/vercel/ms |
| readable-stream | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-readable-stream.txt](web/licenses/MIT-readable-stream.txt) | iOS, Android | https://github.com/nodejs/readable-stream |
| string_decoder | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-string_decoder.txt](web/licenses/MIT-string_decoder.txt) | iOS, Android | https://github.com/nodejs/string_decoder |
| safe-buffer | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-safe-buffer.txt](web/licenses/MIT-safe-buffer.txt) | iOS, Android | https://github.com/feross/safe-buffer |
| inherits | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | ISC | [ISC-inherits.txt](web/licenses/ISC-inherits.txt) | iOS, Android | https://github.com/isaacs/inherits |
| process-nextick-args | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-process-nextick-args.txt](web/licenses/MIT-process-nextick-args.txt) | iOS, Android | https://github.com/calvinmetcalf/process-nextick-args |
| lru-cache | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | ISC | [ISC-lru-cache.txt](web/licenses/ISC-lru-cache.txt) | iOS, Android | https://github.com/isaacs/node-lru-cache |
| rfdc | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-rfdc.txt](web/licenses/MIT-rfdc.txt) | iOS, Android | https://github.com/davidmarkclements/rfdc |
| worker-timers | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-worker-timers.txt](web/licenses/MIT-worker-timers.txt) | iOS, Android | https://github.com/chrisguttandin/worker-timers |
| worker-timers-broker | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-worker-timers-broker.txt](web/licenses/MIT-worker-timers-broker.txt) | iOS, Android | https://github.com/chrisguttandin/worker-timers-broker |
| worker-timers-worker | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-worker-timers-worker.txt](web/licenses/MIT-worker-timers-worker.txt) | iOS, Android | https://github.com/chrisguttandin/worker-timers-worker |
| broker-factory | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-broker-factory.txt](web/licenses/MIT-broker-factory.txt) | iOS, Android | https://github.com/chrisguttandin/broker-factory |
| fast-unique-numbers | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-fast-unique-numbers.txt](web/licenses/MIT-fast-unique-numbers.txt) | iOS, Android | https://github.com/chrisguttandin/fast-unique-numbers |
| @babel/runtime (regenerator-runtime) | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-babel-runtime.txt](web/licenses/MIT-babel-runtime.txt) | iOS, Android | https://github.com/babel/babel |
| ws (browser stub) | as bundled in MQTT.js 5.16.1 (dist/mqtt.esm.js) | MIT | [MIT-ws.txt](web/licenses/MIT-ws.txt) | iOS, Android | https://github.com/websockets/ws |
| @jspm/core (Node.js browser polyfills) | 2.x (as bundled in MQTT.js 5.16.1) | Apache-2.0 (polyfills: MIT, BSD-3-Clause, see text) | [LICENSE-jspm-core.txt](web/licenses/LICENSE-jspm-core.txt) | iOS, Android | https://github.com/jspm/jspm-core |
| Trystero (Nostr strategy, release bundle) | 0.26.0 | MIT | [MIT-trystero.txt](web/licenses/MIT-trystero.txt) | iOS, Android | https://github.com/dmotz/trystero |
| noble-secp256k1 | 3.2.0 (bundled in Trystero 0.26.0) | MIT | [MIT-noble-secp256k1.txt](web/licenses/MIT-noble-secp256k1.txt) | iOS, Android | https://github.com/paulmillr/noble-secp256k1 |
| three.js | r180 (core, module build and the RoomEnvironment addon) | MIT | [MIT-three.txt](web/licenses/MIT-three.txt) | iOS, Android | https://github.com/mrdoob/three.js |
| QR Code generator library (Project Nayuki) | structure followed by web/shared/qr.mjs | MIT | [MIT-qrcodegen.txt](web/licenses/MIT-qrcodegen.txt) | iOS, Android | https://www.nayuki.io/page/qr-code-generator-library |
| IBM Plex Sans / IBM Plex Mono (fonts) | as bundled (woff2 subsets) | OFL-1.1 | [OFL-IBMPlex.txt](web/licenses/OFL-IBMPlex.txt) | iOS, Android | https://github.com/IBM/plex |
| Pixelify Sans (font) | as bundled (woff2 subsets) | OFL-1.1 | [OFL-PixelifySans.txt](web/licenses/OFL-PixelifySans.txt) | iOS, Android | https://github.com/eifetx/Pixelify-Sans |
| Silkscreen (font) | as bundled (woff2 subset) | OFL-1.1 | [OFL-Silkscreen.txt](web/licenses/OFL-Silkscreen.txt) | iOS, Android | https://github.com/googlefonts/silkscreen |
| Pixel Digits (font) | souldew (scripts/build-pixel-digits.mjs) | GPL-3.0-or-later | [GPL-3.0.txt](web/licenses/GPL-3.0.txt) | iOS, Android | https://github.com/souldewapp/souldew/blob/main/scripts/build-pixel-digits.mjs |
| PokéAPI (data) | CSV data of 2026-10-17 / 2026-11-12 | BSD-3-Clause | [BSD-PokeAPI.txt](web/licenses/BSD-PokeAPI.txt) | iOS, Android | https://github.com/PokeAPI/pokeapi |
| PKHeX (data) | resources as of 2026 | GPL-3.0 | [GPL-3.0.txt](web/licenses/GPL-3.0.txt) | iOS, Android | https://github.com/kwsch/PKHeX |

## Built from source, not in this repository

The emulator cores and the link host's emulator libraries are built by `scripts/build-cores.sh` and
`scripts/build-link.sh` from the upstream sources at the versions named above (fetched into `_ref/`, not committed) and
land in `ios/Cores/`, `ios/Link/` and `android/app/src/main/jniLibs/` (git-ignored). The corresponding source of each is
that upstream tag or commit plus, where named, souldew's patch in `scripts/link/melonds-patch/` and the Gambatte build
files in `scripts/cores/gambatte/`. The randomizer (`web/rando/upr.js`, `web/rando/upr-res.bin`) is Universal Pokémon
Randomizer ZX 4.6.1 compiled to JavaScript with TeaVM by `randomizer/build.mjs` from UPR's tag v4.6.1 plus the sources
in `randomizer/src/`.

## Data and names

- Pokémon data in `web/shared/data/` (names, types, moves, locations, encounter tables) was derived from
  [PokeAPI](https://pokeapi.co) (BSD-3-Clause for the PokeAPI code; the underlying game data belongs to its owners),
  [PKHeX](https://github.com/kwsch/PKHeX) resources (GPL-3.0), the [pret](https://github.com/pret) disassemblies and
  community documentation – see `web/shared/data/ATTRIBUTION.md`.
- The app contains no box art and no Pokémon artwork. Pokémon pictures are decoded at runtime from the player's own game
  files.
- Pokémon and all related names are trademarks of Nintendo, Game Freak, Creatures Inc. and The Pokémon Company. souldew
  is not affiliated with or endorsed by them.
