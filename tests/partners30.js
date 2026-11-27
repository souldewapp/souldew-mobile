// The phone as a SoulLink host among souldew 3.0 partners (run together with tests/desk-partner.mjs, which plays the
// desktop partner with the desktop's own modules): creates a SoulLink with signed rules, prints its identity (CONFIG …)
// for the partner, connects, shows a battle in its status, answers a rock-paper-scissors challenge with "paper",
// notes the trade invite it refused, and checks that the partner's unsigned rules change didn't count. Cleans up.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await f()) return true; } catch { /* not yet */ } await sleep(300); } return false; };
  let ok = true;
  const check = (name, cond, info) => { if (!cond) ok = false; log(cond ? 'OK  ' : 'FAIL', name, info ?? ''); };
  let m = null;
  const store = await import('/lib/store.mjs');
  try {
    const ui = await import('/lib/ui.mjs');
    const sl = await import('/lib/soullink.mjs');
    const hk = await import('/lib/hostkey.mjs');
    const hr = await import('/shared/hostrules.mjs');
    const run = await import('/lib/run.mjs');
    const { partnersFor } = await import('/lib/partners.mjs');
    const { rpsFor } = await import('/lib/worldrps.mjs');
    await until(() => store.state.ready && typeof window.__sdNavigate === 'function', 20000);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    const rom = store.state.library.roms.find((r) => r.gameId === 'pokemon-red') || store.state.library.roms[0];
    const id = sl.newRunIdentity();
    m = { ...id, name: 'Lena & Tim 3.0', mode: 'soullink', me: 'p1', host: 'p1', romId: rom.id, createdAt: Date.now(), attempt: 1, players: { p1: { name: 'Lena' }, p2: { name: 'Tim' } },
      game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, base: { crc: rom.crc, name: rom.name, gameId: rom.gameId }, patch: null,
      randomizer: { enabled: false, values: {}, seeds: {} } };
    await hk.signRules(m, { ...hr.soulLinkDefaults(), typeHelp: true }, { mySlot: 'p1' });
    await store.saveRuns([...store.state.runs, m]);
    const doc = await ui.loadDoc(m.id);
    doc.batch({ 'player:p1': { name: 'Lena' }, 'player:p2': { name: 'Tim' } });
    log('CONFIG', JSON.stringify({ room: m.room, secret: m.secret, id: m.id, hostKey: m.hostKey, rules: m.rules, game: m.game }));
    window.__sdNavigate({ name: 'run', runId: m.id });
    await until(() => sl.currentLink(), 20000);
    const link = sl.currentLink();
    check('partner online', await until(() => link.status.partners?.p2, 120000));
    const ph = partnersFor(link);
    ph.setLocal({ battle: { kind: 'wild', enemy: { species: 19, level: 3, hp: 11, maxHp: 14 }, active: { index: 0, hp: 19, maxHp: 20 } }, here: { gen: 1, id: 12, name: 'Route 1' } });
    check('partner status arrived (Tim is on 3.0)', await until(() => ph.statuses.has('p2'), 60000));
    // rock-paper-scissors from Tim: pick paper on the card
    check('rps card shows', await until(() => document.querySelector('.rps-card [data-hand="1"]:not([disabled])'), 60000));
    log('SHOT p30-rps');
    await sleep(2200);
    document.querySelector('.rps-card [data-hand="1"]')?.click();
    const r = rpsFor(link);
    check('rps finished', await until(() => Object.values(doc.scan('feed:')).some((f) => f?.type === 'rps'), 40000), Object.values(doc.scan('feed:')).filter((f) => f?.type === 'rps').map((f) => f.text));
    await sleep(800);
    log('SHOT p30-rps-result');
    await sleep(2200);
    // Tim's unsigned rules change (lives 7) must not count here
    await sleep(9000);
    check('partner’s unsigned rules change dropped', !(run.rules(doc, m).lives > 0), run.rules(doc, m).lives);
    ph.setLocal({ battle: null, here: null });
    await sleep(1500);
    log('SHOT p30-page');
    await sleep(2200);
    void r;
  } catch (err) {
    ok = false;
    log('FAILED', String(err?.stack || err));
  }
  try {
    const sl = await import('/lib/soullink.mjs');
    window.__sdNavigate({ name: 'runs' });
    sl.disconnect();
    if (m) {
      await store.saveRuns(store.state.runs.filter((r) => r.id !== m.id));
      await store.delKey(`runs/${m.id}/doc.json`);
      await store.delKey(`runs/${m.id}/host-key.json`);
    }
  } catch { /* cleanup */ }
  log(ok ? 'DONE' : 'FAILED (see above)');
})();
0;
