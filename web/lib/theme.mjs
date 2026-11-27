// The phone's half of the desktop's web/lib/theme.mjs that the synced cosmetics use: after a souldew+ skin changed the
// page's colours, the shell's native parts (tab bar, navigation bar, the area behind the page) take them too
// (Chrome.swift `chrome.skin`). The desktop's colour schemes (High contrast …) aren't on the phone.
import { call, inApp } from './native.mjs';

let last = '';
export function syncTitleBar() {
  if (!inApp || typeof document === 'undefined') return;
  const css = getComputedStyle(document.documentElement);
  const pick = (name) => {
    const v = css.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v : null;
  };
  const skin = { shell: pick('--shell'), bar: pick('--shell-2'), ink: pick('--ink'), ink3: pick('--ink-3'), accent: pick('--sk-accent') || pick('--tri'), edge: pick('--edge'),
    light: css.getPropertyValue('color-scheme').trim() === 'light' };
  const key = JSON.stringify(skin);
  if (key === last) return;
  last = key;
  call('chrome.skin', skin).catch(() => {});
}
