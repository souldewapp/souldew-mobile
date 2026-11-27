// Shared World between two phones (tests/world-pp.sh puts `window.__mp = { role, cfg }` in front): A creates the
// SoulLink, B joins; both start from the same battery save on Route 1 (the runner copies it in), B walks a few tiles
// away and back. A must draw B (and B A): the overlay supported, the partner drawn, per-frame bytes, its follower;
// then A turns to B and presses A – the menu (Trade / Battle / Wave …) opens; B gets a wave.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const P = window.__mp || {};
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await f()) return true; } catch { /* not yet */ } await sleep(200); } return false; };
  let ok = true;
  const check = (name, cond, info) => { if (!cond) ok = false; log(cond ? 'OK  ' : 'FAIL', name, info ?? ''); };
  const press = async (k, hold = 140, gap = 260) => { window.__emu.hold([k]); await sleep(hold); window.__emu.hold([]); await sleep(gap); };
  try {
    const store = await import('/lib/store.mjs');
    const ui = await import('/lib/ui.mjs');
    const sl = await import('/lib/soullink.mjs');
    const emu = await import('/lib/emu.mjs');
    await until(() => store.state.ready && typeof window.__sdNavigate === 'function', 20000);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    await until(() => store.state.library.roms.length > 0, 20000);
    const rom = store.state.library.roms.find((r) => r.gameId === 'pokemon-red');
    const me = P.role === 'A' ? 'p1' : 'p2';
    let m = P.cfg ? { ...P.cfg } : null;
    if (!m) {
      const id = sl.newRunIdentity();
      m = { ...id, name: 'Lena & Tim world', mode: 'soullink', host: 'p1', createdAt: Date.now(), attempt: 1, players: { p1: { name: 'Lena' }, p2: { name: 'Tim' } },
        game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, base: { crc: rom.crc, name: rom.name, gameId: rom.gameId }, patch: null, randomizer: { enabled: false, values: {}, seeds: {} } };
      log('CONFIG', JSON.stringify(m));
    }
    m = { ...m, me, romId: rom.id, imported: me !== 'p1' };
    await store.saveRuns([...store.state.runs.filter((r) => r.id !== m.id), m]);
    const doc = await ui.loadDoc(m.id);
    doc.batch({ 'player:p1': { name: 'Lena' }, 'player:p2': { name: 'Tim' } });
    // the battery save on Route 1 (the runner copies it in once it saw CONFIG)
    check('save in place', await until(async () => (await fetch(`/_n/file?p=${encodeURIComponent(`saves/run-${m.id}.sav`)}`)).ok, 60000));
    window.__sdNavigate({ name: 'run', runId: m.id });
    await until(() => sl.currentLink(), 20000);
    const link = sl.currentLink();
    const other = me === 'p1' ? 'p2' : 'p1';
    check('partner direct', await until(() => link.status.partners?.[other]?.p2p, 180000));
    window.__sdNavigate({ name: 'play', runId: m.id });
    check('game running', await until(() => emu.running() && !emu.paused(), 30000));
    // title → CONTINUE → the save's summary → the overworld
    // (Red: the intro, the title, CONTINUE, the save's summary – pressed until the team is in RAM: wPartyCount)
    // (the overlay says when the overworld is on screen: drawable – then nothing more is pressed)
    let k = 0;
    await sleep(3000);
    await until(async () => {
      if (window.__world?.state?.()?.drawable) return true;
      await press(k++ % 2 ? 'a' : 'start', 120, 2400);
      return !!window.__world?.state?.()?.drawable;
    }, 120000);
    check('on the overworld', !!window.__world?.state?.()?.drawable, window.__world?.state?.()?.local);
    await sleep(2500);
    check('Shared World supported', await until(() => window.__world?.state?.()?.supported, 30000), window.__world?.state?.()?.game);
    check('per-frame bytes', await until(() => window.__world?.state?.()?.perFrame, 20000));
    if (P.role === 'B') {
      // a few tiles away (down), then stand there – A sees Tim walk and stop
      await sleep(4000);
      log('WALK start');
      for (let i = 0; i < 3; i++) await press('down', 270, 120);
      for (let i = 0; i < 2; i++) await press('left', 270, 120);
      await sleep(4000);
      for (let i = 0; i < 2; i++) await press('right', 270, 120);
      for (let i = 0; i < 4; i++) await press('up', 270, 120); // (ends one tile in front of Lena – both started on the same tile, facing up)
      log('WALK done');
    }
    const seen = await until(() => Object.keys(window.__world.state()?.partners || {}).includes(other), 60000);
    check(`${P.role} sees the partner`, seen, window.__world.state()?.partners);
    if (P.role === 'A') {
      // the partner's name tag opens the menu too (desktop: click a tag) – then the pad drives it: ▼ moves, B closes
      await sleep(600);
      document.querySelector('.sw-tag')?.click();
      const open = await until(() => window.__world.menuOpen(), 4000);
      check('the menu opens from the name tag', open);
      await press('down', 100, 500);
      log('SHOT', 'world-menu-A');
      await sleep(2400);
      await press('b', 100, 600);
      check('B (Escape from the pad) closes it', !window.__world.menuOpen());
    }
    await sleep(P.role === 'A' ? 1500 : 500);
    log('SHOT', `world-${P.role}`);
    const st = window.__world.state();
    log('world', { shown: st.shown, drawable: st.drawable, local: st.local, followers: st.followers, partners: st.partners, renders: st.renders, own: !!st.own });
    if (P.role === 'A') {
      log('REC start');
      await sleep(12000);
      log('REC stop');
    }
    await sleep(8000);
  } catch (e) {
    ok = false;
    log('ERROR', e?.stack || String(e));
  }
  log(ok ? 'DONE' : 'FAILED');
})();
