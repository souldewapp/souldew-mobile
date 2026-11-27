// The bridge to the app shell (ios/: Swift, android/: Kotlin): calls that answer with a promise, a fast path for
// input, events from the shell, and the shell's binary endpoints under /_n/ (RAM, ROM bytes, files) – fetched like any
// URL, because the page itself is served by the shell (souldew://app on iOS, https://appassets.androidplatform.net on
// Android). In a desktop browser (UI work, no emulator) a small stand-in keeps the screens usable.

const ios = !!window.webkit?.messageHandlers?.sd;
const android = !!window.SDAndroid;
export const platform = ios ? 'ios' : android ? 'android' : 'web';
export const inApp = platform !== 'web';

const pending = new Map();
let nextId = 1;
const listeners = new Map();

window.sdNative = {
  // Android answers a call through here
  _reply(id, ok, json) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    let v = null;
    try {
      v = json === undefined || json === null || json === '' ? null : JSON.parse(json);
    } catch {
      v = json;
    }
    if (ok) p.res(v);
    else p.rej(new Error(typeof v === 'string' ? v : v?.error || 'native call failed'));
  },
  // the shell tells the page things (lifecycle, a picked file …)
  emit(name, data) {
    for (const fn of listeners.get(name) || []) {
      try {
        fn(data);
      } catch (e) {
        console.error(e);
      }
    }
  },
};

export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

/** A call into the shell → its answer. */
export function call(cmd, args = {}) {
  if (ios) {
    return window.webkit.messageHandlers.sd.postMessage({ cmd, args }).then((r) => {
      if (r && typeof r === 'object' && r.__error) throw new Error(r.__error);
      return r ?? null;
    });
  }
  if (android) {
    return new Promise((res, rej) => {
      const id = nextId++;
      pending.set(id, { res, rej });
      window.SDAndroid.call(id, cmd, JSON.stringify(args));
    });
  }
  return webStub(cmd, args);
}

/** Buttons and the stylus: no answer, no await – sent the moment they change. */
export function input(buttons, px, py, pressed) {
  if (ios) window.webkit.messageHandlers.sdInput.postMessage([buttons >>> 0, px | 0, py | 0, pressed ? 1 : 0]);
  else if (android) window.SDAndroid.input(buttons >>> 0, px | 0, py | 0, pressed ? 1 : 0);
}

/** Bytes from the shell (`/_n/...`): an ArrayBuffer, or null on 404. */
export async function bytes(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.arrayBuffer();
}

export const b64 = {
  from(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  },
  to(s) {
    const bin = atob(s || '');
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  },
};

// ---- browser stand-in: storage in localStorage, no emulator ------------------------------------------------------------
function webStub(cmd, args) {
  const k = (key) => `sdm:${key}`;
  switch (cmd) {
    case 'info':
      return Promise.resolve({ platform: 'web', version: 'dev', mute: true });
    case 'store.get':
      return Promise.resolve(localStorage.getItem(k(args.key)));
    case 'store.set':
      localStorage.setItem(k(args.key), args.value);
      return Promise.resolve(true);
    case 'store.del':
      localStorage.removeItem(k(args.key));
      return Promise.resolve(true);
    case 'store.list':
      return Promise.resolve(Object.keys(localStorage).filter((x) => x.startsWith(k(args.prefix || ''))).map((x) => x.slice(4)));
    case 'rom.pick':
      return Promise.resolve([]);
    default:
      return Promise.reject(new Error(`${cmd}: only in the app`));
  }
}
