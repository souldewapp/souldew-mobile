// The souldew account on the phone (desktop 3.0's Settings › Account, Friends and profile, for the thumb): the section in
// "More" (sign in with Discord, or your profile row) and the account screen – your profile (views/profile.mjs, the editor
// views/profileedit.mjs), souldew+ (what the account has, nothing about getting it – lib/plusgate.mjs), invites, friend
// requests, friends with what they play and an invite into a SoulLink, privacy with the block list, signed-in devices,
// sign out and delete the account. Report and block wherever another player shows up (a friend, a request, an invite,
// a profile). Optional: without an account everything works as before. Texts are the desktop's where it has them.
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, useStore, Sheet, Dialog, toast, ago, loadDoc } from '../lib/ui.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import {
  useAccount, signIn, signInApple, cancelSignIn, signOut, deleteAccount, accountApi, accountError, accountsAvailable, reload, useCatalog, accentHex, useSocial,
  updateMe, blockUser, unblockUser, listBlocks, reportUser, isPlus, linkApple, unlinkApple, linkDiscord,
} from '../lib/account.mjs';
import { packState, onChange as onCosmetics } from '../lib/cosmetics/index.mjs';
import { Nameplate } from '../lib/cosmetics/components.mjs';
import { inviteFriend, seatsLeft, useHostedInvites, allowFriend, declineFriend, cancelInvite, clearEnded } from '../lib/friendinvite.mjs';
import { isSoulLink } from '../lib/soullink.mjs';
import { gameName } from '../lib/ui.mjs';
import { romById } from '../lib/store.mjs';
import { JoinFlow } from './soullink.mjs';
import { iapAvailable } from '../lib/iap.mjs';
import { Avatar, Badges, Masthead, StatsStrip, Showcase, presenceText, copyText, FriendProfileView } from './profile.mjs';

const monthYear = (ms) => (ms ? new Date(ms).toLocaleDateString(document.documentElement.lang || undefined, { month: 'long', year: 'numeric' }) : '');
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** The Discord mark (a plain glyph, souldew's own drawing – no logo file). */
/** Apple's mark for the Sign in with Apple button (Apple's button guidelines allow exactly this use). */
const AppleMark = ({ size = 18 }) => html`<svg width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-1-2.5-3.9zM14 5.4c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.4-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.5 2.8-1.3z"/></svg>`;

const DiscordMark = ({ size = 18 }) => html`<svg width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M19.6 5.6A16 16 0 0 0 15.7 4.4l-.5 1a14.6 14.6 0 0 0-6.4 0l-.5-1a16 16 0 0 0-3.9 1.2C1.9 9.4 1.2 13 1.5 16.6a16 16 0 0 0 4.8 2.4l1-1.6a10 10 0 0 1-1.6-.8l.4-.3a11.3 11.3 0 0 0 9.8 0l.4.3-1.6.8 1 1.6a16 16 0 0 0 4.8-2.4c.4-4.2-.6-7.8-2.9-11zM8.9 14.4c-.9 0-1.7-.9-1.7-1.9s.8-1.9 1.7-1.9 1.7.9 1.7 1.9-.8 1.9-1.7 1.9zm6.2 0c-.9 0-1.7-.9-1.7-1.9s.8-1.9 1.7-1.9 1.7.9 1.7 1.9-.8 1.9-1.7 1.9z"/></svg>`;

/** "More" › souldew account: sign in, or your row (with your nameplate behind it) that opens the account screen. */
export function AccountSection() {
  const acc = useAccount();
  const { navigate } = useApp();
  if (!accountsAvailable || !acc.known) return null;
  const me = acc.me;
  const waiting = (acc.counts?.friend_requests || 0) + (acc.counts?.invites || 0);
  return html`<div class="set-label">${t('acct.title', 'souldew account')}</div>
    ${acc.signedIn
      ? html`<${Nameplate} id=${me?.nameplate || null} class="acc-plate">
          <button class="set-row acc-row" data-account="card" onClick=${() => navigate({ name: 'account' })}>
            ${me ? html`<${Avatar} user=${me} size=${40} />` : html`<span class="spin"></span>`}
            <span class="grow" style="min-width: 0"><b class="ellipsis">${me?.name || t('acct.title', 'souldew account')}</b>
              <small class="ellipsis">${me ? `@${me.handle}` : acc.offline ? t('acctErr.offline', 'Can’t reach the souldew account service. Check your internet connection.') : ''}</small></span>
            ${me && html`<${Badges} badges=${me.badges} />`}
            ${waiting > 0 && html`<span class="acc-count">${waiting}</span>`}
            <${Icon} name="next" size=${18} color="var(--ink-3)" /></button><//>`
      : html`<div class="set-row col acc-signin" style="align-items: stretch; gap: 10px">
          <span><b>${t('fr.signInTitle', 'Play with friends')}</b><small>${t('m.accIntro', 'Optional – everything in souldew works without it. Signed in: friends, who’s online and what they play, invites into a SoulLink without reading out a code.')}</small></span>
          ${acc.condition === 'expired' && html`<small class="c-warn">${t('acct.expired', 'You were signed out – the session ended on another device or was signed out everywhere. Sign in again to continue.')}</small>`}
          ${acc.error && html`<small class="c-warn" data-account="error">${accountError(acc.error)}</small>`}
          ${acc.pending
            ? html`<div class="row" style="gap: 8px"><span class="spin"></span><span class="grow" style="font-size: 13px">${t('acct.pending', 'Finish signing in in your browser …')}</span>
                <button class="btn-secondary" style="width: auto; padding: 0 16px" data-account="cancel" onClick=${cancelSignIn}>${t('m.cancel', 'Cancel')}</button></div>`
            : html`<button class="btn-primary acc-apple" data-account="signin-apple" onClick=${signInApple}><${AppleMark} />${t('m.accSignInApple', 'Sign in with Apple')}</button>
              <button class="btn-primary acc-discord" data-account="signin" onClick=${signIn}><${DiscordMark} />${t('acct.signIn', 'Sign in with Discord')}</button>`}
          <small>${t('m.accSignInNote2', 'Apple: souldew gets no name and no email. Discord: only your Discord name and picture. Either way the sign-in stays in this iPhone’s keychain.')}</small>
        </div>`}`;
}

/** The pack's state, re-rendered when it changes. */
function usePack() {
  const [s, setS] = useState(packState());
  useEffect(() => onCosmetics(() => setS(packState())), []);
  return s;
}

/**
 * souldew+ – what this account has, in neutral words (lib/plusgate.mjs: nothing about how to get it). Nothing at all for
 * an account without a membership.
 */
function PlusStatus({ me, ent }) {
  const pack = usePack();
  const { navigate } = useApp();
  const tier = ent?.verified ? ent.tier : me?.entitlement?.tier;
  if (!tier || tier === 'none') {
    if (!iapAvailable) return null;
    return html`<section class="pf-section" data-account="plus"><div class="pf-head"><h2>souldew+</h2><span class="pf-rule"></span></div>
      <button class="acc-plus acc-plus-get" data-account="get-plus" onClick=${() => navigate({ name: 'plus', from: 'account' })}>
        <span class="acc-plus-ico"><${Icon} name="star" size=${20} stroke=${2} /></span>
        <span class="col grow" style="gap: 3px; min-width: 0; text-align: left"><b>${t('m.accGetPlus', 'Themes, banners and your handheld in 3D')}</b>
          <small>${t('m.accGetPlusHint', 'souldew+ – looks for your profile and the app, on every device you sign in on.')}</small></span>
        <${Icon} name="next" size=${18} color="var(--ink-3)" /></button></section>`;
  }
  const plus = isPlus(tier);
  const until = ent?.until || me?.entitlement?.until;
  return html`<section class="pf-section" data-account="plus"><div class="pf-head"><h2>${plus ? 'souldew+' : t('acct.supporter', 'Supporter')}</h2><span class="pf-rule"></span>
      ${until && html`<span class="pf-tag">${t('acct.until', 'until {date}', { date: day(until) })}</span>`}</div>
    <div class="acc-plus">
      <span class="acc-plus-ico"><${Icon} name=${plus ? 'star' : 'heart'} size=${20} stroke=${2} /></span>
      <div class="col grow" style="gap: 3px; min-width: 0">
        <b>${plus ? (tier === 'patron' ? t('acct.patronTier', 'souldew+ · Legend') : t('acct.plusBadge', 'souldew+ member')) : t('acct.supporterBadge', 'Supports souldew')}</b>
        <small>${plus ? t('m.accPlusLooks', 'Your themes, banners, frames, nameplates and your handheld in 3D are on this phone too.') : t('m.accSupLooks', 'Your badge shows on your profile, and your handheld plays in 3D when a game starts.')}</small>
        ${ent?.offline && html`<small class="c-warn">${t('m.accPlusOffline', 'Offline – your looks stay for up to 7 days without a connection.')}</small>`}
        ${plus && pack.loading && html`<small class="dim">${t('m.accPlusLoading', 'Loading your looks …')}</small>`}
        ${plus && pack.error && pack.error !== 'offline' && html`<small class="c-warn">${t('m.accPlusError', 'Your looks couldn’t be loaded right now – souldew tries again later.')}</small>`}
      </div>
    </div>
    <button class="set-row" data-account="looks" onClick=${() => navigate({ name: 'looks' })}><${Icon} name="palette" size=${20} color="var(--ink-2)" />
      <span class="grow"><b>${t('m.looks', 'Looks')}</b><small>${plus ? t('m.looksHint', 'Theme and launch animation') : t('launch.title', 'Launch animation')}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>
  </section>`;
}

/** The account screen. */
export function AccountView() {
  const acc = useAccount();
  const cat = useCatalog();
  const { navigate } = useApp();
  const social = useSocial(!!acc.signedIn);
  const hosted = useHostedInvites();
  const [sessions, setSessions] = useState(null);
  const [adding, setAdding] = useState(false);
  const [joinCode, setJoinCode] = useState(null);
  const [confirmOut, setConfirmOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [person, setPerson] = useState(null); // { user, kind: 'friend' | 'request' | 'invite', ref }
  const [inviting, setInviting] = useState(null);
  const [blocks, setBlocks] = useState(false);
  const me = acc.me;
  useChrome({ tab: 'more', title: t('acct.title', 'souldew account'), back: true });
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      navigate({ name: 'more' });
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  const fail = (e) => toast(accountError(e), { bad: true, ms: 4000 });
  const loadSessions = () => accountApi('GET', '/v1/me/sessions').then((r) => setSessions(r.items || []), () => {});
  useEffect(() => {
    if (acc.signedIn) loadSessions();
  }, [acc.signedIn]);
  useEffect(() => {
    if (acc.known && !acc.signedIn) navigate({ name: 'more' });
  }, [acc.known, acc.signedIn]);
  if (!acc.signedIn) return null;
  const act = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      fail(e);
    }
    social.reload();
    reload();
  };
  const patch = (body) => act(() => updateMe(body));
  const d = social.data;
  const friends = d?.friends || [];
  const isOn = (f) => f.presence && f.presence.state !== 'offline';
  const sorted = [...friends].sort((a, b) => (isOn(b) ? 1 : 0) - (isOn(a) ? 1 : 0) || a.user.name.localeCompare(b.user.name));
  const online = friends.filter(isOn).length;
  const accent = me ? accentHex(cat, me.accent) : null;
  const vis = me?.privacy?.presence || 'friends';
  const meta = me ? [`@${me.handle}`, me.createdAt && t('pf.since', 'on souldew since {date}', { date: monthYear(me.createdAt) }), friends.length ? t('pf.friendsN', '1 friend|{count} friends', { count: friends.length }) : null].filter(Boolean).join(' · ') : '';
  const pending = hosted.filter((h) => !['cancelled'].includes(h.state?.phase));
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${() => navigate({ name: 'more' })}><${Icon} name="back" /></button><h1 class="h2 grow">${t('acct.title', 'souldew account')}</h1></div>`}
    <div class="scroll pf-scroll">
      ${!me ? html`<div class="pf-loading"><span class="spin"></span></div>` : html`<div class="col" style="gap: 18px">
        <div data-account="profile"><${Masthead} prof=${me} presence=${vis === 'friends' ? { state: 'online' } : { state: 'offline' }} accent=${accent} meta=${meta}>
          <div class="pf-actions">
            <button class="btn-secondary" data-account="edit" onClick=${() => navigate({ name: 'profile-edit' })}><${Icon} name="edit" size=${17} />${t('pf.edit', 'Edit profile')}</button>
            <button class="acc-codebtn" data-account="code" onClick=${() => copyText(me.friendCode)}><small>${t('acct.friendCode', 'Friend code')}</small><b class="mono">${me.friendCode || '–'}</b><${Icon} name="copy" size=${15} /></button>
          </div>
        <//></div>
        ${me.stats ? html`<${StatsStrip} stats=${me.stats} />`
          : html`<div class="pf-private"><${Icon} name="lock" size=${13} /><span>${t('pf.privateOwn', 'Your runs stay private. Turn on “Show my runs on my profile” to show friends your numbers and last runs.')}</span></div>`}
        <${Showcase} prof=${me} own onEdit=${() => navigate({ name: 'profile-edit', part: 'showcase' })} />
        <${PlusStatus} me=${me} ent=${acc.ent} />

        ${(d?.invites || []).length > 0 && html`<section class="pf-section"><div class="pf-head"><h2>${t('fr.invites', 'Invites')}</h2><span class="pf-rule"></span></div>
          ${d.invites.map((inv) => html`<div class="acc-card-row" key=${inv.id} data-invite=${inv.id}>
            <div class="row" style="gap: 10px"><${Avatar} user=${inv.from} size=${38} />
              <span class="grow" style="min-width: 0"><b class="ellipsis">${t('fr.invitesYou', '{name} invites you to {run}', { name: inv.from?.name, run: inv.run?.name || '' })}</b>
                <small>${[inv.run?.game, inv.run?.mode === 'nuzlocke' ? 'Nuzlocke' : 'SoulLink'].filter(Boolean).join(' · ')} · ${t('fr.inviteToastText', 'Join with one click – you need your own copy of the game.')}</small></span>
              <button class="acc-dots" aria-label=${t('fr.more', 'More')} onClick=${() => setPerson({ user: inv.from, kind: 'invite', ref: inv })}><${Icon} name="dots" size=${18} /></button></div>
            <div class="row" style="gap: 8px">
              <button class="btn-secondary" onClick=${() => act(() => accountApi('POST', `/v1/invites/${encodeURIComponent(inv.id)}/decline`))}>${t('fr.decline', 'Decline')}</button>
              <button class="btn-primary" data-invite-join=${inv.id} onClick=${async () => {
                try {
                  const r = await accountApi('POST', `/v1/invites/${encodeURIComponent(inv.id)}/accept`);
                  if (r.invite_code) setJoinCode(r.invite_code);
                  else toast(accountError('conflict'), { bad: true });
                } catch (e) {
                  fail(e);
                }
                social.reload();
              }}><${Icon} name="link" size=${18} />${t('fr.join', 'Join')}</button>
            </div>
          </div>`)}</section>`}

        ${pending.length > 0 && html`<section class="pf-section"><div class="pf-head"><h2>${t('fr.invitesSent', 'Invite sent|{count} invites sent', { count: pending.length })}</h2><span class="pf-rule"></span>
            ${pending.some((h) => ['done', 'expired', 'locked', 'conflict', 'error'].includes(h.state?.phase)) && html`<button class="pf-head-btn" onClick=${clearEnded}>${t('m.clear', 'Clear')}</button>`}</div>
          ${pending.map((h) => html`<${HostedRow} key=${h.code} h=${h} />`)}</section>`}

        ${(d?.incoming || []).length > 0 && html`<section class="pf-section"><div class="pf-head"><h2>${t('fr.requests', 'Requests')}</h2><span class="pf-rule"></span></div>
          ${d.incoming.map((r) => html`<div class="acc-friend" key=${r.id} data-request=${r.id}><${Avatar} user=${r.from} size=${38} />
            <span class="grow" style="min-width: 0"><b class="ellipsis">${r.from?.name}</b><small class="ellipsis">@${r.from?.handle}</small></span>
            <button class="acc-dots" aria-label=${t('fr.more', 'More')} onClick=${() => setPerson({ user: r.from, kind: 'request', ref: r })}><${Icon} name="dots" size=${18} /></button>
            <button class="acc-mini" onClick=${() => act(() => accountApi('POST', `/v1/friends/requests/${encodeURIComponent(r.id)}/ignore`))}>${t('fr.ignore', 'Ignore')}</button>
            <button class="acc-mini on" data-accept=${r.id} onClick=${() => act(() => accountApi('POST', `/v1/friends/requests/${encodeURIComponent(r.id)}/accept`), t('fr.nowFriends', 'You and {name} are friends now', { name: r.from?.name }))}>${t('fr.accept', 'Accept')}</button>
          </div>`)}</section>`}

        <section class="pf-section"><div class="pf-head"><h2>${t('m.accFriends', 'Friends')}</h2><span class="pf-rule"></span>
            ${d && friends.length > 0 && html`<span class="pf-tag">${online}/${friends.length} ${t('fr.online', 'Online').toLowerCase()}</span>`}</div>
          ${d && !friends.length && html`<p class="pf-quiet">${t('fr.noneText', 'Add your SoulLink partners by their handle or friend code – then you see who’s online and invite them with one click.')}</p>`}
          ${sorted.map((f) => html`<${Nameplate} key=${f.user.id} id=${f.user.nameplate || null} class="acc-friend-plate">
            <div class="acc-friend" data-friend=${f.user.handle}>
              <button class="acc-friend-main" onClick=${() => navigate({ name: 'profile', id: f.user.id })}>
                <${Avatar} user=${f.user} size=${40} presence=${f.presence || { state: 'offline' }} accent=${accentHex(cat, f.user.accent)} />
                <span class="grow" style="min-width: 0"><b class="ellipsis">${f.user.name}</b><small class="ellipsis">${presenceText(f.presence)}</small></span>
              </button>
              ${isOn(f) && html`<button class="acc-inv" data-invite-friend=${f.user.handle} onClick=${() => setInviting(f.user)}><${Icon} name="link" size=${15} />${t('fr.invite', 'Invite')}</button>`}
              <button class="acc-dots" aria-label=${t('fr.more', 'More')} onClick=${() => setPerson({ user: f.user, kind: 'friend', ref: f })}><${Icon} name="dots" size=${18} /></button>
            </div><//>`)}
          <button class="btn-secondary" data-account="add" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${18} />${t('fr.add', 'Add friend')}</button>
          ${(d?.outgoing || []).length > 0 && html`<div class="set-label" style="margin-top: 10px">${t('fr.sent', 'Sent requests')}</div>
            ${d.outgoing.map((r) => html`<div class="acc-friend" key=${r.id}><${Avatar} user=${r.to} size=${36} />
              <span class="grow" style="min-width: 0"><b class="ellipsis">${r.to?.name}</b><small>${t('fr.waitingAccept', 'waiting for them to accept')}</small></span>
              <button class="acc-mini" onClick=${() => act(() => accountApi('DELETE', `/v1/friends/requests/${encodeURIComponent(r.id)}`))}>${t('m.cancel', 'Cancel')}</button></div>`)}`}
        </section>

        <section class="pf-section"><div class="pf-head"><h2>${t('acct.privacy', 'Privacy')}</h2><span class="pf-rule"></span></div>
          <div class="set-row col" style="align-items: stretch; gap: 10px"><span><b>${t('acct.presenceVis', 'Show friends what I’m doing')}</b><small>${t('m.accPresHint', 'While souldew is open on this phone: online, or the game and run you play. Never your saves.')}</small></span>
            <div class="seg wrap" data-account="presence">${[['friends', t('m.accPresYes', 'Yes')], ['offline', t('acct.presOffline', 'Appear offline')], ['nobody', t('acct.presNobody', 'Hide me completely')]].map(([v, l]) => html`<button key=${v} class=${vis === v ? 'on' : ''} onClick=${() => patch({ privacy: { presence: v } })}>${l}</button>`)}</div></div>
          <button class="set-row" onClick=${() => patch({ privacy: { showLocation: !me.privacy?.showLocation } })}><span class="grow"><b>${t('acct.showLocation', 'Show friends where I am in the game')}</b><small>${t('acct.showLocationHint', 'The route or town your run is on, next to the game.')}</small></span><span class=${`toggle ${me.privacy?.showLocation ? 'on' : ''}`}></span></button>
          <div class="set-row col" style="align-items: stretch; gap: 10px"><span><b>${t('acct.profileVis', 'Who can see my profile')}</b></span>
            <div class="seg wrap" data-account="profile-vis">${[['link', t('acct.visLink', 'Anyone with my handle')], ['friends', t('acct.visFriends', 'My friends')], ['nobody', t('acct.visNobody', 'Only me')]].map(([v, l]) => html`<button key=${v} class=${me.privacy?.profile === v ? 'on' : ''} onClick=${() => patch({ privacy: { profile: v } })}>${l}</button>`)}</div></div>
          <div class="set-row col" style="align-items: stretch; gap: 10px"><span><b>${t('acct.requestsFrom', 'Friend requests')}</b></span>
            <div class="seg wrap">${[['everyone', t('acct.reqEveryone', 'Anyone with my handle or friend code')], ['nobody', t('acct.reqNobody', 'Nobody')]].map(([v, l]) => html`<button key=${v} class=${(me.privacy?.friendRequests || 'everyone') === v ? 'on' : ''} onClick=${() => patch({ privacy: { friendRequests: v } })}>${l}</button>`)}</div></div>
          <button class="set-row" data-account="blocks" onClick=${() => setBlocks(true)}><${Icon} name="shield" size=${20} color="var(--ink-2)" /><span class="grow"><b>${t('m.accBlocked', 'Blocked players')}</b><small>${t('m.accBlockedHint', 'They can’t see you, add you or invite you.')}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>
        </section>

        <${SignInMethods} me=${me} acc=${acc} onChanged=${loadSessions} />

        <section class="pf-section"><div class="pf-head"><h2>${t('acct.devices', 'Signed-in devices')}</h2><span class="pf-rule"></span></div>
          ${(sessions || []).map((s) => html`<div class="acc-friend" key=${s.id}><${Icon} name=${s.current ? 'pad' : 'gamepad'} size=${20} color="var(--ink-2)" /><span class="grow" style="min-width: 0"><b class="ellipsis">${s.current ? t('m.accThisPhone', 'This phone') : s.device_name || t('acct.devicePlatform', 'souldew on {platform}', { platform: s.platform || '?' })}</b>
              <small>${t('acct.deviceUsed', 'Last used {when}', { when: ago(Date.parse(s.last_used_at || s.created_at)) })}</small></span>
            ${!s.current && html`<button class="acc-mini" onClick=${() => act(async () => { await accountApi('DELETE', `/v1/me/sessions/${encodeURIComponent(s.id)}`); loadSessions(); }, t('acct.deviceOut', 'Device signed out'))}>${t('acct.deviceSignOut', 'Sign out')}</button>`}</div>`)}
        </section>

        <div class="col" style="gap: 10px">
          <button class="btn-secondary" data-account="signout" onClick=${() => setConfirmOut(true)}>${t('acct.signOut', 'Sign out')}</button>
          <button class="btn-secondary btn-danger" data-account="delete" onClick=${() => setDeleting(true)}><${Icon} name="trash" size=${17} />${t('acct.delete', 'Delete account …')}</button>
        </div>
      </div>`}
    </div>
    ${adding && html`<${AddFriend} onClose=${() => setAdding(false)} onDone=${() => { setAdding(false); social.reload(); reload(); }} />`}
    ${joinCode && html`<${Sheet} onClose=${() => setJoinCode(null)} title=${t('fr.join', 'Join')}><${JoinFlow} presetCode=${joinCode} onDone=${() => setJoinCode(null)} /><//>`}
    ${person && html`<${PersonSheet} p=${person} onClose=${() => setPerson(null)} onChanged=${() => { social.reload(); reload(); }}
      onInvite=${person.kind === 'friend' ? () => { const u = person.user; setPerson(null); setInviting(u); } : null} />`}
    ${inviting && html`<${InviteSheet} friend=${inviting} onClose=${() => setInviting(null)} />`}
    ${blocks && html`<${BlockList} onClose=${() => setBlocks(false)} />`}
    ${confirmOut && html`<${Dialog} onClose=${() => setConfirmOut(false)}>
      <div class="sheet-title">${t('acct.signOut', 'Sign out')}?</div>
      <p>${t('m.accSignOutText', 'Friends and invites stay with your account. Your runs on this phone aren’t touched.')}</p>
      <div class="row"><button class="btn-secondary" onClick=${() => setConfirmOut(false)}>${t('m.cancel', 'Cancel')}</button>
        <button class="btn-secondary btn-danger" data-account="signout-yes" onClick=${async () => { setConfirmOut(false); await signOut(); toast(t('acct.signedOut', 'Signed out')); navigate({ name: 'more' }); }}>${t('acct.signOut', 'Sign out')}</button></div>
    <//>`}
    ${deleting && html`<${DeleteAccount} handle=${me?.handle} onClose=${() => setDeleting(false)} onDeleted=${() => { setDeleting(false); toast(t('acct.deleted', 'Your souldew account is deleted'), { ms: 4000 }); navigate({ name: 'more' }); }} />`}
  </div>`;
}

/**
 * How this account signs in (API.md §15.2/§15.3): Apple and/or Discord. Apple can be added (Apple's sheet) and removed
 * while Discord is linked too; an Apple account links Discord through the normal Discord sign-in. Accounts are never
 * merged – an Apple ID or Discord account that has its own souldew account is refused with that reason.
 */
function SignInMethods({ me, acc, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const m = me.methods || { discord: true, apple: false };
  const run = async (key, fn, ok) => {
    setBusy(key);
    try {
      if ((await fn()) !== false && ok) toast(ok);
      onChanged?.();
    } catch (e) {
      toast(accountError(e), { bad: true, ms: 5500 });
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => { if (acc.justLinked) { toast(t('m.accDiscordDone', 'Discord is linked – you can sign in with it too.')); onChanged?.(); } }, [acc.justLinked]);
  const name = me.discord?.globalName || me.discord?.username;
  return html`<section class="pf-section" data-account="methods"><div class="pf-head"><h2>${t('m.accMethods', 'Sign-in')}</h2><span class="pf-rule"></span></div>
    <div class="acc-friend" data-method="apple"><span class="acc-mark"><${AppleMark} size=${19} /></span>
      <span class="grow" style="min-width: 0"><b>Apple</b><small>${m.apple ? (m.discord ? t('m.accAppleOn', 'You can sign in with your Apple ID.') : t('m.accAppleOnly', 'Your only way in – link Discord to be able to remove it.')) : t('m.accAppleOff', 'Not linked – add it to sign in with your Apple ID.')}</small></span>
      ${busy === 'apple' ? html`<span class="spin"></span>`
        : m.apple ? m.discord && html`<button class="acc-mini" data-method-act="apple-remove" onClick=${() => setConfirm(true)}>${t('m.accRemove', 'Remove')}</button>`
        : html`<button class="acc-mini" data-method-act="apple-link" onClick=${() => run('apple', linkApple, t('m.accAppleDone', 'Apple is linked.'))}>${t('m.accLink', 'Link')}</button>`}</div>
    <div class="acc-friend" data-method="discord"><span class="acc-mark"><${DiscordMark} size=${19} /></span>
      <span class="grow" style="min-width: 0"><b>Discord</b><small class=${m.discord ? 'ellipsis' : ''}>${m.discord ? (name ? t('m.accDiscordAs', 'Linked as {name}', { name }) : t('m.accDiscordOn', 'You can sign in with Discord.')) : acc.linking ? t('acct.pending', 'Finish signing in in your browser …') : t('m.accDiscordOff', 'Not linked – your Discord roles (such as a lifetime membership) count once it is.')}</small></span>
      ${m.discord ? null : acc.linking || busy === 'discord' ? html`<span class="spin"></span>`
        : html`<button class="acc-mini" data-method-act="discord-link" onClick=${() => run('discord', linkDiscord)}>${t('m.accLink', 'Link')}</button>`}</div>
    ${acc.linkError && html`<small class="c-warn" data-account="link-error">${accountError(acc.linkError)}</small>`}
    ${confirm && html`<${Dialog} onClose=${() => setConfirm(false)}>
      <div class="sheet-title">${t('m.accAppleRemoveQ', 'Remove Sign in with Apple?')}</div>
      <p>${t('m.accAppleRemoveText', 'You then sign in with Discord only. Apple is told that souldew no longer uses your Apple ID.')}</p>
      <div class="row"><button class="btn-secondary" onClick=${() => setConfirm(false)}>${t('m.cancel', 'Cancel')}</button>
        <button class="btn-secondary btn-danger" data-method-act="apple-remove-yes" onClick=${() => { setConfirm(false); run('apple', unlinkApple, t('m.accAppleRemoved', 'Sign in with Apple removed.')); }}>${t('m.accRemove', 'Remove')}</button></div>
    <//>`}
  </section>`;
}

/** One invite this phone hosts: waiting, "Kim wants to join" (let in / decline), sending, in – or why it ended. */
function HostedRow({ h }) {
  const ph = h.state?.phase;
  const text = {
    starting: t('m.codeStarting', 'Making a code …'), waiting: t('fr.waitingFriend', 'Waiting for {name} …', { name: h.friend.name }),
    request: t('fr.wantsIn', '{name} wants to join {run}', { name: h.friend.name, run: h.runName }), sending: t('fr.sending', 'Sending the run to {name} …', { name: h.friend.name }),
    done: t('fr.gotRun', '{name} has the run – their app builds the game now.', { name: h.friend.name }),
  }[ph] || t('fr.inviteOver', 'The invite for {name} ended.', { name: h.friend.name });
  return html`<div class="acc-card-row" data-hosted=${h.friend.handle} data-phase=${ph || ''}>
    <div class="row" style="gap: 10px"><${Avatar} user=${h.friend} size=${36} />
      <span class="grow" style="min-width: 0"><b class="ellipsis">${h.runName}</b><small>${text}</small></span>
      ${['starting', 'waiting'].includes(ph) && html`<span class="spin"></span>`}
      ${['waiting', 'starting'].includes(ph) && h.id && html`<button class="acc-mini" onClick=${() => cancelInvite(h.id)}>${t('m.cancel', 'Cancel')}</button>`}</div>
    ${ph === 'request' && html`<div class="row" style="gap: 8px"><button class="btn-secondary" onClick=${() => declineFriend(h.id)}>${t('fr.decline', 'Decline')}</button>
      <button class="btn-primary" data-letin=${h.friend.handle} onClick=${() => allowFriend(h.id)}><${Icon} name="check" size=${18} stroke=${2.4} />${t('fr.letIn', 'Let in')}</button></div>`}
  </div>`;
}

/**
 * Anywhere in the app: a friend's app asks to join through an invite this phone sent → let them in with one tap
 * (app.mjs mounts this while signed in; the account screen shows the same in its list).
 */
export function FriendJoinPrompt() {
  const hosted = useHostedInvites();
  const { route } = useApp();
  const req = hosted.find((h) => h.state?.phase === 'request');
  if (!req || route.name === 'account' || route.name === 'play') return null;
  return html`<${Dialog} onClose=${() => {}}>
    <div class="row" style="gap: 12px"><${Avatar} user=${req.friend} size=${44} /><div class="col grow" style="min-width: 0"><div class="sheet-title ellipsis">${t('fr.wantsInShort', '{name} wants to join', { name: req.friend.name })}</div><span class="dim ellipsis">${req.runName}</span></div></div>
    <p>${t('fr.wantsInText', 'Your invite reached them – let them in?')}</p>
    <div class="row"><button class="btn-secondary" onClick=${() => declineFriend(req.id)}>${t('fr.decline', 'Decline')}</button>
      <button class="btn-primary" onClick=${() => allowFriend(req.id)}><${Icon} name="check" size=${18} stroke=${2.4} />${t('fr.letIn', 'Let in')}</button></div>
  <//>`;
}

/** Invite a friend into a SoulLink on this phone: pick the run (its free seats), send – the code goes through the service. */
export function InviteSheet({ friend, onClose }) {
  const { runs } = useStore();
  const { openNewRun } = useApp();
  const links = runs.filter((r) => isSoulLink(r) && r.status !== 'ended');
  const [docs, setDocs] = useState({});
  useEffect(() => {
    let live = true;
    Promise.all(links.map((r) => loadDoc(r.id).then((d) => [r.id, d]).catch(() => [r.id, null]))).then((all) => live && setDocs(Object.fromEntries(all)));
    return () => { live = false; };
  }, []);
  const withSeats = links.map((r) => ({ r, free: seatsLeft(r, docs[r.id]) }));
  const [pick, setPick] = useState(null);
  const chosen = pick || withSeats.find((x) => x.free > 0)?.r.id || null;
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const m = links.find((r) => r.id === chosen);
    if (!m) return;
    setBusy(true);
    try {
      await inviteFriend(m, docs[m.id], friend);
      toast(`${t('fr.inviteSent', 'Invite sent to {name}', { name: friend.name })} – ${t('fr.inviteSentText', 'Keep souldew open – you allow them in when their app asks.')}`, { ms: 5000 });
      onClose();
    } catch (e) {
      toast(e.code === 'unsupported' ? t('m.codeUnsupported', 'Invite codes need iOS 17 or newer.') : `${t('fr.inviteFailed', 'Couldn’t send the invite')}: ${accountError(e)}`, { bad: true, ms: 5000 });
    }
    setBusy(false);
  };
  return html`<${Sheet} onClose=${onClose} title=${t('fr.inviteTitle', 'Invite {name} to a run', { name: friend.name })}>
    <p class="prose" style="margin: 0">${t('fr.inviteText', '{name} gets the invite in souldew right away – no code to read out. It works like “Invite with code”: their app fetches the run once you allow it, never your game files.', { name: friend.name })}</p>
    <div class="col scroll" style="gap: 8px; max-height: 46vh">
      ${withSeats.map(({ r, free }) => html`<button key=${r.id} class=${`acc-run ${chosen === r.id ? 'on' : ''}`} disabled=${free === 0} data-run=${r.id} onClick=${() => setPick(r.id)}>
        <span class="acc-radio"></span><span class="grow col" style="min-width: 0; gap: 1px"><b class="ellipsis">${r.name}</b><small class="ellipsis">${gameName(romById(r.romId)) || r.game?.title || ''} · SoulLink</small></span>
        <span class=${`acc-seat ${free ? 'ok' : ''}`}>${free ? t('fr.freeSeats', '1 free seat|{count} free seats', { count: free }) : t('fr.full', 'full')}</span></button>`)}
      ${!links.length && html`<p class="pf-quiet">${t('m.accNoLink', 'No SoulLink on this phone yet. Host one – then invite {name} into it.', { name: friend.name })}</p>`}
    </div>
    <small class="dim row" style="gap: 6px"><${Icon} name="lock" size=${12} />${t('fr.ownCopy', '{name} still needs their own copy of the game.', { name: friend.name })}</small>
    ${links.length ? html`<button class="btn-primary" data-invite-send="1" disabled=${!chosen || busy} onClick=${send}><${Icon} name="link" size=${18} />${t('fr.sendInvite', 'Send invite')}</button>`
      : html`<button class="btn-primary" onClick=${() => { onClose(); openNewRun(null, 'host'); }}><${Icon} name="plus" size=${18} />${t('m.modeHost', 'Host a SoulLink')}</button>`}
  <//>`;
}

/** Another player's actions: profile, invite (friends), remove (friends), report, block – each with its confirmation. */
function PersonSheet({ p, onClose, onChanged, onInvite }) {
  const { navigate } = useApp();
  const [step, setStep] = useState(null); // null | 'report' | 'block' | 'remove'
  const u = p.user;
  if (step === 'report') return html`<${ReportSheet} user=${u} onClose=${onClose} />`;
  if (step === 'block') return html`<${BlockConfirm} user=${u} onClose=${onClose} onDone=${onChanged} />`;
  if (step === 'remove') {
    return html`<${Dialog} onClose=${onClose}>
      <div class="sheet-title">${t('fr.remove', 'Remove friend')}?</div>
      <p>${t('m.accRemoveText', '{name} won’t see what you play any more, and open invites between you end. You can add each other again later.', { name: u.name })}</p>
      <div class="row"><button class="btn-secondary" onClick=${onClose}>${t('m.cancel', 'Cancel')}</button>
        <button class="btn-secondary btn-danger" data-confirm="remove" onClick=${async () => {
          try {
            await accountApi('DELETE', `/v1/friends/${encodeURIComponent(u.id)}`);
            toast(t('fr.removed', '{name} is no longer your friend', { name: u.name }));
          } catch (e) {
            toast(accountError(e), { bad: true });
          }
          onClose();
          onChanged();
        }}>${t('fr.remove', 'Remove friend')}</button></div>
    <//>`;
  }
  return html`<${Sheet} onClose=${onClose}>
    <div class="row" style="gap: 12px"><${Avatar} user=${u} size=${48} /><div class="col grow" style="min-width: 0"><div class="sheet-title ellipsis">${u.name}</div><span class="dim">@${u.handle}</span></div></div>
    <div class="col" style="gap: 8px">
      ${p.kind === 'friend' && html`<button class="menu-item" onClick=${() => { onClose(); navigate({ name: 'profile', id: u.id }); }}><${Icon} name="user" size=${20} /><span class="grow">${t('acct.openProfile', 'Open profile')}</span></button>`}
      ${onInvite && html`<button class="menu-item" onClick=${onInvite}><${Icon} name="link" size=${20} /><span class="grow">${t('fr.inviteTo', 'Invite to a run')}</span></button>`}
      ${p.kind === 'friend' && html`<button class="menu-item" data-person="remove" onClick=${() => setStep('remove')}><${Icon} name="x" size=${20} /><span class="grow">${t('fr.remove', 'Remove friend')}</span></button>`}
      <button class="menu-item" data-person="report" onClick=${() => setStep('report')}><${Icon} name="info" size=${20} /><span class="grow">${t('fr.report', 'Report')}</span></button>
      <button class="menu-item danger" data-person="block" onClick=${() => setStep('block')}><${Icon} name="shield" size=${20} /><span class="grow">${t('fr.block', 'Block')}</span></button>
    </div>
  <//>`;
}

/** Block, with what it does. */
export function BlockConfirm({ user, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  return html`<${Dialog} onClose=${onClose}>
    <div class="sheet-title">${t('m.accBlockTitle', 'Block {name}?', { name: user.name })}</div>
    <p>${t('m.accBlockText', 'Your friendship, requests and invites between you end. Neither of you sees the other’s profile or what they play, and neither can send requests or invites. {name} isn’t told. You can unblock under Privacy.', { name: user.name })}</p>
    <div class="row"><button class="btn-secondary" onClick=${onClose}>${t('m.cancel', 'Cancel')}</button>
      <button class="btn-secondary btn-danger" disabled=${busy} data-confirm="block" onClick=${async () => {
        setBusy(true);
        try {
          await blockUser(user.id);
          toast(t('fr.blocked', '{name} is blocked', { name: user.name }), { ms: 3500 });
          onClose();
          onDone?.();
        } catch (e) {
          toast(`${t('fr.blockFailed', 'Couldn’t block')}: ${accountError(e)}`, { bad: true });
          setBusy(false);
        }
      }}>${t('fr.block', 'Block')}</button></div>
  <//>`;
}

/** Report a player: what (profile, status line, name, something else) and why, an optional note. */
export function ReportSheet({ user, onClose }) {
  const [target, setTarget] = useState('profile');
  const [reason, setReason] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await reportUser(user.id, { target, reason, note });
      toast(`${t('fr.reported', 'Thanks – the report is in')} – ${t('fr.reportedText', '{name} won’t know who reported them.', { name: user.name })}`, { ms: 4500 });
      onClose();
    } catch (e) {
      toast(`${t('fr.reportFailed', 'Couldn’t send the report')}: ${accountError(e)}`, { bad: true });
      setBusy(false);
    }
  };
  return html`<${Sheet} onClose=${onClose} title=${t('fr.reportTitle', 'Report {name}', { name: user.name })}>
    <div class="scroll col" style="gap: 12px; max-height: 66vh">
      <div class="field"><label>${t('fr.reportWhat', 'What')}</label>
        <div class="seg wrap">${[['profile', t('fr.rProfile', 'Profile')], ['status', t('fr.rStatus', 'Status line')], ['name', t('fr.rName', 'Name or handle')], ['other', t('fr.rOther', 'Something else')]].map(([v, l]) => html`<button key=${v} class=${target === v ? 'on' : ''} onClick=${() => setTarget(v)}>${l}</button>`)}</div></div>
      <div class="field"><label>${t('fr.reportWhy', 'Why')}</label>
        <div class="col" style="gap: 6px" data-report="reasons">${[['spam', t('fr.wSpam', 'Spam')], ['harassment', t('fr.wHarassment', 'Harassment')], ['hate', t('fr.wHate', 'Hate')], ['impersonation', t('fr.wImpersonation', 'Pretends to be someone else')], ['inappropriate', t('fr.wInappropriate', 'Inappropriate')], ['other', t('fr.wOther', 'Other')]]
          .map(([v, l]) => html`<button key=${v} class=${`acc-run ${reason === v ? 'on' : ''}`} data-reason=${v} onClick=${() => setReason(v)}><span class="acc-radio"></span><span class="grow">${l}</span></button>`)}</div></div>
      <div class="field"><label>${t('fr.reportNote', 'Anything to add (optional)')}</label>
        <textarea class="input acc-note" maxLength="300" rows="3" value=${note} onInput=${(e) => setNote(e.target.value)}></textarea></div>
    </div>
    <button class="btn-primary" data-report="send" disabled=${!reason || busy} onClick=${send}>${t('fr.report', 'Report')}</button>
  <//>`;
}

/** Privacy › Blocked players: the list, unblock with one tap. */
function BlockList({ onClose }) {
  const [list, setList] = useState(null);
  const load = () => listBlocks().then(setList, (e) => { setList([]); toast(accountError(e), { bad: true }); });
  useEffect(() => { load(); }, []);
  return html`<${Sheet} onClose=${onClose} title=${t('m.accBlocked', 'Blocked players')}>
    <div class="col scroll" style="gap: 8px; max-height: 56vh" data-account="blocklist">
      ${list === null ? html`<span class="spin"></span>` : !list.length ? html`<p class="pf-quiet">${t('m.accBlockedNone', 'Nobody is blocked.')}</p>`
        : list.map((b) => html`<div class="acc-friend" key=${b.user.id}><${Avatar} user=${b.user} size=${36} />
          <span class="grow" style="min-width: 0"><b class="ellipsis">${b.user.name}</b><small class="ellipsis">@${b.user.handle}</small></span>
          <button class="acc-mini" data-unblock=${b.user.handle} onClick=${async () => { await unblockUser(b.user.id).catch((e) => toast(accountError(e), { bad: true })); load(); }}>${t('m.accUnblock', 'Unblock')}</button></div>`)}
    </div>
    <small class="dim">${t('m.accUnblockHint', 'Unblocking doesn’t bring a friendship back – add each other again if you like.')}</small>
  <//>`;
}

/** Delete the account: what goes, what stays (and why), the handle typed to confirm. */
function DeleteAccount({ handle, onClose, onDeleted }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const ok = typed.trim().replace(/^@/, '').toLowerCase() === String(handle || '').toLowerCase();
  return html`<${Sheet} onClose=${busy ? () => {} : onClose} title=${t('acct.deleteTitle', 'Delete your souldew account?')}>
    <div class="scroll col" style="gap: 12px; max-height: 70vh">
      <p class="prose" style="margin: 0">${t('m.accDelText', 'Your souldew account is deleted right away, on every device. This can’t be undone.')}</p>
      <div class="acc-del-list">
        <div><${Icon} name="trash" size=${16} /><span>${t('m.accDelGone', 'Gone right away: your profile and showcase, your friends and requests, invites, what you play, every signed-in device.')}</span></div>
        <div><${Icon} name="check" size=${16} /><span>${t('m.accDelStays', 'Stays on this phone: your runs, saves, ROMs and trophies – they never were part of the account.')}</span></div>
        <div><${Icon} name="shield" size=${16} /><span>${t('m.accDelKept', 'Kept for 180 days without your name, to stop abuse: reports made about or by you and moderation records. Then they are deleted too.')}</span></div>
      </div>
      <div class="field"><label>${t('acct.deleteType', 'Type your handle {handle} to confirm', { handle: `@${handle}` })}</label>
        <input class="input" data-account="delete-input" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder=${`@${handle}`} value=${typed} onInput=${(e) => setTyped(e.target.value)} /></div>
      ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="row"><button class="btn-secondary" disabled=${busy} onClick=${onClose}>${t('m.cancel', 'Cancel')}</button>
      <button class="btn-secondary btn-danger" data-account="delete-yes" disabled=${!ok || busy} onClick=${async () => {
        setBusy(true);
        setErr(null);
        try {
          await deleteAccount(handle);
          onDeleted();
        } catch (e) {
          setErr(`${t('acct.deleteFailed', 'Couldn’t delete the account')}: ${accountError(e)}`);
          setBusy(false);
        }
      }}>${busy ? html`<span class="spin"></span>` : t('acct.deleteNow', 'Delete account')}</button></div>
  <//>`;
}

/** Add a friend by handle (@ash_k) or friend code (SD-XXXX-XXXX). */
function AddFriend({ onClose, onDone }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const s = v.trim();
  const isCode = /^SD-?[0-9A-Za-z]{4}-?[0-9A-Za-z]{4}$/i.test(s);
  const handle = s.replace(/^@/, '');
  const ok = isCode || /^[A-Za-z0-9_.]{2,32}$/.test(handle);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await accountApi('POST', '/v1/friends/requests', isCode ? { friend_code: s.toUpperCase() } : { handle: handle.toLowerCase() });
      toast(r.status === 'accepted' ? t('fr.addedNow', 'You’re friends now – they had asked you already.') : t('fr.requestSent', 'Request sent. You’ll see them here once they accept.'), { ms: 3500 });
      onDone();
    } catch (e) {
      setErr(accountError(e));
    }
    setBusy(false);
  };
  return html`<${Sheet} onClose=${onClose} title=${t('fr.addTitle', 'Add a friend')}>
    <div class="col" style="gap: 12px">
      <div class="field"><label>${t('fr.addLabel', 'Their handle or friend code')}</label>
        <input class="input" data-account="add-input" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder=${t('fr.addPh', '@handle or SD-XXXX-XXXX')} value=${v}
          onInput=${(e) => setV(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && ok && send()} /></div>
      <small class="dim">${t('m.accAddHint', 'Ask your friend – it’s in their souldew account (More on the phone, Settings › Account on the computer).')}</small>
      ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
      <button class="btn-primary" data-account="add-send" disabled=${!ok || busy} onClick=${send}>${t('fr.sendRequest', 'Send request')}</button>
    </div>
  <//>`;
}

/** A friend's profile (route 'profile') with its invite and the report / block actions. */
export function FriendProfileScreen({ id }) {
  const { navigate } = useApp();
  const [inviting, setInviting] = useState(null);
  const [person, setPerson] = useState(null);
  return html`<${FriendProfileView} id=${id} onInvite=${setInviting} onMore=${(prof) => setPerson({ user: prof, kind: prof.relationship === 'friend' ? 'profile' : 'other' })} />
    ${inviting && html`<${InviteSheet} friend=${inviting} onClose=${() => setInviting(null)} />`}
    ${person && html`<${PersonSheet} p=${person} onClose=${() => setPerson(null)} onChanged=${() => navigate({ name: 'account' })} />`}`;
}
