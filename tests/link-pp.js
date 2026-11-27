// A link session between two phones (or a phone and the desktop): run in each app with tests/link-pp.sh, which puts
// `window.__mp = { role: 'A' | 'B', cfg, game, secs, kind }` in front of this file. A creates the SoulLink (and logs
// CONFIG for B), B joins the same run; both open the play view with their game running, A invites, B joins, the
// session runs `secs` seconds with each phone pressing its own buttons (a fixed pattern per role), then A leaves.
// Checks: the link host starts on both from the running games (seamless), hashes compared every 120 frames and equal
// (no desync), buttons sent and received, both games back alone afterwards (frames advancing, same page), timings.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const P = window.__mp || {};
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await f()) return true; } catch { /* not yet */ } await sleep(200); } return false; };
  let ok = true;
  const check = (name, cond, info) => { if (!cond) ok = false; log(cond ? 'OK  ' : 'FAIL', name, info ?? ''); };
  try {
    const store = await import('/lib/store.mjs');
    const ui = await import('/lib/ui.mjs');
    const sl = await import('/lib/soullink.mjs');
    const hk = await import('/lib/hostkey.mjs');
    const hr = await import('/shared/hostrules.mjs');
    const emu = await import('/lib/emu.mjs');
    const { sessionsFor } = await import('/lib/link.mjs');
    await until(() => store.state.ready && typeof window.__sdNavigate === 'function', 20000);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    await until(async () => {
      if (store.state.library.roms.length) return true;
      await call('rom.pending').then(async (list) => { if (list?.length) { const lib = await import('/lib/library.mjs').catch(() => null); await lib?.addImported?.(list); } }).catch(() => {});
      return store.state.library.roms.length > 0;
    }, 20000);
    const rom = store.state.library.roms.find((r) => r.gameId === P.game) || store.state.library.roms[0];
    check('rom in library', !!rom, rom?.gameId);
    const me = P.role === 'A' ? 'p1' : 'p2';
    let m = P.cfg ? { ...P.cfg } : null;
    if (!m) {
      const id = sl.newRunIdentity();
      m = { ...id, name: 'Lena & Tim link', mode: 'soullink', host: 'p1', createdAt: Date.now(), attempt: 1, players: { p1: { name: 'Lena' }, p2: { name: 'Tim' } },
        game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, base: { crc: rom.crc, name: rom.name, gameId: rom.gameId }, patch: null, randomizer: { enabled: false, values: {}, seeds: {} } };
      await hk.signRules({ ...m, me: 'p1' }, { ...hr.soulLinkDefaults() }, { mySlot: 'p1' }).then((r) => Object.assign(m, { rules: r })).catch(() => {});
      log('CONFIG', JSON.stringify(m));
    }
    m = { ...m, me, romId: rom.id, imported: me !== 'p1' };
    await store.saveRuns([...store.state.runs.filter((r) => r.id !== m.id), m]);
    const doc = await ui.loadDoc(m.id);
    doc.batch({ 'player:p1': { name: 'Lena' }, 'player:p2': { name: 'Tim' } });
    window.__sdNavigate({ name: 'run', runId: m.id });
    await until(() => sl.currentLink(), 20000);
    const link = sl.currentLink();
    const other = me === 'p1' ? 'p2' : 'p1';
    check('partner direct (WebRTC)', await until(() => link.status.partners?.[other]?.p2p, 180000), link.status.partners?.[other]);
    log('SHOT', `run-${P.role}`);
    // the game, running (the link starts from it)
    window.__sdNavigate({ name: 'play', runId: m.id });
    check('game running', await until(() => emu.running() && !emu.paused(), 30000));
    // a few seconds into the game (past the boot logo), then nothing more until the link
    for (let i = 0; i < 6; i++) { window.__emu.hold(['start']); await sleep(120); window.__emu.hold([]); await sleep(700); }
    await sleep(2000);
    const ls = sessionsFor(m.id);
    check('link sessions attached', !!ls);
    const t0 = Date.now();
    if (P.role === 'A') {
      await sleep(3000);
      await ls.invite(P.kind || 'trade', [other]).catch((e) => log('invite failed', e.code || e.message));
    } else {
      check('invited', await until(() => ls.state.phase === 'invited', 120000), ls.state.phase);
      log('SHOT', `invite-${P.role}`);
      await sleep(1500);
      await ls.accept();
    }
    check('running', await until(() => ls.state.phase === 'running', 120000), ls.state.phase + ' ' + JSON.stringify(ls.state.ended || ls.state.error || ''));
    const st = ls.state;
    log('session', { sid: st.sid, delay: st.delay, seamless: st.seamless, local: st.local, route: st.route, start: Date.now() - t0, steps: ls.stats.steps, snap: ls.stats.snap });
    check('seamless (from the running game)', st.seamless === true);
    await sleep(1500);
    log('SHOT', `linked-${P.role}`);
    if (P.role === 'A') log('REC start');
    // buttons: each phone its own pattern (the game must stay in step whatever both press)
    const pat = P.role === 'A' ? ['a', 'down', 'b', 'right', 'start', 'up', 'a', 'left'] : ['b', 'up', 'a', 'left', 'select', 'down', 'right', 'a'];
    const secs = P.secs || 40;
    const tEnd = Date.now() + secs * 1000;
    let k = 0;
    const fps = [];
    while (Date.now() < tEnd && ls.state.phase === 'running') {
      window.__emu.hold([pat[k++ % pat.length]]);
      await sleep(90 + (k % 3) * 40);
      window.__emu.hold([]);
      await sleep(250);
      if (k % 10 === 0) {
        const s = await call('emu.stats').catch(() => null);
        if (s) fps.push(Math.round(s.fps));
      }
      if (k === 40) log('SHOT', `linked2-${P.role}`);
    }
    log('stats', { ...ls.stats, fps, phase: ls.state.phase, waiting: ls.state.waiting });
    check('hashes compared', (ls.stats.hashes || 0) >= Math.floor(secs / 2) - 2, ls.stats.hashes);
    check('no desync', !ls.stats.mismatch && ls.state.phase === 'running', JSON.stringify(ls.stats.mismatch || ls.state.ended || ''));
    check('buttons both ways', (ls.stats.sent || 0) > 100 && (ls.stats.received || 0) > 100, `${ls.stats.sent}/${ls.stats.received}`);
    const linkedFrame = (await call('emu.stats').catch(() => ({}))).frame;
    if (P.role === 'A') ls.leave('left');
    if (P.role === 'A') setTimeout(() => log('REC stop'), 6000); // (the clip: the link's last seconds, leaving, back alone)
    check('ended', await until(() => ls.state.phase === 'ended', 60000), ls.state.ended);
    check('back alone (resumed)', ls.state.ended?.resumed === true, ls.state.ended);
    log('resume', ls.stats.resume);
    const f1 = (await call('emu.stats').catch(() => ({}))).frame;
    await sleep(2500);
    const f2 = (await call('emu.stats').catch(() => ({}))).frame;
    check('own game goes on alone', !emu.linked() && f2 > f1, `${linkedFrame} → ${f1} → ${f2}`);
    log('SHOT', `alone-${P.role}`);
    if (P.role === 'A') await sleep(4000); // (the clip's end)
    const info = await call('emu.info').catch(() => null);
    log('info', info);
  } catch (e) {
    ok = false;
    log('ERROR', e?.stack || String(e));
  }
  log(ok ? 'DONE' : 'FAILED');
})();
