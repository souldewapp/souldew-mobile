// The souldew account on the phone (optional – everything works without it): one shared store (signed in or not, the
// own profile, the counters, the verified souldew+ entitlement) fed by the shell (ios/Sources/Account.swift signs in
// with Discord, keeps the tokens in the Keychain and makes every request to the accounts service – API.md in
// souldew-accounts; ios/Sources/Plus.swift verifies the entitlement and keeps the encrypted pack cache). The page never
// holds a token – the desktop's web/lib/account.mjs works the same way through its local server.
//
// The answers are cleaned exactly like the desktop's server cleans them (lib/acct/clean.mjs is its clean.mjs, synced),
// so the page works with the desktop's shapes (`me.name`, `me.showcaseLayout`, …) and the synced desktop modules
// (lib/cosmetics, lib/handheld, lib/profiledraft.mjs) read the store as they read the desktop's.
// Signed out, nothing here polls or sends anything.
import { useState, useEffect, useRef } from '/vendor/htm-preact.mjs';
import { call, on, platform } from './native.mjs';
import { t } from './i18n.mjs';
import { cleanMe, cleanCard, cleanProfile, cleanFriend, cleanRequest, cleanPresence, cleanInvite, cleanCatalog, catalogId } from './acct/clean.mjs';
import { ACCENTS, SHOWCASE_LAYOUTS, PROFILE_VISIBILITY, PRESENCE_VISIBILITY, cleanText, NAME_MAX, STATUS_MAX, FAVORITE_MAX, int } from '/shared/social.mjs';
import { SPECIES_MAX, TRUSTED_NOTE_MAX, trustedLines, lineNumbers } from '/shared/trustedlines.mjs';
import { runDigests } from './trophies.mjs';
import { pokeapi } from './data.mjs';

/** Only the iPhone app signs in so far (Android: not yet – the section stays hidden there). */
export const accountsAvailable = platform === 'ios';

let state = {
  known: false, signedIn: false, session: { signedIn: false }, pending: false, me: null, counts: null, condition: null, error: null,
  service: 'https://accounts.souldew.app', ent: null, offline: false, linking: false, linkError: null,
};
const subs = new Set();
const knownSubs = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  state.session = { signedIn: state.signedIn, pending: state.pending, condition: state.condition };
  subs.forEach((fn) => fn(state));
  if (state.known) for (const fn of [...knownSubs]) fn(state);
};
export const accountState = () => state;
/** fn(state) whenever the store changes; returns the unsubscribe (lib/handheld/look.mjs uses it, as on the desktop). */
export function onAccount(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export const signedIn = () => !!state.signedIn;
/** Resolves once the shell has said whether a sign-in is kept – "signed out" is final only then. */
export function whenAccountKnown() {
  if (state.known) return Promise.resolve(state);
  return new Promise((resolve) => {
    const fn = (s) => {
      knownSubs.delete(fn);
      resolve(s);
    };
    knownSubs.add(fn);
    reload();
  });
}

/** An error from the service as the app's own words (the desktop's acctErr.* texts). */
export function accountError(e) {
  const code = e?.code || e;
  const rate = e?.retry ? t('acctErr.rateIn', 'Slow down a little – try again in {n} s.', { n: e.retry }) : null;
  return {
    offline: t('acctErr.offline', 'Can’t reach the souldew account service. Check your internet connection.'),
    browser: t('acctErr.browser', 'Your browser couldn’t be opened for signing in.'),
    signed_out: t('acctErr.signedOut', 'You’re signed out of your souldew account.'),
    signedIn: t('acctErr.signedIn', 'You’re already signed in – sign out first to use another account.'),
    suspended: t('acctErr.suspended', 'This souldew account is suspended.'),
    account_suspended: t('acctErr.suspended', 'This souldew account is suspended.'),
    not_found: t('acctErr.notFound', 'Nobody found – check the handle or friend code.'),
    already_friends: t('acctErr.alreadyFriends', 'You’re already friends.'),
    forbidden: t('acctErr.forbidden', 'That isn’t possible – you may have blocked this player.'),
    conflict: t('acctErr.conflict', 'That isn’t possible any more – it may have expired.'),
    invalid_field: t('acctErr.invalid', 'That doesn’t look right – check what you typed.'),
    text_rejected: t('acctErr.text', 'That text isn’t allowed – links, mentions and some words are filtered.'),
    handle_taken: t('acctErr.handleTaken', 'That handle is taken – try another one.'),
    limit_reached: t('acctErr.limit', 'A limit is reached.'),
    not_friends: t('acctErr.notFriends', 'You can only do that with friends.'),
    not_configured: t('acctErr.notConfigured', 'The account service isn’t ready yet – try again later.'),
    rate_limited: rate || t('acctErr.rate', 'Too many tries – try again a bit later.'),
    invalid_grant: t('m.accSignInAgain', 'Signing in didn’t work out – please start again.'),
    // Apple (API.md §15)
    invalid_identity_token: t('m.accAppleBad', 'Apple couldn’t confirm the sign-in – please try again.'),
    apple_unavailable: t('m.accAppleDown', 'Apple can’t be reached right now – try again in a moment.'),
    apple_in_use: t('m.accAppleInUse', 'This Apple ID already signs in to another souldew account. Accounts can’t be merged.'),
    apple_already_linked: t('m.accAppleOther', 'Another Apple ID is linked to this account – remove it first.'),
    last_sign_in_method: t('m.accLastMethod', 'Apple is the only way into this account. Link Discord first – or delete the account.'),
    discord_in_use: t('m.accDiscordInUse', 'This Discord account already has its own souldew account. Accounts can’t be merged.'),
    discord_already_linked: t('m.accDiscordLinked', 'Discord is already linked to this account.'),
    apple_purchase_in_use: t('m.plusInUse', 'This App Store subscription belongs to another souldew account. Sign in to that account to use it.'),
    unknown_product: t('m.plusUnknown', 'The App Store sold something souldew doesn’t know – contact support.'),
    invalid_signed_data: t('m.plusBadData', 'The App Store purchase couldn’t be confirmed – try “Restore purchases”.'),
  }[code] || t('acctErr.other', 'The account service had a problem – try again later.');
}

// clean.mjs points avatars at the desktop's local proxy (/api/account/avatar?src=…); the phone loads the checked source
// (safeAvatarUrl: only the service's own avatar proxy or Discord's CDN) directly
const AV = '/api/account/avatar?src=';
function direct(v) {
  if (Array.isArray(v)) return v.map(direct);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = k === 'avatar' && typeof x === 'string' && x.startsWith(AV) ? decodeURIComponent(x.slice(AV.length)) : direct(x);
  return out;
}

/** A request to the service as the signed-in player → the JSON body; throws { code, status, retry }. */
export async function accountApi(method, path, body) {
  const r = await call('account.request', { method, path, ...(body !== undefined ? { body } : {}) });
  const status = r?.status || 0;
  if (status >= 200 && status < 300) return r.body || {};
  const err = r?.body?.error || {};
  const code = status === 0 ? 'offline' : err.code || 'other';
  if (code === 'signed_out' || code === 'session_revoked') reload();
  throw Object.assign(new Error(code), { code, status, retry: err.retry_after || null, field: err.field || null, reason: err.reason || null });
}

/** The own account, cleaned like the desktop's (camelCase), with the VERIFIED entitlement in place of /v1/me's. */
function meOf(raw, ent = state.ent) {
  const me = direct(cleanMe(raw, state.service));
  if (!me) return null;
  // how this account signs in (API.md §15: an Apple-only account has `discord: null`, a Discord one `apple: null`)
  me.methods = { discord: !!(raw?.discord && typeof raw.discord === 'object'), apple: !!raw?.apple?.linked };
  if (!me.methods.discord) me.discord = { username: '', globalName: '' };
  if (ent?.verified) {
    me.entitlement = { tier: ent.tier, until: ent.until, badges: ent.badges, trial: ent.trial || null };
    me.badges = ent.badges;
  }
  return me;
}

let raw = null; // the last /v1/me answer (snake_case), so a verified entitlement can be laid over it again
/** Ask the shell again: signed in? then the own profile and the verified entitlement. */
export async function reload() {
  if (!accountsAvailable) return set({ known: true });
  let s = null;
  try {
    s = await call('account.state');
  } catch {
    return set({ known: true });
  }
  set({ known: true, signedIn: !!s?.signedIn, pending: !!s?.pending, condition: s?.condition || null, stored: s?.stored, service: s?.service || state.service });
  if (!s?.signedIn) {
    raw = null;
    return set({ me: null, counts: null, ent: null });
  }
  try {
    raw = await accountApi('GET', '/v1/me');
    set({ me: meOf(raw), offline: false });
  } catch (e) {
    set({ offline: e.code === 'offline' });
  }
  presence.kick();
  refreshEntitlement();
}

let entInflight = null;
/**
 * The verified entitlement (Plus.swift: the service's signed token checked against the pinned key) → the store's `ent`
 * (never the pack key – that goes only to the pack client, cosmeticsPackAccess).
 */
export function refreshEntitlement() {
  if (!state.signedIn) return Promise.resolve(null);
  entInflight ||= call('plus.entitlements').then((e) => {
    const { packKey: _k, ...ent } = e || {};
    const changed = JSON.stringify([state.ent?.tier, state.ent?.packKeyId, state.ent?.trial?.state]) !== JSON.stringify([ent.tier, ent.packKeyId, ent.trial?.state]);
    set({ ent, me: raw ? meOf(raw, ent) : state.me });
    if (changed) entSubs.forEach((fn) => fn(ent));
    return e;
  }).catch(() => null).finally(() => { entInflight = null; });
  return entInflight;
}
const entSubs = new Set();
/** fn(ent) when the verified tier, the pack key or the trial changed (app.mjs re-checks the souldew+ pack then). */
export function onEntitlement(fn) {
  entSubs.add(fn);
  return () => entSubs.delete(fn);
}

export async function signIn() {
  set({ error: null, pending: true });
  try {
    const r = await call('account.signIn');
    if (r?.error) set({ pending: false, error: r.error });
  } catch (e) {
    set({ pending: false, error: 'browser' });
  }
}
/** Sign in with Apple (ios/Sources/Account.swift – Apple's own sheet, nothing asked for, the service checks the token). */
export async function signInApple() {
  set({ error: null });
  try {
    const r = await call('account.signInApple');
    if (r?.error && r.error !== 'cancelled') set({ pending: false, error: r.error });
  } catch {
    set({ pending: false, error: 'other' });
  }
}

/**
 * Sign-in methods (API.md §15.2/§15.3). linkApple: Apple's sheet, then POST /v1/me/apple – a Discord account can then
 * also sign in with Apple. unlinkApple: DELETE /v1/me/apple (refused while Apple is the only way in). linkDiscord: the
 * service's single-use link token, then the normal Discord sign-in with it – it ends with a new session of the same
 * account (the shell signs the old one out). Each throws { code } like accountApi; linkDiscord's answer comes as an event.
 */
export async function linkApple() {
  const r = await call('account.signInApple', { link: true });
  if (r?.error === 'cancelled') return false;
  if (r?.error) throw Object.assign(new Error(r.error), { code: r.error });
  await reload();
  return true;
}
export async function unlinkApple() {
  raw = await accountApi('DELETE', '/v1/me/apple');
  set({ me: meOf(raw) });
  return true;
}
export async function linkDiscord() {
  const { link_token: link } = await accountApi('POST', '/v1/me/discord-link');
  set({ linking: true, linkError: null });
  const r = await call('account.signIn', { link }).catch(() => ({ error: 'browser' }));
  if (r?.error) {
    set({ linking: false });
    throw Object.assign(new Error(r.error), { code: r.error });
  }
  return true;
}
export function cancelSignIn() {
  set({ pending: false });
  call('account.cancel').catch(() => {});
}
export async function signOut() {
  await presence.offline();
  await call('account.signOut').catch(() => false);
  raw = null;
  set({ signedIn: false, me: null, counts: null, pending: false, ent: null });
  reload();
}

/**
 * Deletes the souldew account for good (API.md §2.7 – `handle` must be the current handle, the service's confirmation).
 * Friends, requests, invites, presence, sessions go at once; the phone forgets the sign-in, the entitlement and the pack
 * cache. Runs, saves and ROMs on the phone aren't part of the account and stay. Throws { code } like accountApi.
 */
export async function deleteAccount(handle) {
  await presence.offline();
  const r = await call('account.delete', { handle });
  const status = r?.status || 0;
  if (status !== 200) {
    const err = r?.body?.error || {};
    throw Object.assign(new Error(err.code || 'other'), { code: status === 0 ? 'offline' : err.code || 'other', retry: err.retry_after || null });
  }
  raw = null;
  set({ signedIn: false, me: null, counts: null, ent: null, condition: null });
  return true;
}

// the shell's events: the browser handed a sign-in back, it was cancelled, the session ended elsewhere
if (accountsAvailable) {
  on('account', (e) => {
    // (linking Discord runs the sign-in flow while signed in: its answers belong to the sign-in methods card)
    if (state.linking && e?.kind === 'sign-in-failed') return set({ linking: false, linkError: e.error || 'other' });
    if (state.linking && e?.kind === 'sign-in-cancelled') return set({ linking: false });
    if (e?.kind === 'linked') set({ linking: false, linkError: null, justLinked: Date.now() });
    if (e?.kind === 'pending') return state.linking ? undefined : set({ pending: true });
    if (e?.kind === 'sign-in-failed') return set({ pending: false, error: e.error || 'other' });
    if (e?.kind === 'sign-in-cancelled') return set({ pending: false });
    if (e?.kind === 'signed-in') set({ pending: false, error: null, justSignedIn: Date.now() });
    reload().then(() => entSubs.forEach((fn) => fn(state.ent)));
  });
}

/** The account store as a Preact hook (loaded the first time it is used). */
export function useAccount() {
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    if (!state.known) reload();
    else setS(state);
    return () => subs.delete(setS);
  }, []);
  return s;
}

/** souldew+ = tier plus or patron (API.md §8.0); supporter is a badge only. */
export const isPlus = (tier) => tier === 'plus' || tier === 'patron';
/** Tier → its badge text (API.md §8.0: supporter, plus, patron – the desktop calls patron "Legend"). */
export function tierLabel(tier) {
  return { supporter: t('acct.supporter', 'Supporter'), plus: 'souldew+', patron: t('acct.patronTier', 'souldew+ · Legend') }[tier] || null;
}

// ---- the own profile ------------------------------------------------------------------------------------------------
/** The page's profile edits (camelCase, lib/profiledraft.mjs savePatch) → the PATCH body of §2.2 (the desktop's mePatch). */
export function mePatch(b) {
  const out = {};
  const text = (v, max) => (v == null || v === '' ? null : cleanText(v, max));
  if ('name' in b) out.display_name = b.name === null ? null : text(b.name, NAME_MAX);
  for (const k of ['banner', 'frame', 'nameplate', 'title', 'accent']) if (k in b) out[k] = b[k] === null ? null : catalogId(b[k]);
  if ('accent' in b && !out.accent) delete out.accent; // never null: the palette always has a colour
  if ('status' in b) out.status = text(b.status, STATUS_MAX);
  if ('showcase' in b && b.showcase && typeof b.showcase === 'object') {
    const s = b.showcase;
    const tr = s.trusted && typeof s.trusted === 'object' ? s.trusted : null;
    const species = int(tr?.species, 1, SPECIES_MAX);
    let trusted = null;
    if (species) {
      const line = int(tr.line, 1, SPECIES_MAX) || species;
      trusted = { species, line, note: tr.note == null || tr.note === '' ? null : cleanText(tr.note, TRUSTED_NOTE_MAX) };
      // the line's numbers from this phone's runs – only while the runs are shared ("Show my runs on my profile")
      const n = state.me?.privacy?.showRuns && (b.privacy?.showRuns ?? true) ? trustedNumbers(line) : null;
      if (n) Object.assign(trusted, n);
    } else if (tr === null && typeof s.trustedText === 'string' && s.trustedText) trusted = s.trustedText;
    out.showcase = { trophies: [...new Set((s.trophies || []).map(catalogId).filter(Boolean))].slice(0, 3), trusted, favorite_game: text(s.favoriteGame, FAVORITE_MAX) };
  }
  if ('showcaseLayout' in b && SHOWCASE_LAYOUTS.includes(b.showcaseLayout)) out.showcase_layout = b.showcaseLayout;
  if (b.privacy && typeof b.privacy === 'object') {
    const p = b.privacy;
    const priv = {};
    if (PROFILE_VISIBILITY.includes(p.profile)) priv.profile = p.profile;
    if (PRESENCE_VISIBILITY.includes(p.presence)) priv.presence = p.presence;
    if (typeof p.showLocation === 'boolean') priv.show_location = p.showLocation;
    if (typeof p.showRuns === 'boolean') priv.show_runs = p.showRuns;
    if (['everyone', 'nobody'].includes(p.friendRequests)) priv.friend_requests = p.friendRequests;
    if (Object.keys(priv).length) out.privacy = priv;
  }
  return out;
}
export async function updateMe(patch) {
  raw = await accountApi('PATCH', '/v1/me', mePatch(patch));
  set({ me: meOf(raw) });
  presence.kick();
  return state.me;
}
export async function newFriendCode() {
  await accountApi('POST', '/v1/me/friend-code');
  raw = await accountApi('GET', '/v1/me');
  set({ me: meOf(raw) });
  return state.me;
}

/** Your "most trusted" candidates from this phone's runs (the desktop's editorChoices().lines) and one line's numbers. */
export const trustedChoices = () => trustedLines(runDigests(), pokeapi()?.evolvesFrom || []).slice(0, 60);
export function trustedNumbers(line) {
  const n = lineNumbers(line, runDigests(), pokeapi()?.evolvesFrom || []);
  return n && Number.isInteger(n.teams) ? n : null;
}

// ---- other players ----------------------------------------------------------------------------------------------------
/** Block a player (§4.6): the friendship, requests and invites between you go; neither sees the other any more. */
export const blockUser = (userId) => accountApi('POST', '/v1/blocks', { user_id: userId });
export const unblockUser = (userId) => accountApi('DELETE', `/v1/blocks/${encodeURIComponent(userId)}`);
/** Your block list (§4.6) → [{ user, createdAt }]. */
export async function listBlocks() {
  const r = await accountApi('GET', '/v1/blocks?limit=100');
  return direct((r.items || []).map((x) => ({ user: cleanCard(x.user, state.service), createdAt: Date.parse(x.created_at) || null })).filter((x) => x.user));
}
/** Report a player (§7): target profile | status | name | other, reason spam | harassment | hate | impersonation |
 * inappropriate | other, an optional note (≤ 300). → { ok, duplicate? } */
export const reportUser = (userId, { target = 'profile', reason, note = '' }) => accountApi('POST', '/v1/reports', { user_id: userId, target, reason, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}) });

export const profileOf = async (id) => direct(cleanProfile(await accountApi('GET', `/v1/users/${encodeURIComponent(id)}`), state.service));

let catalog = null;
let catalogLoading = null;
/** Cosmetics and the accent palette (no account needed; loaded on first use, kept for the session). */
export function useCatalog() {
  const [c, setC] = useState(catalog);
  useEffect(() => {
    if (catalog) return;
    catalogLoading ||= accountApi('GET', '/v1/catalog').then((r) => (catalog = cleanCatalog(r))).catch(() => (catalogLoading = null));
    catalogLoading.then((r) => r && setC(r));
  }, []);
  return c;
}
/** An accent key → its colour (only from the catalog's palette, else the app's own list). */
export const accentHex = (cat, key) => (cat?.accents?.length ? cat.accents : ACCENTS).find((a) => a.key === key)?.hex || null;

/** Friends with their presence, requests both ways, invites both ways – polled while a screen shows them. */
export function useSocial(enabled = true, every = 30000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const alive = useRef(true);
  const load = async () => {
    if (!state.signedIn) return null;
    const get = (p) => accountApi('GET', p).catch((e) => (e.code === 'offline' ? null : Promise.reject(e)));
    try {
      const [f, pr, inc, out, inv, outInv] = await Promise.all([get('/v1/friends'), get('/v1/presence/friends'), get('/v1/friends/requests?box=incoming'),
        get('/v1/friends/requests?box=outgoing'), get('/v1/invites?box=incoming'), get('/v1/invites?box=outgoing')]);
      if (!alive.current) return null;
      const pres = new Map((pr?.items || []).map(cleanPresence).filter(Boolean).map((p) => [p.userId, p]));
      const d = direct({
        friends: f ? (f.items || []).map((x) => cleanFriend(x, state.service)).filter(Boolean).map((x) => ({ ...x, presence: pres.get(x.user.id) || null })) : data?.friends || [],
        incoming: inc ? (inc.items || []).map((x) => cleanRequest(x, state.service)).filter(Boolean) : data?.incoming || [],
        outgoing: out ? (out.items || []).map((x) => cleanRequest(x, state.service)).filter(Boolean) : data?.outgoing || [],
        invites: inv ? (inv.items || []).map((x) => cleanInvite(x, state.service)).filter((x) => x && x.status === 'pending') : data?.invites || [],
        sent: outInv ? (outInv.items || []).map((x) => cleanInvite(x, state.service)).filter(Boolean) : data?.sent || [],
      });
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      if (alive.current) setError(e);
      return null;
    }
  };
  useEffect(() => {
    alive.current = true;
    if (!enabled) return () => { alive.current = false; };
    load();
    const id = setInterval(load, every);
    return () => {
      alive.current = false;
      clearInterval(id);
    };
  }, [enabled]);
  return { data, error, reload: load };
}

// ---- souldew+ packs (lib/cosmetics uses this) -------------------------------------------------------------------------
const isoOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
/** A pack download answer (§10.2) → the pack client's access – file URLs only on the service itself (as clean.mjs). */
function accessOf(d, key, until) {
  const origin = new URL(state.service).origin;
  const files = (Array.isArray(d?.files) ? d.files : []).slice(0, 2000).map((f) => {
    let u = null;
    try {
      u = new URL(f.url);
    } catch {
      return null;
    }
    const path = typeof f.path === 'string' && f.path.length <= 200 && /^[A-Za-z0-9_./-]+$/.test(f.path) && !f.path.includes('..') ? f.path : null;
    return u.origin === origin && !u.username && path ? { path, url: u.href } : null;
  }).filter(Boolean);
  return {
    packId: catalogId(d?.pack_id), version: typeof d?.version === 'string' ? d.version.slice(0, 32) : null, manifest: d?.manifest, signature: d?.signature,
    keyId: typeof d?.pack_key_id === 'string' ? d.pack_key_id : null, watermark: typeof d?.watermark_id === 'string' ? d.watermark_id : null, key, files, until,
  };
}

/**
 * The cosmetics module's pack access provider (lib/cosmetics: setPackAccessProvider, API.md §8.2 / §10) – the desktop's
 * cosmeticsPackAccess with the service called through the shell:
 *   'pack'    a souldew+ account: the download answer for its pack + the account's pack key (verified by Plus.swift);
 *             offline the kept key ({ key, keyId, until, offline: true }); null signed out / without souldew+.
 *   'preview' the 15-minute live theme preview isn't offered on the phone (nothing to buy here) → code 'none'.
 * Waits until the account is known (a kept sign-in still being read must not wipe a member's pack).
 */
export async function cosmeticsPackAccess({ purpose = 'pack' } = {}) {
  await whenAccountKnown();
  if (!state.signedIn) return null;
  if (purpose === 'preview') throw Object.assign(new Error('No live preview on the phone'), { code: 'none' });
  const ent = await call('plus.entitlements');
  if (!ent?.verified || !isPlus(ent.tier) || !ent.packKey) return null;
  const until = isoOf(ent.until);
  if (ent.offline) return { key: ent.packKey, keyId: ent.packKeyId, until, offline: true };
  const packs = await accountApi('GET', '/v1/packs');
  // the members' pack: the one souldew+ pack (kind "mixed" first), never the preview pack
  const items = (packs.items || []).filter((p) => p.entitled && !p.previewable && catalogId(p.id));
  const pack = items.find((p) => p.kind === 'mixed') || items[0];
  if (!pack) return null;
  const dl = await accountApi('POST', `/v1/packs/${encodeURIComponent(pack.id)}/download`);
  const access = accessOf(dl, ent.packKey, until);
  if (access.keyId !== ent.packKeyId) throw Object.assign(new Error('pack key changed meanwhile'), { code: 'key' });
  return access;
}

// ---- presence (API.md §5): what friends see – only while signed in and the app is in front ---------------------------
// What is sent: online, or the run that's open (its game and mode) – the place only when the profile allows it
// (privacy.show_location). "Appear offline" / "Hide me": nothing is sent at all (the counters come from /v1/pending).
let activity = () => ({ state: 'online' });
/** The app says what's going on (app.mjs: the open run). fn() → the §5.1 body. */
export function setActivity(fn) {
  activity = fn;
  presence.kick();
}

const presence = {
  timer: null,
  every: 60,
  visible: true,
  sent: false,
  async beat() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!state.signedIn || !this.visible) return;
    const vis = state.me?.privacy?.presence;
    try {
      if (vis === 'offline' || vis === 'nobody') {
        if (this.sent) await this.offline();
        const p = await accountApi('GET', '/v1/pending');
        set({ counts: p.pending || p });
      } else {
        let body = activity() || { state: 'online' };
        if (!state.me?.privacy?.showLocation && body.location) body = { ...body, location: undefined };
        const r = await accountApi('PUT', '/v1/presence', JSON.parse(JSON.stringify(body)));
        this.sent = true;
        if (Number.isFinite(r.every)) this.every = Math.max(20, r.every);
        if (r.pending) set({ counts: r.pending });
      }
    } catch {
      // (offline: try again with the next beat)
    }
    if (state.signedIn && this.visible) this.timer = setTimeout(() => this.beat(), this.every * 1000);
  },
  kick() {
    if (!state.signedIn) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.beat(), 300);
  },
  async offline() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.sent) return;
    this.sent = false;
    await accountApi('DELETE', '/v1/presence').catch(() => {});
  },
};
if (accountsAvailable) {
  on('lifecycle', ({ state: st }) => {
    presence.visible = st !== 'background';
    if (presence.visible) {
      presence.kick();
      refreshEntitlement();
    } else presence.offline();
  });
}
