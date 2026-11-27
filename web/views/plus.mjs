// souldew+ on the iPhone – the purchase screen (route 'plus'): what souldew+ holds (the same list as the desktop's
// souldew+ page, colour skins shown by their public swatches), the subscriptions with StoreKit's own prices and periods
// (lib/iap.mjs → ios/Sources/PlusStore.swift), the terms Apple asks for next to a subscription (auto-renewal, how to cancel,
// terms of use and privacy), "Restore purchases" and – while it runs – Apple's own "Manage subscription".
// Buying needs the souldew account (the looks live there, on every device). No other way to buy is named.
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, toast } from '../lib/ui.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import { useAccount, isPlus, accountError } from '../lib/account.mjs';
import { products, purchase, restore, manage } from '../lib/iap.mjs';
import { openLink, privacyUrl } from './about.mjs';
import { listSkins } from '../lib/cosmetics/skins.mjs';

const TERMS = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

const REFUSED = ['apple_purchase_in_use', 'unknown_product', 'invalid_signed_data'];
const perText = (p) => ({ month: t('m.plusPerMonth', 'month'), year: t('m.plusPerYear', 'year'), week: t('m.plusPerWeek', 'week'), day: t('m.plusPerDay', 'day') }[p?.unit] || '');

export function PlusView() {
  const acc = useAccount();
  const { navigate, route } = useApp();
  const [list, setList] = useState(null);
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const back = () => navigate({ name: route.from || 'account' });
  useChrome({ tab: 'more', title: 'souldew+', back: true });
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      back();
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  useEffect(() => { products(true).then((l) => { setList(l); setPick((p) => p || l.find((x) => x.period?.unit === 'year')?.id || l[0]?.id || null); }); }, [acc.ent?.tier]);
  const tier = acc.ent?.tier || acc.me?.entitlement?.tier;
  const member = isPlus(tier);
  const active = (list || []).some((p) => p.active);
  const chosen = (list || []).find((p) => p.id === pick);
  const skins = listSkins().filter((s) => s.id !== 'classic');
  const buy = async () => {
    if (!chosen) return;
    setBusy(true);
    const r = await purchase(chosen.id);
    setBusy(false);
    // refused by the service for good (another account owns the purchase, an unknown product, data it can't confirm): say why
    if (r.status === 'purchased' && !r.handedOff && REFUSED.includes(r.error)) toast(accountError(r.error), { bad: true, ms: 6000 });
    else if (r.status === 'purchased') toast(r.handedOff ? t('m.plusThanks', 'Thank you – souldew+ is yours.') : t('m.plusPending', 'Purchased – souldew+ arrives as soon as the account service confirms it.'), { ms: 4500 });
    else if (r.status === 'pending') toast(t('m.plusAskPending', 'Waiting for approval (Ask to Buy).'), { ms: 4000 });
    else if (r.status === 'failed') toast(r.error === 'signed_out' ? t('m.plusSignIn', 'Sign in to your souldew account first.') : t('m.plusFailed', 'The purchase didn’t go through – nothing was charged.'), { bad: true, ms: 4500 });
  };
  const items = [
    ['palette', t('m.plusSkins', '{n} colour themes for the whole app', { n: skins.length }), t('m.plusSkinsHint', 'Colours only – everything stays where it is.')],
    ['star', t('m.plusBanners', 'Banners, avatar frames and nameplates'), t('m.plusBannersHint', 'For your profile – your friends see them too, on the phone and on the computer.')],
    ['gamepad', t('m.plusHandheld', 'Your handheld in 3D when a game starts'), t('m.plusHandheldHint', 'In your theme’s colours – now and then a Rare start.')],
    ['heart', t('m.plusSupport', 'souldew stays free and without ads'), t('m.plusSupportHint', 'souldew+ is how the project is paid for.')],
  ];
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${back}><${Icon} name="back" /></button><h1 class="h2 grow">souldew+</h1></div>`}
    <div class="scroll pf-scroll" data-plus="screen">
      <div class="col" style="gap: 18px">
        <div class="px-hero">
          <span class="px-mark"><${Icon} name="star" size=${26} stroke=${2.2} /></span>
          <h1 class="px-title">souldew+</h1>
          <p class="px-lede">${member ? t('m.plusActive', 'souldew+ is active on this account – on this phone and on every computer you sign in on.') : t('m.plusLede', 'Looks for your souldew – on this phone and on every computer you sign in on.')}</p>
          <div class="px-skins" aria-hidden="true">${skins.slice(0, 16).map((s) => html`<span key=${s.id} class="px-skin">${(s.sw || []).slice(0, 4).map((c, i) => html`<i key=${i} style=${`background:${c}`}></i>`)}</span>`)}</div>
        </div>
        <div class="col" style="gap: 8px">${items.map(([ico, b, s]) => html`<div class="px-item" key=${b}><span class="px-ico"><${Icon} name=${ico} size=${18} /></span><span class="col grow" style="gap: 1px; min-width: 0"><b>${b}</b><small>${s}</small></span></div>`)}</div>

        ${!acc.signedIn ? html`<div class="acc-card-row"><b>${t('m.plusSignIn', 'Sign in to your souldew account first.')}</b>
            <small>${t('m.plusWhyAccount', 'souldew+ belongs to your account, so your looks are on every device you sign in on.')}</small>
            <button class="btn-primary" onClick=${() => navigate({ name: 'more' })}>${t('acct.title', 'souldew account')}</button></div>`
          : member && active ? html`<div class="col" style="gap: 8px">
            <button class="btn-secondary" data-plus="manage" onClick=${async () => { if (!(await manage())) toast(t('m.plusManageNo', 'Open Settings › your name › Subscriptions to change souldew+.'), { ms: 4500 }); }}>${t('m.plusManage', 'Manage subscription')}</button></div>`
          : member ? html`<p class="pf-quiet">${t('m.plusElsewhere', 'souldew+ is active on this account.')}</p>`
          : html`<div class="col" style="gap: 8px" data-plus="products">
            ${list === null ? html`<div class="pf-loading"><span class="spin"></span></div>` : !list.length ? html`<p class="pf-quiet">${t('m.plusNoProducts', 'The App Store can’t be reached right now – try again later.')}</p>`
              : list.map((p) => html`<button key=${p.id} class=${`acc-run px-prod ${pick === p.id ? 'on' : ''}`} data-product=${p.id} onClick=${() => setPick(p.id)}>
                  <span class="acc-radio"></span><span class="grow col" style="gap: 1px; min-width: 0"><b>${p.period?.unit === 'year' ? t('m.plusYearly', 'Yearly') : t('m.plusMonthly', 'Monthly')}</b>
                  ${p.intro && html`<small>${p.intro.free ? t('m.plusIntroFree', 'First {n} {unit} free', { n: p.intro.period?.value * (p.intro.count || 1), unit: perText(p.intro.period) }) : t('m.plusIntro', 'First {unit}: {price}', { unit: perText(p.intro.period), price: p.intro.price })}</small>`}</span>
                  <span class="px-price"><b>${p.price}</b><small>/ ${perText(p.period)}</small></span></button>`)}
            <button class="btn-primary px-buy" data-plus="buy" disabled=${!chosen || busy} onClick=${buy}>${busy ? html`<span class="spin"></span>` : chosen ? t('m.plusBuy', 'Subscribe · {price} / {unit}', { price: chosen.price, unit: perText(chosen.period) }) : 'souldew+'}</button>
          </div>`}

        <p class="px-legal">${t('m.plusLegal', 'Payment is charged to your Apple account. The subscription renews automatically at the same price unless you cancel it at least 24 hours before the end of the period – any time in Settings › your name › Subscriptions. Ending it keeps every setting; the looks come back when souldew+ does.')}</p>
        <div class="px-links">
          <button onClick=${() => openLink(TERMS)}>${t('m.plusTerms', 'Terms of use')}</button><span aria-hidden="true">·</span>
          <button onClick=${() => openLink(privacyUrl())}>${t('m.plusPrivacy', 'Privacy policy')}</button><span aria-hidden="true">·</span>
          <button data-plus="restore" onClick=${async () => { const r = await restore(); toast(r.ok && REFUSED.includes(r.error) ? accountError(r.error) : r.ok ? t('m.plusRestored', 'Purchases restored.') : t('m.plusRestoreFailed', 'Couldn’t reach the App Store.'), { bad: !r.ok || REFUSED.includes(r.error), ms: 5000 }); }}>${t('m.plusRestore', 'Restore purchases')}</button>
        </div>
      </div>
    </div>
  </div>`;
}
