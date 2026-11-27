// The phone among souldew 3.0 partners (docs/MULTIPLAYER.md › 9 "Playing together", the desktop's web/lib/together.mjs
// and linksession.mjs), the part a phone can genuinely do – one hub per run link:
//  - my status (shared/together.mjs `st`): the battle I'm in and the place sign, as a heartbeat – a 3.0 computer then
//    knows this app is current (it doesn't call it "an older souldew" or write that into the log) and shows
//    "In a battle – wild Zigzagoon" with the HP on my card. Its `caps` are empty: no gifts, no "come to me", no watching.
//  - the partners' statuses: who is in a battle right now (their card on the phone says it).
//  - link sessions: on iOS the phone runs the linked consoles itself (lib/link.mjs – the desktop's link session and link
//    host); where it can't (Android for now), a trade or battle invite is answered right away with the desktop's own
//    reason code 'linkMissing' ("This version of souldew can't link games yet") instead of letting the inviter wait
//    for "didn't answer" – and the phone says it once in a toast.
//    "I'm linked with …" announcements of the others show on their cards ("In a link with Tim").
//  - rock-paper-scissors (lib/worldrps.mjs, the desktop's commit–reveal hub, unchanged) – a phone plays it for real.
import { useEffect, useState } from '/vendor/htm-preact.mjs';
import { TG, packStatus, unpackStatus, statusKey } from '/shared/together.mjs';
import { attachRps } from './worldrps.mjs';
import { linkAvailable } from './link.mjs';

const LINKED_TTL_MS = 12000; // (the desktop resends "linked" every 3 s while a session lasts)
const hubs = new WeakMap(); // SyncLink → PartnerHub

export function attachPartners(link, { doc = null, manifest = null, onInvite = null } = {}) {
  if (!link) return null;
  let h = hubs.get(link);
  if (!h) {
    h = new PartnerHub(link, { doc, manifest });
    hubs.set(link, h);
  }
  if (onInvite) h.onInvite = onInvite;
  return h;
}
export const partnersFor = (link) => (link ? hubs.get(link) || null : null);

/** A Preact hook: the hub of this link (null without one), re-rendered on every change. */
export function usePartners(link) {
  const h = partnersFor(link);
  const [, set] = useState(0);
  useEffect(() => (h ? h.on(() => set((n) => n + 1)) : undefined), [h]);
  return h;
}

class PartnerHub {
  constructor(link, { doc, manifest }) {
    this.link = link;
    this.me = link.slot;
    this.doc = doc;
    this.manifest = manifest;
    this.listeners = new Set();
    this.statuses = new Map(); // slot → { battle, here, caps, at }
    this.linked = new Map(); // slot → { seats, kind, at }
    this.local = { battle: null, here: null };
    this.sent = { key: '', b: false, at: 0, relayAt: 0, pending: false };
    this.onInvite = null;
    this.rps = attachRps(link, { doc, manifest });
    this.offWorld = link.onWorld?.((m) => this._world(m)) || null;
    this.offLink = link.onLink?.((m, via) => this._link(m, via)) || null;
    this.timer = setInterval(() => this.tick(), 1000);
  }
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  _emit() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (e) {
        console.warn('partners listener', e);
      }
    }
  }

  /** What my game shows right now (the play view's live loop): the battle (or null) and the place sign. */
  setLocal({ battle = null, here = null } = {}) {
    this.local = { battle, here };
    this._sendStatus(false);
  }
  _sendStatus(beat) {
    const st = packStatus({ ...this.local, caps: [] });
    const key = statusKey(st);
    const now = Date.now();
    const prev = this.sent;
    if (!beat && key === prev.key) return;
    if (!beat && st.b && prev.b && now - prev.at < TG.battleMinMs) return void (prev.pending = true);
    const relay = !!st.b !== !!prev.b || now - prev.relayAt >= TG.statusRelayMs;
    const reached = this.link.sendWorld?.(st) || new Set();
    if (relay && (this.link.others || []).some((s) => !reached.has(s))) this.link.sendMessage?.({ world: { ...st, from: this.me } });
    this.sent = { key, b: !!st.b, at: now, relayAt: relay ? now : prev.relayAt, pending: false };
  }

  _world(m) {
    if (!m || m.t !== 'tg' || m.op !== 'st' || typeof m.from !== 'string' || m.from === this.me) return;
    const st = unpackStatus(m);
    if (!st) return;
    this.statuses.set(m.from, { ...st, at: Date.now() });
    this._emit();
  }

  _link(m) {
    if (!m || typeof m.from !== 'string' || m.from === this.me) return;
    if (m.t === 'linked') {
      const seats = Array.isArray(m.seats) ? [...new Set(m.seats.filter((s) => /^p[1-4]$/.test(s)))] : [];
      if (m.on !== true || seats.length < 2 || !seats.includes(m.from) || seats.includes(this.me)) this.linked.delete(m.from);
      else this.linked.set(m.from, { seats, kind: m.kind === 'battle' ? 'battle' : 'trade', at: Date.now() });
      this._emit();
      return;
    }
    if (m.t === 'invite' && !linkAvailable() && Array.isArray(m.seats) && m.seats.includes(this.me) && typeof m.sid === 'string') {
      // (the computers run every linked console in lockstep – the phone can't take part yet: said at once)
      this.link.sendLink({ t: 'refuse', reason: 'linkMissing', sid: m.sid }, [m.from], { relayToo: true });
      this.onInvite?.({ from: m.from, kind: m.kind === 'battle' ? 'battle' : 'trade' });
    }
  }

  /** A partner's battle right now → { kind, enemy, active } or null (their status, else the run doc's `where:<slot>`). */
  battleOf(slot) {
    const st = this.statuses.get(slot);
    if (st && Date.now() - st.at < TG.staleMs) return st.battle || null;
    const w = this.doc?.get?.(`where:${slot}`, null);
    return w?.fight?.species && Date.now() - (w.at || 0) < 90000 ? { kind: w.fight.kind || 'wild', enemy: { species: w.fight.species, level: w.fight.level ?? null } } : null;
  }
  /** "In a link with …": the seats a partner is linked with right now (without me), or null. */
  linkedOf(slot) {
    const l = this.linked.get(slot);
    return l && Date.now() - l.at < LINKED_TTL_MS ? l : null;
  }

  tick() {
    if (this.link.stopped) return this.stop();
    const now = Date.now();
    if (now - this.sent.at >= TG.statusEveryMs || this.sent.pending) this._sendStatus(true);
    let changed = false;
    for (const [slot, s] of this.statuses) if (now - s.at >= TG.staleMs) (this.statuses.delete(slot), (changed = true));
    for (const [slot, l] of this.linked) if (now - l.at >= LINKED_TTL_MS) (this.linked.delete(slot), (changed = true));
    if (changed) this._emit();
  }
  stop() {
    clearInterval(this.timer);
    this.offWorld?.();
    this.offLink?.();
    this.rps?.stop?.();
  }
}
