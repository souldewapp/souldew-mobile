# Assets

What in this repository is covered by the GPL-3.0, and what is not.

## Not in this repository – all rights reserved

These belong to the souldew team, are not licensed under the GPL and are not part of this repository:

| Asset | In this repository instead |
|---|---|
| The official souldew app icon (iOS `ios/Resources/AppIcon.icon/Assets/*.svg` and the icon's background colour in `icon.json`, Android `android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png`, the onboarding picture `web/icon.png`) | Neutral grey placeholders at the same paths and sizes, so the project builds as it is. Replace them with your own icon – see [TRADEMARKS.md](TRADEMARKS.md). |
| souldew+ content: the looks, skins, banners, frames, themes and other pack files sold as souldew+ | Not shipped. The official app downloads them from souldew's accounts service, encrypted for the signed-in account and signed with keys that are not in this repository. The code that reads a pack (`web/lib/cosmetics/pack/`) is here; the content is not. |
| App Store and Play Store material: screenshots, previews, store texts, promotional art | Not shipped. |

The souldew name and logo are trademarks of the souldew team ([TRADEMARKS.md](TRADEMARKS.md)), wherever they appear.

## In this repository, under the GPL-3.0

Everything else that souldew made is under the GPL-3.0 like the code, including:

- `web/assets/handheld/` – the sticker sheet for "Your handheld" and the preview stills of the 3D launch looks. The same
  files are published under the GPL-3.0 in the desktop repository,
  [souldewapp/souldew](https://github.com/souldewapp/souldew) (`web/assets/handheld/`).
- The look definitions and drawing code in `web/lib/cosmetics/` and `web/lib/handheld/` (also in the desktop
  repository).
- `web/fonts/PixelDigits-*.ttf` – made by this project (the desktop's `scripts/build-pixel-digits.mjs`).

## Third-party assets

Fonts (IBM Plex, Pixelify Sans, Silkscreen – SIL OFL 1.1, texts in `web/fonts/` and `web/licenses/`), data and code of
other projects are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

There are no games, ROMs, save files, BIOS files, box art or Pokémon artwork in this repository. Pokémon pictures are
decoded at runtime from the player's own game files.
