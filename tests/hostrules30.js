// souldew 3.0 checks on the phone (tests/run-ios-js.sh tests/hostrules30.js): a SoulLink created here signs its rules
// with the run's Ed25519 key, the invite pack carries the key and the 2.8.3 format (startAtBalls), a partner's unsigned
// change is dropped, a signed change from the host is taken, and packs the phone can't play are refused with a reason.
// Then the rules sheet of the run, as host and as a joined player – screenshots. Cleans up its runs.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let ok = true;
  const check = (name, cond, info) => {
    if (!cond) ok = false;
    log(cond ? 'OK  ' : 'FAIL', name, info ?? '');
  };
  try {
    const store = await import('/lib/store.mjs');
    const ui = await import('/lib/ui.mjs');
    const sl = await import('/lib/soullink.mjs');
    const hk = await import('/lib/hostkey.mjs');
    const hr = await import('/shared/hostrules.mjs');
    const run = await import('/lib/run.mjs');
    for (let i = 0; i < 80 && !(store.state.ready && typeof window.__sdNavigate === 'function'); i++) await sleep(250);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    check('Ed25519 in this WebView', await hk.hostKeysSupported());
    const rom = store.state.library.roms.find((r) => r.system === 'gba') || store.state.library.roms[0];
    const id = sl.newRunIdentity();
    const players = { p1: { name: 'Lena' }, p2: { name: 'Tim' } };
    const rules = { ...hr.soulLinkDefaults(), typeHelp: true };
    const m = { ...id, name: 'Test 3.0 Host', mode: 'soullink', me: 'p1', host: 'p1', romId: rom.id, createdAt: Date.now(), attempt: 1, players,
      game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, base: { crc: rom.crc, name: rom.name, gameId: rom.gameId }, patch: null,
      randomizer: { enabled: false, values: {}, seeds: {} } };
    await hk.signRules(m, rules, { mySlot: 'p1' });
    check('host key made', hr.isHostKey(m.hostKey), m.hostKey);
    check('rules signed', hr.signedFor(m.rules, m.rules.rev));
    check('signature verifies', (await hr.verifyHostRules(m.id, m.hostKey, m.rules, m.rules.rev)) === true);
    await store.saveRuns([...store.state.runs, m]);
    const doc = await ui.loadDoc(m.id);
    await sleep(800);
    const e = doc.entries.rules;
    check('doc has the signed rules at their timestamp', e && e.t === m.rules.rev && hr.signedFor(e.v, e.t), e && { t: e.t, rev: e.v.rev });
    check('guard set (host key known to the doc)', doc.hostKey === m.hostKey && typeof doc.guard === 'function');
    const pack = sl.runPack(store.state.runs.find((r) => r.id === m.id));
    check('pack format @4 for "nothing counts before the first Poké Balls"', pack.format === 'soullink-studio/run-pack@4' && pack.minVersion === '2.8.3', { format: pack.format, minVersion: pack.minVersion });
    check('pack carries host and key', pack.host === 'p1' && pack.hostKey === m.hostKey);
    const back = sl.checkPack(pack);
    check('own pack passes checkPack', back.hostKey === m.hostKey && back.host === 'p1');
    // a partner (or a forged message) changes the rules without the host's signature: dropped
    const forged = { ...doc.get('rules'), lives: 3 };
    delete forged.sig;
    doc.merge({ rules: { v: forged, t: Date.now() + 5000, by: 'someone-else' } }, { offset: 0 });
    await sleep(500);
    check('unsigned change from the link dropped', !(run.rules(doc, m).lives > 0), run.rules(doc, m).lives);
    // the host changes a rule: signed and taken, and logged
    const { writeHostRules } = await import('/lib/hostrules.mjs');
    const before = run.rules(doc, m);
    await writeHostRules(doc, store.state.runs.find((r) => r.id === m.id), { ...doc.get('rules'), lives: 20 }, 'p1');
    run.logRulesChange(doc, m, 'p1', before, run.rules(doc, m));
    check('host change signed and taken', run.rules(doc, m).lives === 20 && hr.signedFor(doc.entries.rules.v, doc.entries.rules.t));
    log('SIGNED', JSON.stringify({ id: m.id, key: m.hostKey, v: doc.entries.rules.v, t: doc.entries.rules.t }));
    check('rule change in the log', Object.values(doc.scan('feed:')).some((f) => /20/.test(JSON.stringify(f))));
    // packs the phone can't play
    const refuse = (p) => { try { sl.checkPack(p); return null; } catch (err) { return err.code; } };
    check('Play together refused', refuse({ ...pack, format: 'soullink-studio/run-pack@5', mode: 'together' }) === 'packTogether');
    check('shiny rate refused', refuse({ ...pack, format: 'soullink-studio/run-pack@2', shiny: { rate: 1024 } }) === 'packShiny');
    check('TM-follow randomizer refused', refuse({ ...pack, randomizer: { enabled: true, values: { '@tmsFollowMoves': true, tmsMod: 'RANDOM', tmsHmsCompatibilityMod: 'UNCHANGED' }, seeds: {} } }) === 'packTms');
    check('newer format says update', refuse({ ...pack, format: 'soullink-studio/run-pack@9', minVersion: '3.1.0' }) === 'packNewer');
    // the rules sheet as host
    window.__sdNavigate({ name: 'run', runId: m.id });
    await sleep(1500);
    [...document.querySelectorAll('button')].find((b) => /Regeln|Rules/.test(b.textContent) && b.closest('.linkbtn, .row, header'))?.click();
    await sleep(1200);
    log('SHOT r30-rules-host');
    await sleep(2500);
    document.querySelector('.sheet .scroll')?.scrollTo(0, 99999);
    await sleep(800);
    log('SHOT r30-rules-host-end');
    await sleep(2500);
    document.querySelector('.scrim')?.click();
    await sleep(500);
    // the same run as a player who joined (imported): read-only
    await store.updateRun(m.id, { imported: true, me: 'p2' });
    ui.forgetDoc(m.id);
    window.__sdNavigate({ name: 'runs' });
    await sleep(500);
    window.__sdNavigate({ name: 'run', runId: m.id });
    await sleep(1500);
    [...document.querySelectorAll('button')].find((b) => /Regeln|Rules/.test(b.textContent) && b.closest('.linkbtn, .row, header'))?.click();
    await sleep(1200);
    check('joined player sees the rules locked', !!document.querySelector('.set-row.rule.locked'));
    log('SHOT r30-rules-joined');
    await sleep(2500);
    document.querySelector('.scrim')?.click();
    await sleep(300);
    window.__sdNavigate({ name: 'runs' });
    await store.saveRuns(store.state.runs.filter((r) => r.id !== m.id));
    await store.delKey(`runs/${m.id}/doc.json`);
    await store.delKey(`runs/${m.id}/host-key.json`);
    log(ok ? 'DONE' : 'FAILED (see above)');
  } catch (err) {
    log('FAILED', String(err?.stack || err));
  }
})();
0;
