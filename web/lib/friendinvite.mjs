// Invite friends into a SoulLink from the phone (souldew account) – the desktop's web/lib/friendinvite.mjs, with the
// phone's run pack and store. The run keeps working exactly as before – peer to peer, with the run pack handed over by
// the invite-code handshake (lib/invitecode.mjs). The accounts service only delivers the invite: run name, game, mode
// and a code. For each friend the phone starts its own code session with a long friend code ("F" + 22 random
// characters) and sends that code to that one friend through the service. The friend's app joins with it; this phone
// shows "Kim wants to join" and the player lets them in with one tap – the 4 digits come from the session itself (a
// friend code is in nobody else's hands). Closing the app ends the codes; the service expires the invites after 15 min.
import { useState, useEffect } from '/vendor/htm-preact.mjs';
import { CodeHost, newFriendCode, suggestSlot, CODE_TTL, inviteCodeSupported } from './invitecode.mjs';
import { runPack, takenSlots, meIn } from './soullink.mjs';
import { accountApi } from './account.mjs';
import { slotsOf, runMode, wireMode } from '/shared/slots.mjs';
import { gameById } from './data.mjs';

const TTL_MINUTES = Math.round(CODE_TTL / 60000);
const hosts = new Map(); // invite id → { id, runId, runName, friend, host, state, code }
const handedOut = new Map(); // run id → Set of slots suggested to friends in this app session
const subs = new Set();
const notify = () => subs.forEach((fn) => fn([...hosts.values()]));
const OVER = ['done', 'expired', 'locked', 'conflict', 'error', 'cancelled'];

/** The game an invite names (§6.2 run): the catalog title, or what the run calls it. */
export function runRefOf(m) {
  const sys = m?.game?.system;
  const title = gameById(m?.game?.id)?.title || m?.game?.title || '';
  return { name: String(m?.name || '').slice(0, 40), game: String(title).replace(/^Pokémon\s+/i, '').slice(0, 60), mode: wireMode(m), ...(sys ? { system: sys === 'gbc' ? 'gb' : sys } : {}) };
}

/** Seats of a run nobody has yet (as far as this phone knows) minus this app's invites for it that still hold one. */
export function seatsLeft(m, doc) {
  if (!m || runMode(m) === 'nuzlocke') return 0;
  const slots = slotsOf(m);
  const gone = new Set([...takenSlots(m, doc), ...(handedOut.get(m.id) || [])]);
  let open = 0;
  for (const h of hosts.values()) {
    if (h.runId !== m.id || OVER.includes(h.state?.phase)) continue;
    const s = h.state?.seat?.slot;
    if (s && slots.includes(s)) gone.add(s);
    else open++;
  }
  return Math.max(0, slots.length - gone.size - open);
}

function startHost(m, doc, friend) {
  const code = newFriendCode();
  const pack = runPack(m);
  const entry = { id: null, runId: m.id, runName: m.name, friend, state: null, code };
  const used = handedOut.get(m.id) || new Set();
  entry.host = new CodeHost({
    pack, code,
    seat: (name) => {
      const taken = [...new Set([...takenSlots(m, doc), ...used])];
      return { slot: suggestSlot(pack.players, taken, name || friend.name, [meIn(m)]), taken };
    },
    onState: (st) => {
      entry.state = st;
      if (st.phase === 'sending' && st.seat?.slot) {
        used.add(st.seat.slot);
        handedOut.set(m.id, used);
      }
      // the code is spent or dead: the invite goes too (the friend has the pack, or it can't work any more)
      if (OVER.includes(st.phase) && entry.id && !entry.closed) {
        entry.closed = true;
        if (st.phase !== 'done') accountApi('DELETE', `/v1/invites/${encodeURIComponent(entry.id)}`).catch(() => {});
      }
      notify();
    },
  });
  return entry;
}

/** Invite a friend (a user card: { id, name }) into a SoulLink on this phone. → the entry; throws { code } like accountApi. */
export async function inviteFriend(m, doc, friend) {
  if (!(await inviteCodeSupported())) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
  const entry = startHost(m, doc, friend);
  await entry.host.start();
  if (entry.state?.phase === 'error') throw Object.assign(new Error(entry.state.error || 'relay'), { code: 'offline' });
  try {
    const r = await accountApi('POST', '/v1/invites', { to: [friend.id], run: runRefOf(m), invite_code: entry.code, ttl_minutes: TTL_MINUTES });
    entry.id = r.invite?.id;
    entry.expiresAt = Date.parse(r.invite?.expires_at) || Date.now() + CODE_TTL;
    hosts.set(entry.id, entry);
  } catch (e) {
    entry.host.cancel();
    throw e;
  }
  notify();
  return entry;
}

/** Let the friend in (the 4 digits come from the session itself). */
export function allowFriend(id) {
  const e = hosts.get(id);
  const req = e?.host.state.request;
  return req ? e.host.allow({ confirm: req.confirm }) : false;
}
export const declineFriend = (id) => hosts.get(id)?.host.decline();

/** Take an invite back: the code session stops, the service tells the friend. */
export async function cancelInvite(id) {
  const e = hosts.get(id);
  if (e) {
    e.closed = true;
    e.host.cancel();
    hosts.delete(id);
    notify();
  }
  await accountApi('DELETE', `/v1/invites/${encodeURIComponent(id)}`).catch(() => {});
}
/** Forget the ended ones (after their result was shown). */
export function clearEnded() {
  for (const [id, e] of hosts) if (OVER.includes(e.state?.phase)) hosts.delete(id);
  notify();
}

export const hostedInvites = () => [...hosts.values()];
/** The invites this phone hosts right now, live. */
export function useHostedInvites() {
  const [list, setList] = useState(hostedInvites());
  useEffect(() => {
    subs.add(setList);
    setList(hostedInvites());
    return () => subs.delete(setList);
  }, []);
  return list;
}

// the page goes away (the app is closed): the codes die with it, the invites go too (best effort – they expire anyway)
addEventListener('pagehide', () => {
  for (const e of hosts.values()) {
    e.host.leave?.();
    if (e.id && !e.closed) accountApi('DELETE', `/v1/invites/${encodeURIComponent(e.id)}`).catch(() => {});
  }
});
