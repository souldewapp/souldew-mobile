// In-app test driver: evaluated in the app's page by the shell's test hook (iOS: -sdTest <file>, Android: the
// "sdTest" intent extra). scripts/test-*.sh put a config object in front of it:
//   window.__SDT = { crc, name, plan (a ROM test plan from web/test/plans), split: 'wild', shots: true, save: [steps…],
//                    lang: 'de', phase: 'play' | 'resume' }
// It creates (or reuses) a run for the ROM, starts it, plays the plan to the first catch with the desktop's ROM test
// runner (web/test/page.mjs) while the app's own live tracker files everything, takes screenshots of each screen and
// writes what it saw to the test log.
(async () => {
  const C = window.__SDT || {};
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => {
    if (C.shots === false) return;
    await sleep(900);
    // the test runner takes the screenshot from outside (the real screen, the native game view included)
    log('SHOT', name);
    await sleep(2200);
  };
  const until = async (f, ms = 60000, every = 250) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        if (await f()) return true;
      } catch { /* not yet */ }
      await sleep(every);
    }
    return false;
  };
  // the play menu (the floating button beside the island) → landscape / back to portrait
  const turn = async (toLand) => {
    document.querySelector('[data-menu]')?.click();
    await sleep(500);
    const b = document.querySelector('[data-act="land"]');
    if (b && (innerWidth > innerHeight) !== toLand) b.click();
    else document.querySelector('.scrim')?.click();
  };
  try {
    const store = await import('/lib/store.mjs');
    const ui = await import('/lib/ui.mjs');
    const run = await import('/lib/run.mjs');
    const data = await import('/lib/data.mjs');
    await until(() => store.state.ready);
    await until(() => typeof window.__sdNavigate === 'function');
    if (!store.state.settings.onboarded && !C.onboarding) await store.saveSettings({ onboarded: true });
    if (C.lang && store.state.settings.lang !== C.lang) {
      const i18n = await import('/lib/i18n.mjs');
      await i18n.setLang(C.lang);
      await store.saveSettings({ lang: C.lang, trainer: C.trainer || 'Kim' });
      window.__sdNavigate({ name: 'more' });
      await sleep(200);
      window.__sdNavigate({ name: 'runs' });
    }
    const findRom = () => store.state.library.roms.find((r) => r.crc === String(C.crc).toUpperCase());
    await until(findRom, 30000);
    let rom = findRom();
    if (!rom) throw new Error(`ROM ${C.crc} not in the library`);
    log('rom', { id: rom.id, system: rom.system, code: rom.code, gameId: rom.gameId });
    let manifest = store.state.runs.find((r) => r.romId === rom.id && r.name === C.name);
    if (C.randomized) {
      // a randomized run of this ROM (made in the new-run sheet): play its own game
      manifest = store.state.runs.find((r) => r.randomizer?.enabled && r.base?.romId === rom.id && (!C.name || r.name === C.name));
      if (!manifest) throw new Error('no randomized run of this ROM');
      rom = store.romById(manifest.romId);
      log('randomized run', { id: manifest.id, rom: rom.id, sha1: manifest.outputs?.p1?.sha1 });
    }
    if (manifest && C.fresh) {
      // start this run over: its document, battery save and states go
      await call('run.delete', { key: `run-${manifest.id}` });
      await store.delKey(`runs/${manifest.id}/doc.json`);
      try { localStorage.removeItem(`sl-doc-${manifest.id}`); } catch { /* none */ }
      ui.forgetDoc(manifest.id);
      await store.saveRuns(store.state.runs.filter((r) => r.id !== manifest.id));
      manifest = null;
    }
    if (!manifest) {
      manifest = { id: `r${Date.now().toString(36)}`, name: C.name, mode: 'nuzlocke', romId: rom.id, createdAt: Date.now(), attempt: 1,
        game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, players: { p1: { name: C.trainer || 'Kim' } } };
      await store.saveRuns([...store.state.runs, manifest]);
      const doc = await ui.loadDoc(manifest.id);
      doc.set('rules', { ...run.RULE_PRESETS.classic });
      log('run created', manifest.id);
    }
    if (C.patchTest) {
      // the library's patch path without the file picker: a tiny IPS (one byte in the ROM's padding) applied with
      // shared/patchers.mjs, the result uploaded in chunks and added to the library like the patch card does it
      const { applyPatch, describePatch } = await import('/shared/patchers.mjs');
      const nat = await import('/lib/native.mjs');
      const home = await import('/views/home.mjs');
      const ips = new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48, 0x0f, 0xff, 0xf0, 0x00, 0x01, 0x42, 0x45, 0x4f, 0x46]);
      const src = new Uint8Array(await nat.bytes(`/_n/rom?id=${rom.id}&full=1`));
      const out = applyPatch(src, ips);
      await call('rom.writeBegin');
      for (let o = 0; o < out.length; o += 1 << 21) await call('rom.writeChunk', { data: nat.b64.from(out.subarray(o, o + (1 << 21))) });
      const res = await call('rom.writeEnd', { name: 'Testhack.gb' });
      const added = await home.registerRoms([{ ...res, label: 'Testhack', baseId: rom.id }]);
      log('patch test', { format: describePatch(ips).format, size: out.length, changed: out[0xffff0], crc: res.crc, added: added.map((r) => [r.label, r.crc, r.gameId]) });
    }
    if (C.spriteDemo) {
      // the Pokédex boxes' sprites side by side: as the picture comes (left) and centred on its visible pixels (right)
      const { html, render } = await import('/vendor/htm-preact.mjs');
      const { Spr } = await import('/lib/ui.mjs');
      await call('chrome.set', { hidden: true }).catch(() => {});
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:99;background:var(--shell);padding:calc(var(--sat) + 8px) 10px 10px;overflow:hidden';
      document.body.appendChild(host);
      const ids = C.spriteDemo.ids || [1, 4, 7, 16, 25, 35, 52, 63, 74, 92, 129, 143];
      const grid = (center) => html`<div class="dex-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px">${ids.map((id) => html`<div class="dex-cell caught"><span class="dex-no">#${String(id).padStart(3, '0')}</span><${Spr} species=${id} gen=${C.spriteDemo.gen || 1} size=${54} plain center=${center} cls="dex-spr" /></div>`)}</div>`;
      render(html`<div class="row" style="gap: 10px; align-items: flex-start"><div class="col grow" style="gap: 6px"><b class="pixel">vorher</b>${grid(false)}</div><div class="col grow" style="gap: 6px"><b class="pixel">nachher</b>${grid(true)}</div></div>`, host);
      await until(() => [...host.querySelectorAll('.dex-grid')[1].querySelectorAll('img')].every((i) => /transform/.test(i.getAttribute('style') || '')), 20000);
      await sleep(500);
      // how far each picture's visible middle is from the box's middle, in sprite pixels (before → after)
      const off = [];
      host.querySelectorAll('.dex-grid').forEach((g, k) => g.querySelectorAll('.dex-cell').forEach((cell, i) => {
        const img = cell.querySelector('img');
        if (!img?.naturalWidth) return;
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
        for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) if (d[(y * c.width + xx) * 4 + 3] >= 16) { x0 = Math.min(x0, xx); x1 = Math.max(x1, xx); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const r = img.getBoundingClientRect();
        const box = cell.querySelector('.spr').getBoundingClientRect();
        const s = r.width / c.width;
        const vx = r.left + ((x0 + x1 + 1) / 2) * s - (box.left + box.width / 2);
        const vy = r.top + ((y0 + y1 + 1) / 2) * s - (box.top + box.height / 2);
        (off[i] ||= { id: ids[i] })[k ? 'after' : 'before'] = [Math.round(vx * 10) / 10, Math.round(vy * 10) / 10];
      }));
      log('SPRITE OFFSETS (pt, x/y from the box centre)', off);
      await shot(`${C.prefix || ''}sprites`);
      log('DONE');
      return;
    }
    if (C.home) {
      const only = C.shots === false;
      C.shots = true;
      window.__sdNavigate({ name: 'runs' });
      await shot(`${C.prefix || ''}runs`);
      window.__sdNavigate({ name: 'library' });
      await shot(`${C.prefix || ''}library`);
      window.__sdNavigate({ name: 'trophies' });
      await shot(`${C.prefix || ''}trophies`);
      for (const [i, tab] of ['medals', 'dex'].entries()) {
        document.querySelectorAll('.seg [role=tab]')[i + 1]?.click();
        await shot(`${C.prefix || ''}trophies-${tab}`);
      }
      window.__sdNavigate({ name: 'more' });
      await shot(`${C.prefix || ''}more`);
      window.__sdNavigate({ name: 'runs' });
      if (only) {
        await sleep(800);
        if (window.__sdOpenNewRun) window.__sdOpenNewRun();
        else document.querySelector('.fab')?.click();
        await shot(`${C.prefix || ''}newrun`);
        log('DONE');
        return;
      }
    }
    await store.updateRun(manifest.id, { lastPlayed: Date.now() });
    window.__sdNavigate({ name: 'play', runId: manifest.id });
    if (!(await until(() => window.__emu?.ready && window.__emu.ramInfo().base >= 0, 120000))) throw new Error('emulator did not start');
    log('emulator running', await call('emu.stats'));
    const doc = await ui.loadDoc(manifest.id);
    if (C.bench) {
      // speed: as fast as the core runs here (no pacing), then at normal speed
      await call('emu.speed', { value: 1000 });
      const a = await call('emu.stats');
      await sleep(C.bench * 1000);
      const b = await call('emu.stats');
      await call('emu.speed', { value: 1 });
      await sleep(3000);
      const c = await call('emu.stats');
      const fpsMax = (b.frame - a.frame) / C.bench;
      log('BENCH', { system: rom.system, maxFps: Math.round(fpsMax), maxSpeed: `${Math.round((fpsMax / 59.73) * 100)}%`, normalFps: Math.round(c.fps * 10) / 10 });
    }
    if (C.findBattle) {
      // a DS wild battle for the layout tests: from a save state, walk (moves of `walk`, then back and forth in the
      // grass) until the game's battle flag (addresses.json inBattle) is set, wait into the battle menu, save a state
      const F = C.findBattle;
      const emuMod = await import('/lib/emu.mjs');
      await emuMod.loadState(F.from);
      const flagOn = () => { const b = window.__emu.read(parseInt(F.addr, 16), 2); return !!b && (b[0] | (b[1] << 8)) >> 8 === 0x21; };
      const walk = async (dir, frames) => { window.__emu.hold([dir]); await window.__emu.step(frames); window.__emu.hold([]); await window.__emu.step(4); };
      for (const [dir, n] of F.walk || []) await walk(dir, n);
      let found = false;
      for (let i = 0; i < (F.tries || 200) && !found; i++) {
        await walk(i % 2 ? F.a || 'left' : F.b || 'right', F.step || 18);
        found = flagOn();
      }
      log('battle flag', found);
      if (found) {
        await window.__emu.step(F.settle || 700);
        log('battle state saved', await emuMod.saveState(F.save || 'battle'), 'flag still on', flagOn());
      }
      window.__emu.setSpeed(1);
      window.__emu.resume();
      await shot(`${C.prefix || ''}found`);
      log('DONE');
      return;
    }
    if (C.cheatTest) {
      // souldew 3.0 cheats (views/cheats.mjs): the run allows them, the game runs on (from a state), the menu's Cheats →
      // ×10 Rare Candies → Add, then +₽1,000 – each must read back from the game and land in the log
      const emuMod = await import('/lib/emu.mjs');
      if (C.cheatTest.from) log('state loaded', await emuMod.loadState(C.cheatTest.from));
      window.__emu.setSpeed(1);
      window.__emu.resume();
      const rulesNow = { ...(doc.get('rules') || {}), cheats: true, cheatSet: C.cheatTest.set || 'all' };
      doc.set('rules', rulesNow);
      const ok = await until(() => document.querySelector('[data-menu]') && window.__sdLiveView?.status === 'live', 30000);
      log('live', ok, window.__sdLiveView?.entry);
      await sleep(1500);
      const pick = async (sel, label) => {
        window.__sdLastCheat = null;
        document.querySelector('[data-menu]')?.click();
        await sleep(600);
        document.querySelector('[data-act="cheats"]')?.click();
        await sleep(700);
        if (label === 'candy') await shot(`${C.prefix || ''}cheats`);
        document.querySelector(sel)?.click();
        await sleep(500);
        if (label === 'candy') await shot(`${C.prefix || ''}cheats-confirm`);
        document.querySelector('[data-cheat-ok]')?.click();
        await until(() => window.__sdLastCheat, 15000);
        log('CHEAT', label, window.__sdLastCheat);
        await sleep(1200);
      };
      await pick('[data-cheat="rareCandy"]', 'candy');
      await pick('[data-cheat-money="1000"]', 'money');
      const feedCheats = Object.values(doc.scan('feed:')).filter((f) => f?.type === 'cheat').map((f) => f.text || f.msg?.key);
      log('log entries', feedCheats);
      await shot(`${C.prefix || ''}after`);
      log('DONE');
      return;
    }
    if (C.controlsTest) {
      // every on-screen button reaches the emulator (what the shell received), nothing overlaps, and the DS stylus
      // works on the big touch screen (focus, swapped) and on the lower screen with both screens
      await sleep(2500);
      const BITS = { b: 0, y: 1, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, a: 8, x: 9, l: 10, r: 11 };
      const fire = (el, type, x, y, id = 7) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'changedTouches', { value: [{ identifier: id, clientX: x, clientY: y }] });
        el.dispatchEvent(ev);
      };
      const check = async (label) => {
        const out = {};
        let ok = true;
        for (const el of document.querySelectorAll('[data-btn]')) {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          fire(document.elementFromPoint(x, y), 'touchstart', x, y);
          await sleep(120);
          const got = (await call('emu.stats')).buttons;
          fire(el, 'touchend', x, y);
          await sleep(80);
          const want = 1 << BITS[el.dataset.btn];
          out[el.dataset.btn] = got === want;
          ok = ok && got === want;
        }
        // overlaps between buttons (their visible boxes)
        const boxes = [...document.querySelectorAll('[data-btn], [data-dpad], [data-swap], .teampill, .float-btn')].map((e) => [e.dataset.btn || (e.dataset.dpad !== undefined ? 'dpad' : e.className.split(' ')[0]), e.getBoundingClientRect()]);
        const overlaps = [];
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const [na, a] = boxes[i], [nb, b] = boxes[j];
          const round = (n) => /^[abxy]$/.test(n);
          if (round(na) && round(nb)) {
            // the face buttons are circles: their boxes touch in the corners of the diamond, the buttons don't
            if (Math.hypot(a.left + a.width / 2 - b.left - b.width / 2, a.top + a.height / 2 - b.top - b.height / 2) < (a.width + b.width) / 2 - 1) overlaps.push(`${na}/${nb}`);
            continue;
          }
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(`${na}/${nb}`);
        }
        const sizes = Object.fromEntries([...document.querySelectorAll('[data-btn="l"], [data-btn="r"]')].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.btn, [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]]; }));
        log('CONTROLS', label, { ok: ok && !overlaps.length, buttons: out, overlaps, shoulders: sizes });
        return ok && !overlaps.length;
      };
      const stylus = async (sel, label) => {
        const el = document.querySelector(sel);
        if (!el) return log('STYLUS', label, 'no element', sel);
        const r = el.getBoundingClientRect();
        const x = r.left + r.width * 0.25, y = r.top + r.height * 0.75;
        fire(el, 'touchstart', x, y, 9);
        await sleep(150);
        const d = (await call('emu.stats')).touch;
        fire(el, 'touchend', x, y, 9);
        await sleep(150);
        const u = (await call('emu.stats')).touch;
        // x 25 % across → ≈ -0x4000; y 75 % down the lower screen → 87.5 % of both screens ≈ +0x5fff
        const ok = d[2] === 1 && Math.abs(d[0] + 0x4000) < 600 && Math.abs(d[1] - 0x5fff) < 600 && u[2] === 0;
        log('STYLUS', label, { down: d, up: u, ok });
      };
      let all = await check(rom.system === 'nds' ? 'focus' : 'portrait');
      if (rom.system === 'nds') {
        // focus: the touch screen below takes the stylus, swapped (big on top) too
        await stylus('[data-screen="bottom"]', 'focus, touch screen small');
        document.querySelector('[data-swap]')?.click();
        await sleep(800);
        await stylus('[data-screen="bottom"]', 'focus, touch screen big');
        document.querySelector('[data-swap]')?.click();
        await sleep(800);
        const store2 = await import('/lib/store.mjs');
        await store2.saveSettings({ dsLayout: 'both' });
        await sleep(1200);
        all = (await check('both screens')) && all;
        await stylus('[data-screen="bottom"]', 'both screens, lower screen');
        await shot(`${C.prefix || ''}both-setting`);
        await store2.saveSettings({ dsLayout: 'focus' });
        await sleep(1200);
        await turn(true);
        await sleep(2500);
        all = (await check('landscape')) && all;
        await turn(false);
        await sleep(2000);
        all = (await check('focus again')) && all;
      }
      log(all ? 'CONTROLS ALL OK' : 'CONTROLS FAILED SOMEWHERE');
      log('DONE');
      return;
    }
    if (C.morphDemo) {
      // the DS screens gliding (for a screen recording from outside): swap big/small, both screens, focus again
      const store2 = await import('/lib/store.mjs');
      if (C.holdSlot) await (await import('/lib/emu.mjs')).loadState(C.holdSlot);
      window.__emu.setSpeed(1);
      window.__emu.resume();
      await sleep(5000);
      log('MORPH start', { frames: (await call('emu.stats')).frame, at: Date.now() });
      log('MORPH swap');
      document.querySelector('[data-swap]')?.click();
      await sleep(1500);
      document.querySelector('[data-swap]')?.click();
      await sleep(1500);
      log('MORPH both');
      await store2.saveSettings({ dsLayout: 'both' });
      await sleep(1500);
      log('MORPH focus');
      await store2.saveSettings({ dsLayout: 'focus' });
      await sleep(1500);
      const z = await call('emu.stats');
      log('MORPH frames', { frames: z.frame });
      log('DONE');
      return;
    }
    if (C.audit) {
      // the layout audit (every phone size): the game in each state – overworld, a toast, the menu, a battle (a real
      // one from a save state, or the battle panel fed by the test hook), back, the tracker; DS swapped and both
      // screens; landscape with and without a battle. Logs every control's rectangle per state and what moved,
      // overlaps, leaves the screen or is smaller than 44 pt – the buttons must stay exactly where they are.
      const A = C.audit;
      const P = C.prefix || '';
      const emuMod = await import('/lib/emu.mjs');
      const store2 = await import('/lib/store.mjs');
      const R = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; };
      const grab = () => {
        const o = {};
        document.querySelectorAll('[data-btn]').forEach((e) => (o[`btn:${e.dataset.btn}`] = R(e)));
        document.querySelectorAll('[data-dpad]').forEach((e) => (o.dpad = R(e)));
        document.querySelectorAll('[data-ff]').forEach((e) => (o.ff = R(e)));
        document.querySelectorAll('[data-menu]').forEach((e) => (o.menu = R(e)));
        document.querySelectorAll('[data-swap]').forEach((e) => (o.swap = R(e)));
        document.querySelectorAll('[data-screen]').forEach((e) => (o[`screen:${e.dataset.screen}`] = R(e)));
        for (const [k, s] of [['battle', '.battle'], ['team', '.teamcard, .teamsheet'], ['slot', '.cardslot'], ['teampill', '.teampill'], ['landbar', '.landbar'], ['toast', '.itoast']]) {
          const e = document.querySelector(s);
          if (e) o[k] = R(e);
        }
        return o;
      };
      const CONTROL = (k) => k.startsWith('btn:') || k === 'dpad' || k === 'ff' || k === 'menu' || k === 'swap';
      const states = {};
      const problems = [];
      const record = (name) => {
        const o = grab();
        const W = innerWidth, H = innerHeight;
        states[name] = { land: W > H, o };
        for (const [k, r] of Object.entries(o)) {
          if (!CONTROL(k) && k !== 'team' && k !== 'teampill' && k !== 'landbar' && k !== 'battle') continue;
          if (r[0] < -0.5 || r[1] < -0.5 || r[0] + r[2] > W + 0.5 || r[1] + r[3] > H + 0.5) problems.push(`${name}: ${k} leaves the screen ${JSON.stringify(r)}`);
        }
        const keys = Object.keys(o);
        const hitAll = (a, b) => a[0] < b[0] + b[2] - 1 && b[0] < a[0] + a[2] - 1 && a[1] < b[1] + b[3] - 1 && b[1] < a[1] + a[3] - 1;
        for (const a of keys.filter(CONTROL)) for (const b of keys) {
          if (a === b || (CONTROL(b) && a > b)) continue;
          if (b === 'toast') continue;
          // (on a phone without a notch the DS's floating buttons sit over the top screen's corners, by design)
          if ((a === 'ff' || a === 'menu') && b.startsWith('screen:')) continue;
          if (/^btn:[abxy]$/.test(a) && /^btn:[abxy]$/.test(b)) {
            const ra = o[a], rb = o[b];
            if (Math.hypot(ra[0] + ra[2] / 2 - rb[0] - rb[2] / 2, ra[1] + ra[3] / 2 - rb[1] - rb[3] / 2) < (ra[2] + rb[2]) / 2 - 1) problems.push(`${name}: ${a} overlaps ${b}`);
            continue;
          }
          if (hitAll(o[a], o[b])) problems.push(`${name}: ${a} overlaps ${b}`);
        }
        // the card between picture and buttons: its content must fit (the battle panel goes compact rather than grow)
        const slot = document.querySelector('.cardslot');
        if (slot && slot.firstElementChild && slot.firstElementChild.offsetHeight > slot.clientHeight + 0.5) problems.push(`${name}: card content ${slot.firstElementChild.offsetHeight} pt in a ${slot.clientHeight} pt card`);
        const bat = document.querySelector('.battle');
        log('AUDIT STATE', name, { size: [W, H], density: bat ? (bat.classList.contains('compact') ? 'compact' : bat.querySelector('.matchups') ? 'full' : 'mid') : undefined, o });
      };
      const shotA = async (n) => shot(`${P}${n}`);
      const waitFor = (f, ms = 12000) => until(f, ms, 100);
      const fakeBattle = () => window.__sdPlayTest?.setView({ battle: { kind: 'trainer', enemy: { species: A.foe || 6, level: 36, hp: 71, maxHp: 112, types: [], status: 0 }, active: { index: 0 }, balls: 'ok' } });
      const endBattle = () => { window.__sdPlayTest?.setView({ battle: null, dsBattle: false }); window.__sdPlayTest?.setView(null); };
      const battleOn = async () => {
        if (A.battle) {
          await emuMod.loadState(A.battle);
          window.__emu.resume();
          const ok = await waitFor(() => document.querySelector('.battle') || document.querySelector('[data-battle-on]'), 10000);
          if (ok) return 'real';
          log('AUDIT real battle not shown – live view says', { status: window.__sdLiveView?.status, battle: window.__sdLiveView?.battle, dsBattle: window.__sdLiveView?.dsBattle });
        }
        if (rom.system === 'nds') {
          window.__sdPlayTest?.setView({ dsBattle: true });
          return (await waitFor(() => document.querySelector('[data-battle-on]'), 4000)) && 'fake';
        }
        fakeBattle();
        return (await waitFor(() => document.querySelector('.battle'), 4000)) && 'fake';
      };
      const battleOff = async () => {
        if (A.battle) {
          await emuMod.loadState(A.over);
          window.__emu.resume();
          endBattle();
          return waitFor(() => !document.querySelector('.battle') && !document.querySelector('[data-battle-on]'), 15000);
        }
        endBattle();
        return waitFor(() => !document.querySelector('.battle'), 4000);
      };
      if (A.over) await emuMod.loadState(A.over);
      window.__emu.setSpeed(1);
      window.__emu.resume();
      await sleep(A.settle || 4500);
      record('over');
      await shotA('over');
      window.__sdPlayTest?.notify({ kind: 'catch', species: A.foe || 6, title: 'Glurak gefangen', sub: 'Route 4 · erste Begegnung · selbst eingetragen' });
      await sleep(700);
      record('toast');
      await shotA('toast');
      document.querySelector('.itoast')?.click();
      document.querySelector('[data-menu]')?.click();
      await sleep(400);
      record('menu-open');
      await shotA('menu');
      document.querySelector('.scrim')?.click();
      await sleep(500);
      log('battle on', await battleOn());
      await sleep(1600);
      record('battle');
      await shotA('battle');
      log('battle off', await battleOff());
      await sleep(rom.system === 'nds' ? 2600 : 1200);
      record('over-again');
      document.querySelector('.teamcard, .teamsheet, .teampill, .landbar')?.click();
      await sleep(700);
      await shotA('tracker');
      document.querySelector('.tracker-body > button, [data-tracker-close]')?.click();
      await sleep(700);
      if (rom.system === 'nds') {
        const sw = document.querySelector('[data-swap]');
        sw?.click();
        await sleep(900);
        record('swapped');
        await shotA('swapped');
        sw?.click();
        await sleep(900);
        await store2.saveSettings({ dsLayout: 'both' });
        await sleep(1200);
        record('both-setting');
        await shotA('both');
        await store2.saveSettings({ dsLayout: 'focus' });
        await sleep(1200);
      }
      if (A.landscape !== false && document.querySelector('[data-menu]')) {
        await turn(true);
        await sleep(2600);
        if (innerWidth > innerHeight) {
          record('land');
          await shotA('landscape');
          log('land battle on', await battleOn());
          await sleep(1600);
          record('land-battle');
          await shotA('landscape-battle');
          log('land battle off', await battleOff());
          await sleep(1400);
          record('land-again');
          document.querySelector('[data-menu]')?.click();
          await sleep(400);
          await shotA('landscape-menu');
          document.querySelector('.scrim')?.click();
          await sleep(500);
          await turn(false);
          await sleep(2400);
          record('back-portrait');
        } else log('AUDIT no landscape for this system');
      }
      // what moved between states of the same orientation
      const moved = [];
      const names = Object.keys(states);
      for (const land of [false, true]) {
        const ns = names.filter((n) => states[n].land === land);
        const base = ns[0];
        if (!base) continue;
        for (const n of ns.slice(1)) for (const [k, r] of Object.entries(states[n].o)) {
          if (!CONTROL(k)) continue;
          const b = states[base].o[k];
          if (!b) { moved.push(`${n}: ${k} appears (not in ${base})`); continue; }
          const d = Math.max(...r.map((v, i) => Math.abs(v - b[i])));
          if (d > 0.6) moved.push(`${n}: ${k} ${JSON.stringify(b)} → ${JSON.stringify(r)}`);
        }
        for (const n of ns.slice(1)) for (const k of Object.keys(states[base].o)) if (CONTROL(k) && !states[n].o[k]) moved.push(`${n}: ${k} gone`);
      }
      log('AUDIT MOVED', moved.length ? moved : 'nothing moved');
      log('AUDIT PROBLEMS', problems.length ? [...new Set(problems)] : 'none');
      log('DONE');
      return;
    }
    if (C.layout) {
      // the immersive layout: the toast on arrival, the game alone, the menu, (DS) the small screen swapped, a battle
      // with both screens and back to focus, landscape – screenshots and the screens' rectangles in the log
      const L = C.layout;
      const P = C.prefix || '';
      const emuMod = await import('/lib/emu.mjs');
      const rects = () => [...document.querySelectorAll('[data-screen]')].map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.screen, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; });
      if (C.holdSlot) await emuMod.loadState(C.holdSlot);
      window.__emu.setSpeed(1);
      window.__emu.resume();
      if (await until(() => document.querySelector('.itoast'), 12000, 100)) {
        await sleep(300);
        log('SHOT', `${P}toast`);
        await sleep(1500);
        log('toast', document.querySelector('.itoast')?.textContent);
      }
      await sleep(4500);
      log('LAYOUT', { size: [innerWidth, innerHeight], screens: rects(), floats: [...document.querySelectorAll('.float-btn')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; }) });
      await shot(`${P}play`);
      document.querySelector('[data-menu]')?.click();
      await shot(`${P}menu`);
      document.querySelector('.scrim')?.click();
      await sleep(600);
      if (rom.system === 'nds') {
        document.querySelector('[data-swap]')?.click();
        await sleep(900);
        log('swapped', rects());
        await shot(`${P}swapped`);
        document.querySelector('[data-swap]')?.click();
        await sleep(900);
        if (L.battleSlot) {
          await emuMod.loadState(L.battleSlot);
          const t0 = Date.now();
          const stacked = await until(() => document.querySelector('[data-battle-on]'), 15000, 100);
          log('battle → both screens', { stacked, afterMs: Date.now() - t0, screens: rects() });
          await sleep(1200);
          await shot(`${P}battle`);
          if (L.backSlot) {
            await emuMod.loadState(L.backSlot);
            const t1 = Date.now();
            const focus = await until(() => !document.querySelector('[data-battle-on]'), 15000, 100);
            log('overworld → focus', { focus, afterMs: Date.now() - t1, screens: rects() });
            await sleep(1000);
          }
        }
        if (L.landscape) {
          await turn(true);
          await sleep(2500);
          log('landscape', rects());
          await shot(`${P}landscape`);
          document.querySelector('[data-menu]')?.click();
          await shot(`${P}landscape-menu`);
          document.querySelector('.scrim')?.click();
          await sleep(500);
          await turn(false);
          await sleep(2000);
        }
      }
      log('DONE');
      return;
    }
    if (C.rotateTest) {
      // the on-screen buttons after turning: a touch on A and on the D-pad (right) must reach the emulator (the buttons
      // the shell received) in every layout, several times back and forth
      await sleep(2500);
      const touch = async (sel, down, id = 7) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const x = sel.includes('dpad') ? r.left + r.width * 0.85 : r.left + r.width / 2, y = r.top + r.height / 2;
        const target = down ? document.elementFromPoint(x, y) : el;
        const ev = new Event(down ? 'touchstart' : 'touchend', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'changedTouches', { value: [{ identifier: id, clientX: x, clientY: y }] });
        target.dispatchEvent(ev);
        await sleep(150);
        return (await call('emu.stats')).buttons;
      };
      const check = async (label) => {
        const a = await touch('[data-btn="a"]', true);
        const a0 = await touch('[data-btn="a"]', false);
        const r = await touch('[data-dpad]', true);
        const r0 = await touch('[data-dpad]', false);
        const ok = a === 1 << 8 && a0 === 0 && r === 1 << 7 && r0 === 0;
        log('ROTATE', label, { landscape: innerWidth > innerHeight, size: [innerWidth, innerHeight], aDown: a, aUp: a0, rightDown: r, rightUp: r0, ok });
        return ok;
      };
      let all = await check('start');
      for (let i = 0; i < (C.rotateTest.times || 3); i++) {
        if (C.rotateTest.ds) {
          await turn(true);
          await sleep(2500);
          if (i === 0) await shot(`${C.prefix || ''}rot-landscape`);
          all = (await check(`landscape ${i + 1}`)) && all;
          await turn(false);
          await sleep(2500);
          all = (await check(`portrait ${i + 1}`)) && all;
        } else {
          // GB/GBA have no landscape: the shell is asked to turn anyway (as a turned phone would) and back
          await call('app.orientation', { mode: 'landscape' });
          await sleep(2000);
          await call('app.orientation', { mode: 'portrait' });
          await sleep(2000);
          all = (await check(`turned and back ${i + 1}`)) && all;
        }
      }
      log(all ? 'ROTATE ALL OK' : 'ROTATE FAILED SOMEWHERE');
      await shot(`${C.prefix || ''}rot-end`);
      log('DONE');
      return;
    }
    if (C.audioTest) {
      // turbo audio (run with SDT_AUDIO=silent: the sound path runs at volume 0, never audible): the level reaching the
      // speaker at 1×, then fast-forwarding in each mode, then at 1× again
      if (C.holdSlot) await (await import('/lib/emu.mjs')).loadState(C.holdSlot);
      window.__emu.setSpeed(1);
      window.__emu.resume();
      const level = async (ms) => {
        await call('emu.stats', { audio: true });
        await sleep(ms);
        const s = await call('emu.stats', { audio: true });
        return { rms: Math.round(s.audioLevel * 10000) / 10000, turboMusic: s.turboMusic };
      };
      await sleep((C.audioTest.record || 20) * 1000);
      log('AUDIO 1x', await level(3000));
      for (const mode of C.audioTest.modes || ['music', 'original', 'mute']) {
        await call('emu.turboAudio', { mode });
        window.__emu.setSpeed(C.audioTest.speed || 4);
        const a = await call('emu.stats');
        const l = await level(4000);
        const b = await call('emu.stats');
        log('AUDIO turbo', { mode, ...l, fps: Math.round((b.frame - a.frame) / 4.5) });
        window.__emu.setSpeed(1);
        log('AUDIO back at 1x', { mode, ...(await level(2500)) });
        if (mode === 'music') await sleep(8000); // (record a little again)
      }
      log('DONE');
      return;
    }
    if (C.hold) {
      // power measurements: (optionally from a save state) the game runs untouched at a fixed speed for `hold` seconds
      // while tests/power-ios.sh samples the processes from outside; logs the frame rate of every second
      if (C.holdSlot) log('state loaded', await (await import('/lib/emu.mjs')).loadState(C.holdSlot));
      window.__emu.setSpeed(C.holdSpeed || 1);
      window.__emu.resume();
      await sleep(C.holdWarm ?? 6000);
      // (experiments: code run in the page before the window, e.g. hiding the game picture)
      if (C.holdEval) await (0, eval)(C.holdEval);
      // what the page does meanwhile: DOM changes, CSS animations started, timers (the page should be quiet)
      let mutations = 0, anims = 0, timers = 0;
      const what = {};
      const mo = new MutationObserver((l) => {
        mutations += l.length;
        for (const m of l) {
          const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          const k = `${m.type}:${t?.tagName?.toLowerCase()}.${String(t?.className?.baseVal ?? t?.className ?? '').split(' ')[0]}${m.attributeName ? `@${m.attributeName}` : ''}`;
          what[k] = (what[k] || 0) + 1;
        }
      });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      const onAnim = () => anims++;
      document.addEventListener('animationstart', onAnim, true);
      const st0 = window.setTimeout, si0 = window.setInterval;
      window.setTimeout = (...x) => (timers++, st0(...x));
      const a = await call('emu.stats');
      log('HOLD START', { frame: a.frame });
      const per = [];
      let prev = a;
      for (let i = 0; i < C.hold; i++) {
        await sleep(1000);
        const s = await call('emu.stats');
        per.push(s.frame - prev.frame);
        prev = s;
      }
      const b = await call('emu.stats');
      mo.disconnect();
      document.removeEventListener('animationstart', onAnim, true);
      window.setTimeout = st0;
      void si0;
      log('HOLD END', { fps: Math.round(((b.frame - a.frame) / C.hold) * 10) / 10, presentedPerS: b.presented != null ? Math.round(((b.presented - a.presented) / C.hold) * 10) / 10 : 'n/a', notifiedPerS: b.notified != null ? Math.round(((b.notified - a.notified) / C.hold) * 10) / 10 : 'n/a', skippedPerS: b.skipped != null ? Math.round(((b.skipped - a.skipped) / C.hold) * 10) / 10 : 'n/a', perSecondMin: Math.min(...per), perSecondMax: Math.max(...per), pageMutationsPerS: Math.round((mutations / C.hold) * 10) / 10, cssAnimations: anims, setTimeoutsPerS: Math.round((timers / C.hold) * 10) / 10, mutated: Object.entries(what).sort((x, y) => y[1] - x[1]).slice(0, 6) });
      if (C.holdShot) await shot(C.holdShot);
      log('DONE');
      return;
    }
    if (C.ffTest) {
      // fast-forward: the play menu's speeds one after the other (the real buttons), frames counted at each, then back
      // to 1× – the game must keep running at every speed and after switching back
      if (C.holdSlot) await (await import('/lib/emu.mjs')).loadState(C.holdSlot);
      await sleep(3000);
      const pick = async (label) => {
        document.querySelector('[data-menu]')?.click();
        await sleep(500);
        const b = [...document.querySelectorAll('.seg button')].find((x) => x.textContent.trim() === label);
        if (!b) throw new Error(`no speed button ${label}`);
        b.click();
        await sleep(300);
      };
      for (const label of C.ffTest) {
        await pick(label);
        const a = await call('emu.stats');
        // meanwhile: how responsive the page and the shell stay (timer lag, a bridge call's round trip)
        const lag = [], rtt = [];
        const until0 = Date.now() + (C.ffSeconds || 4) * 1000;
        while (Date.now() < until0) {
          const t0 = performance.now();
          await sleep(50);
          lag.push(performance.now() - t0 - 50);
          const t1 = performance.now();
          await call('emu.stats');
          rtt.push(performance.now() - t1);
        }
        const b = await call('emu.stats');
        const fps = (b.frame - a.frame) / ((C.ffSeconds || 4) + 0);
        const mx = (v) => Math.round(Math.max(...v));
        const av = (v) => Math.round(v.reduce((x, y) => x + y, 0) / v.length);
        log('FF', { label, fps: Math.round(fps), speed: `${Math.round((fps / 59.73) * 100)}%`, hostSpeed: Math.round(b.speed * 100) / 100, tag: document.querySelector('.speed-tag')?.textContent || '', lagAvg: av(lag), lagMax: mx(lag), rttAvg: av(rtt), rttMax: mx(rtt) });
        if (C.shots !== false) await shot(`${C.prefix || ''}ff-${label.replace(/[^A-Za-z0-9]/g, '')}`);
      }
      log('DONE');
      return;
    }
    if (C.phase === 'resume') {
      // persistence: the game comes back from its battery save / automatic state, the tracker data from the store
      if (C.bootSteps) {
        // from power-on with the battery save only (the automatic state left aside): the game's own CONTINUE
        const { PAGE_HELPER } = await import('/test/page.mjs');
        (0, eval)(PAGE_HELPER);
        window.__emu.pause();
        await call('emu.reset');
        const out = await window.__rm.run({ plan: { steps: C.bootSteps, header: { platform: rom.system, code: rom.code, title: rom.title } }, romSrc: `rom:${rom.id}`, timeoutMs: 300000 });
        log('boot from battery save', out.log.filter((x) => x.do === 'check').map((x) => ({ party: x.team?.party?.map((m) => [m.name, m.level]), place: x.place?.shown })));
        window.__emu.setSpeed(1);
        window.__emu.resume();
      }
      await sleep(4000);
      const encs = Object.entries(doc.scan('enc:')).map(([k, v]) => ({ k, species: v.species, outcome: v.outcome }));
      log('resume: encounters in the run', encs, 'live party', (run.live(doc, 'p1')?.party || []).map((m) => [m.species, m.level]));
      await sleep(4000);
      log('resume: live read now', window.__lastView || null);
      await shot(`${C.prefix || ''}resume`);
      log('DONE');
      return;
    }
    if (C.plan) {
      const plan = await fetch(`/test/plans/${C.plan}.json`).then((r) => r.json());
      plan.header = { platform: rom.system, code: rom.code, title: rom.title };
      plan.gameId = rom.gameId;
      const { PAGE_HELPER } = await import('/test/page.mjs');
      (0, eval)(C.slack != null ? PAGE_HELPER.replace(/gba: 4/, `gba: ${C.slack}`) : PAGE_HELPER);
      window.__emu.pause();
      if (C.loadSlot) {
        // (exploring: continue from a save state instead of power-on)
        await (await import('/lib/emu.mjs')).loadState(C.loadSlot);
        plan.steps = C.customSteps || [];
      } else {
        // the plans start at power-on
        await call('emu.reset');
        await window.__emu.step(1 + (C.offset || 0));
        if (C.stepsTo) plan.steps = plan.steps.slice(0, C.stepsTo);
      }
      const cut = C.split ? plan.steps.findIndex((s) => s.do === 'check' && s.name === C.split) : -1;
      const parts = cut >= 0 ? [plan.steps.slice(0, cut + 1), plan.steps.slice(cut + 1)] : [plan.steps];
      const t0 = Date.now();
      for (let i = 0; i < parts.length; i++) {
        const out = await window.__rm.run({ plan: { ...plan, steps: parts[i] }, romSrc: `rom:${rom.id}`, timeoutMs: C.timeoutMs || 1800000 });
        const fails = out.log.filter((s) => s.ok === false && s.required !== false);
        log(`plan part ${i + 1}/${parts.length}: ${out.log.length} steps, ${out.frames} frames, ${Math.round(out.ms / 1000)} s, fps ${Math.round(out.frames / (out.ms / 1000))}`, fails.length ? { fails } : 'ok');
        if (C.verbose) for (const s of out.log) log('step', { do: s.do, note: s.note, ok: s.ok, pos: s.pos, frames: s.frames, to: s.to, skipped: s.skipped, value: s.value, name: s.name });
        for (const s of out.log.filter((x) => x.do === 'check')) log('check', s.name, { place: s.place?.shown, party: s.team?.party?.map((m) => [m.name, m.level]), battle: s.team?.battle, run: s.run?.encounters });
        if (i === 0 && parts.length > 1) {
          // (a save state in the middle of the split – e.g. a DS battle for the layout screenshots)
          if (C.splitSlot) log('split state saved', await (await import('/lib/emu.mjs')).saveState(C.splitSlot));
          window.__emu.resume();
          window.__emu.setSpeed(1);
          await sleep(2500);
          await shot(`${C.prefix || ''}battle`);
        }
      }
      if (C.saveSlot) log('state saved', await (await import('/lib/emu.mjs')).saveState(C.saveSlot));
      if (C.shotNow) await shot(C.shotNow);
      window.__emu.setSpeed(1);
      window.__emu.resume();
      log(`plan total ${Math.round((Date.now() - t0) / 1000)} s`);
    }
    await sleep(3000);
    const encs = Object.entries(doc.scan('enc:')).map(([k, v]) => ({ area: run.areaName(doc, manifest, k.split(':')[1]), species: data.speciesName(v.species), outcome: v.outcome, auto: v.auto }));
    log('run encounters', encs, 'cap', run.levelCap(doc, manifest, 'p1'), 'badges', run.live(doc, 'p1')?.badges);
    if (C.save) {
      // an in-game save with the game's own menu (steps like the plans'), then the battery save must reach the disk
      const before = (await call('emu.stats')).sramSeq;
      const { PAGE_HELPER } = await import('/test/page.mjs');
      if (!window.__rm) (0, eval)(PAGE_HELPER);
      await window.__rm.run({ plan: { steps: C.save, header: { platform: rom.system, code: rom.code, title: rom.title } }, romSrc: `rom:${rom.id}`, timeoutMs: 300000 });
      window.__emu.setSpeed(1);
      window.__emu.resume();
      await until(async () => (await call('emu.stats')).sramSeq > before, 20000);
      log('in-game save written', { before, after: (await call('emu.stats')).sramSeq });
    }
    await shot(`${C.prefix || ''}play`);
    if (C.shots !== false) {
      document.querySelector('.teamcard, .teamsheet, .teampill, .landbar')?.click();
      await sleep(600);
      await shot(`${C.prefix || ''}tracker-live`);
      // (3.0: a team member's details – moves, stats block, "Copy for damage calc")
      const monc = document.querySelector('button.monc');
      if (monc) {
        monc.click();
        await sleep(600);
        await shot(`${C.prefix || ''}tracker-mon`);
        document.querySelector('.scrim')?.click();
        await sleep(400);
      }
      for (const [i, tab] of ['routes', 'grave', 'stats'].entries()) {
        document.querySelectorAll('.tracker .seg button')[i + 1]?.click();
        await shot(`${C.prefix || ''}tracker-${tab}`);
      }
      document.querySelector('.tracker-body > button')?.click();
      await sleep(500);
      document.querySelector('[data-menu]')?.click();
      await shot(`${C.prefix || ''}menu`);
      document.querySelector('.scrim')?.click();
      if (C.landscape) {
        await turn(true);
        await sleep(2500);
        await shot(`${C.prefix || ''}landscape`);
        await turn(false);
        await sleep(2000);
      }
    }
    // leave the game (flushes the battery save, writes the automatic state)
    if (C.leave !== false) {
      window.__sdNavigate({ name: 'runs' });
      await sleep(4000);
      await shot(`${C.prefix || ''}runs-after`);
    }
    log('DONE');
  } catch (e) {
    log('FAILED', String(e?.message || e), String(e?.stack || ''));
  }
})();
