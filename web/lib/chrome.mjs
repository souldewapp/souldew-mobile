// The native chrome (iOS: a UITabBarController with Liquid Glass, ios/Sources/Chrome.swift): each screen says what
// the bars show – tab, title, back button, bar buttons, the "continue" card above the tabs – and the shell draws it.
// Taps come back as events. Elsewhere (Android, a desktop browser) the page keeps drawing its own bars:
// `nativeChrome` tells the views which.
import { useEffect, useRef } from '/vendor/htm-preact.mjs';
import { on, call, platform } from './native.mjs';
import { currentLang } from './i18n.mjs';

export const nativeChrome = platform === 'ios';

let spec = { hidden: true };
let runs = new Map(); // action id → callback of the screen that set them
let modal = 0;
let sent = '';
let tabHandler = null;

function push() {
  if (!nativeChrome) return;
  const { actions = [], accessory = null, ...rest } = spec;
  const out = { ...rest, modal: modal > 0, lang: currentLang(), actions: actions.map(({ run, ...a }) => a), accessory: accessory ? { ...accessory, run: undefined } : null };
  const s = JSON.stringify(out);
  if (s === sent) return;
  sent = s;
  call('chrome.set', out).catch(() => {});
}

if (nativeChrome) {
  on('chrome', (e) => {
    if (e?.type === 'action') {
      const fn = runs.get(e.id);
      fn?.();
    } else if (e?.type === 'tab') tabHandler?.(e.name);
  });
}

/** The app routes tab taps (set once by app.mjs). */
export function onTab(fn) {
  tabHandler = fn;
}

/**
 * What this screen shows in the bars: { tab, title, subtitle?, large?, back?, hidden?, actions: [{ id, sf, label,
 * prominent?, text?, run }], accessory?: { id, title, subtitle, label, run } }. Re-sent whenever it changes.
 */
export function useChrome(s) {
  const ref = useRef(s);
  ref.current = s;
  useEffect(() => {
    if (!nativeChrome) return;
    spec = ref.current;
    runs = new Map([...(spec.actions || []), ...(spec.accessory ? [spec.accessory] : [])].map((a) => [a.id, () => ref.current && [...(ref.current.actions || []), ref.current.accessory].find((x) => x?.id === a.id)?.run?.()]));
    push();
  });
}

/** Sheets and dialogs: while one is open the bars step aside (the page's scrim covers the whole screen). */
export function useModal() {
  useEffect(() => {
    if (!nativeChrome) return undefined;
    modal++;
    push();
    return () => {
      modal--;
      push();
    };
  }, []);
}
