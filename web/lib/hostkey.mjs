// The host's key of a SoulLink created on this phone (shared/hostrules.mjs): an Ed25519 key pair per run, made when the
// run is created – the desktop's server/lib/hostkey.mjs for the phone. The private key stays in the app's store
// (runs/<id>/host-key.json, never in the manifest, the run pack or the doc); the public key is the manifest's `hostKey`,
// which the run pack hands to the other players. Every 2.8.2+ app then takes the run's `rules` only with this key's
// signature – the phone's rules count on every computer, and nobody else can change them.
// WebCrypto Ed25519 (iOS 17+, the same versions invite codes need). Without it the run has no key: the others then take
// its rules unsigned, as from a host on an older version (shared/hostrules.mjs › hostGuard).
import { getJSON, setJSON } from './store.mjs';
import { rulesPayload, unsigned, hostSlotOf, isHostKey } from '/shared/hostrules.mjs';
import { ALL_SLOTS, slotsOf, runMode } from '/shared/slots.mjs';

const keyFile = (id) => `runs/${id}/host-key.json`;
const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Can this phone sign rules (Ed25519 in this WebView)? */
export async function hostKeysSupported() {
  try {
    await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign']);
    return true;
  } catch {
    return false;
  }
}

/** A SoulLink (or Play together) this phone created – only its host signs rules. */
export const isHostDevice = (m) => !!m && !m.imported && runMode(m) !== 'nuzlocke';

/**
 * The run's private key – made now when there is none yet: then `m` gets `hostKey` and `host` (the slot that plays on
 * this phone, else the one it names, or p1). Changes `m` in place (the caller saves it). null without Ed25519.
 */
export async function hostKeyFor(m, mySlot = null) {
  if (!isHostDevice(m)) throw Object.assign(new Error('Only the host can change the rules of this run'), { code: 'notHost', status: 403 });
  let priv = null;
  const saved = await getJSON(keyFile(m.id), null);
  if (saved?.d && saved?.x) {
    try {
      priv = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', d: saved.d, x: saved.x }, { name: 'Ed25519' }, false, ['sign']);
      m.hostKey = saved.x;
    } catch {
      priv = null; // a damaged entry: a new key (the others take a changed key only from a new invite)
    }
  }
  if (!priv) {
    let pair;
    try {
      pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    } catch {
      return null; // no Ed25519 here: the run stays unsigned
    }
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    await setJSON(keyFile(m.id), { d: jwk.d, x: jwk.x });
    priv = pair.privateKey;
    m.hostKey = jwk.x;
  }
  if (!isHostKey(m.hostKey)) return null;
  if (!ALL_SLOTS.includes(m.host)) m.host = slotsOf(m).includes(mySlot) ? mySlot : hostSlotOf(m);
  return priv;
}

/**
 * The rules `rules` signed by the host of run `m` for doc timestamp `rev` (now, but later than `after` – the newest
 * timestamp the doc has seen, so the write wins). Sets `m.rules` too. Without a key: the rules unsigned.
 */
export async function signRules(m, rules, { after = 0, mySlot = null, now = Date.now() } = {}) {
  const priv = await hostKeyFor(m, mySlot);
  const rev = Math.max(now, Number.isFinite(after) ? Math.floor(after) + 1 : 0);
  const value = { ...(unsigned(rules) || {}), rev };
  if (priv) {
    const sig = await crypto.subtle.sign({ name: 'Ed25519' }, priv, new TextEncoder().encode(rulesPayload(m.id, value)));
    value.sig = b64url(new Uint8Array(sig));
  }
  m.rules = value;
  return value;
}
