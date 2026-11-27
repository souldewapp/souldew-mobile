// Mehr › About souldew: the privacy policy, help, the legal notice, the source code and the open-source licenses
// (App Store 5.1.1(i) – a privacy policy in the app; 1.2 – contact; the GPL and the other licenses – their texts and
// where the source is). Links open in the browser (the shell's link.open: the project's own pages only).
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp } from '../lib/ui.mjs';
import { call, platform } from '../lib/native.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import { useAccount, accountsAvailable } from '../lib/account.mjs';

export const ABOUT_LINKS = {
  privacy: 'https://souldew.app/privacy.html',
  privacyDe: 'https://souldew.app/datenschutz.html',
  impressum: 'https://souldew.app/impressum.html',
  discord: 'https://discord.gg/kvVDCyzdpQ',
  issues: 'https://github.com/souldewapp/souldew/issues/new/choose',
  // the iPhone/Android app's source (GPL: the exact source of every store build) – published by the owner
  source: 'https://github.com/souldewapp/souldew-mobile',
};

/** The privacy policy in the app's language (German: the Datenschutzerklärung; every other language: the English one). */
export const privacyUrl = () => (currentLang() === 'de' ? ABOUT_LINKS.privacyDe : ABOUT_LINKS.privacy);
export const openLink = (url) => call('link.open', { url }).catch(() => false);

const Row = ({ icon, title, sub, onClick, data }) => html`<button class="set-row" data-about=${data} onClick=${onClick}>
  <span class="about-ico"><${Icon} name=${icon} size=${18} /></span>
  <span class="grow"><b>${title}</b>${sub && html`<small>${sub}</small>`}</span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>`;

/** The rows under "About souldew". */
export function AboutLinks() {
  const { navigate } = useApp();
  return html`
    <${Row} data="privacy" icon="shield" title=${t('m.privacyPolicy', 'Privacy policy')} sub=${t('m.privacyPolicyHint', 'What souldew sends, to whom and why')} onClick=${() => openLink(privacyUrl())} />
    <${Row} data="support" icon="users" title=${t('m.support', 'Help and feedback')} sub=${t('m.supportHint', 'Ask on souldew’s Discord')} onClick=${() => openLink(ABOUT_LINKS.discord)} />
    <${Row} data="issues" icon="info" title=${t('m.reportProblem', 'Report a problem')} sub=${t('m.reportProblemHint', 'On GitHub')} onClick=${() => openLink(ABOUT_LINKS.issues)} />
    <${Row} data="impressum" icon="books" title=${t('m.impressum', 'Legal notice and contact')} sub=${t('m.impressumHint', 'Who makes souldew (Impressum)')} onClick=${() => openLink(ABOUT_LINKS.impressum)} />
    <${Row} data="licenses" icon="list" title=${t('m.licenses', 'Open-source licenses')} sub=${t('m.licensesHint', 'The software inside souldew and its licenses')} onClick=${() => navigate({ name: 'licenses' })} />
    <${Row} data="source" icon="patch" title=${t('m.sourceCode', 'Source code')} sub=${ABOUT_LINKS.source.replace('https://', '')} onClick=${() => openLink(ABOUT_LINKS.source)} />`;
}

/** Under the account's sign-in: where the privacy policy is (only while signed out – signed in, About has it). */
export function AccountPrivacyNote() {
  const acc = useAccount();
  if (!accountsAvailable || !acc.known || acc.signedIn) return null;
  return html`<p class="about-note" data-about="account-privacy">${t('m.accPrivacyNote', 'What the account stores and for how long:')} <button class="about-link" onClick=${() => openLink(privacyUrl())}>${t('m.privacyPolicy', 'Privacy policy')}</button></p>`;
}

/** A license text's hard line breaks (72 columns) joined into paragraphs, so it wraps to the phone's width; blank
 *  lines and indented lines (lists, headings set apart) stay as they are. */
const reflow = (s) => s.replace(/\r\n/g, '\n').replace(/([^\n])\n(?=[^\n\s])/g, '$1 ');

let index = null;
const loadIndex = () => (index ||= fetch('/licenses/index.json').then((r) => (r.ok ? r.json() : { components: [] })).catch(() => ({ components: [] })));

/** Mehr › Open-source licenses: every component inside the app, tap one for its full license text. */
export function LicensesView() {
  const { navigate } = useApp();
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [text, setText] = useState({});
  useChrome({ tab: 'more', title: t('m.licenses', 'Open-source licenses'), back: true });
  useEffect(() => {
    // (a component only one platform's build has – the DS core's JIT on Android – shows only there)
    loadIndex().then((j) => setList((j.components || []).filter((c) => !c.platforms || c.platforms.includes(platform))));
    const h = (e) => {
      e.preventDefault?.();
      navigate({ name: 'more' });
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  const toggle = (c) => {
    const k = c.id || c.name;
    setOpen((o) => (o === k ? null : k));
    for (const f of [c.text, c.notice]) {
      if (f && !(f in text)) fetch(`/licenses/${f}`).then((r) => (r.ok ? r.text() : '')).catch(() => '').then((s) => setText((x) => ({ ...x, [f]: reflow(s) })));
    }
  };
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${() => navigate({ name: 'more' })}><${Icon} name="back" /></button><h1 class="h2 grow">${t('m.licenses', 'Open-source licenses')}</h1></div>`}
    <div class="scroll" style="padding: 6px 16px 28px">
      <div class="col" style="gap: 8px">
        <p class="prose" style="margin: 0 4px 6px">${t('m.licensesIntro', 'souldew is free software under the GNU General Public License, version 3. It is built from the open-source projects below – thank you to everyone who made them.')}</p>
        <button class="set-row" data-about="source-licenses" onClick=${() => openLink(ABOUT_LINKS.source)}><span class="about-ico"><${Icon} name="patch" size=${18} /></span>
          <span class="grow"><b>${t('m.sourceCode', 'Source code')}</b><small>${t('m.sourceCodeText', 'The complete source of this app, as the GPL asks: {url}', { url: ABOUT_LINKS.source.replace('https://', '') })}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>
        ${list === null ? html`<span class="spin" style="align-self: center; margin: 20px"></span>`
          : list.map((c) => {
            const k = c.id || c.name;
            const isOpen = open === k;
            return html`<div key=${k} class=${`lic ${isOpen ? 'open' : ''}`} data-license=${k}>
              <button class="lic-head" onClick=${() => toggle(c)} aria-expanded=${isOpen ? 'true' : 'false'}>
                <span class="grow col" style="gap: 2px; min-width: 0"><b>${c.name}${c.version ? html` <span class="lic-ver">${c.version}</span>` : ''}</b>
                  ${c.what && html`<small>${c.what}</small>`}
                  <small class="lic-id">${c.license}</small></span>
                <${Icon} name="down" size=${18} color="var(--ink-3)" style=${isOpen ? 'transform: rotate(180deg)' : ''} /></button>
              ${isOpen && html`<div class="lic-body">
                ${(c.copyright || []).length > 0 && html`<p class="lic-copy">${c.copyright.map((l) => html`<span>${l}</span>`)}</p>`}
                ${c.url && html`<p class="lic-url">${c.url}</p>`}
                ${c.note && html`<p class="lic-copy">${c.note}</p>`}
                ${c.notice && html`<pre class="lic-text">${text[c.notice] ?? '…'}</pre>`}
                ${c.text && html`<pre class="lic-text">${text[c.text] ?? '…'}</pre>`}
              </div>`}
            </div>`;
          })}
      </div>
    </div>
  </div>`;
}
