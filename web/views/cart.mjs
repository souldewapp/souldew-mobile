// A game as its module, the desktop's cartridge look (web/views/library.mjs Cart) for the phone: a Game Boy cartridge
// (grip ridges, cut corner, arrow), a GBA cartridge (wide, raised top edge), a DS card (small, notched). The label has
// a fixed shape per system; the app ships no box art (lib/covers.mjs), so a DS card shows the ROM's own banner icon
// and title, anything else a plain label with the game's name.
import { html, useEffect, useState } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { gameById } from '../lib/data.mjs';
import { gameName, SYS_LABEL } from '../lib/ui.mjs';
import { catalogCover, ndsBanner } from '../lib/covers.mjs';

const KIND = { gb: 'gb', gbc: 'gb', gba: 'gba', nds: 'nds' };
const DEFAULT = { gb: '#8b8a96', gbc: '#6f5fb0', gba: '#5a4fa8', nds: '#3c3b44' };

/** #rrggbb mixed with white (t > 0) or black (t < 0) – the plastic's light top and shaded bottom (no color-mix on iOS 15). */
function shade(hex, k) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function useBanner(rom, want) {
  const [b, setB] = useState(null);
  useEffect(() => {
    if (!want || !rom?.id) return undefined;
    let live = true;
    ndsBanner(rom.id).then((x) => live && setB(x));
    return () => {
      live = false;
    };
  }, [rom?.id, want]);
  return b;
}

/**
 * rom: a library entry. size: 'tile' (library grid) | 'mini' (run cards). `missing`: the ROM isn't there (greyed).
 */
export function Cart({ rom, game, size = 'tile', missing = false }) {
  const g = game || (rom?.gameId ? gameById(rom.gameId) : null);
  const sys = rom?.system || g?.system || 'gb';
  const kind = KIND[sys] || 'gb';
  const cover = rom ? catalogCover(rom) : null;
  const [broken, setBroken] = useState(false);
  const banner = useBanner(rom, kind === 'nds' && (!cover || broken));
  const color = g?.color || DEFAULT[sys] || '#4a4954';
  const hack = rom && !rom.exact && !!rom.gameId;
  const label = cover && !broken
    ? html`<img src=${cover} alt="" loading="lazy" onError=${() => setBroken(true)} />`
    : banner
      ? html`<span class="cart-banner"><img src=${banner.icon} alt="" /><span class="cart-banner-t">${size === 'mini' ? '' : banner.title.slice(0, 2).join(' · ')}</span></span>`
      : html`<span class="cart-fallback">${size === 'mini' ? (SYS_LABEL[sys] || '') : gameName(rom) || g?.title || ''}</span>`;
  return html`<div class=${`cart cart-${kind} ${size} ${missing ? 'missing' : ''}`} aria-hidden="true">
    <div class="cart-body" style=${`--cc-hi:${shade(color, 0.12)};--cc-lo:${shade(color, -0.3)};--cc-ink:${shade(color, 0.7)}`}>
      <span class="cart-grip"></span>
      <div class="cart-label">${label}</div>
      <div class="cart-foot">${size !== 'mini' && html`<span class="cart-sys">${SYS_LABEL[sys] || sys}${hack ? ` · ${t('lib.hackBadge', 'HACK')}` : ''}</span>`}${kind === 'gb' && html`<span class="cart-arrow"></span>`}</div>
    </div>
  </div>`;
}
