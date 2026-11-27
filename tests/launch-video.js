// The 3D launch on its own, for a screen recording (tests/launch-video.sh): the stage of views/looks.mjs GameLaunch over
// an empty page, its last frame landing on a stand-in of the play view's GBA screen (393 × 262 under the Dynamic Island,
// as the play view lays it out). "Your colours" – the look every Supporter and souldew+ account plays.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const { html, render } = await import('/vendor/htm-preact.mjs');
    const { GameLaunch } = await import('/views/looks.mjs');
    const lt = await import('/views/launchstage.mjs');
    const store = await import('/lib/store.mjs');
    const motion = await import('/lib/cosmetics/motion.mjs');
    while (!store.state.ready) await sleep(200);
    await sleep(2500);
    const sys = new URLSearchParams(location.search).get('sys') || window.__LV_SYS || 'gba';
    for (const [pace, reduced] of [['full', false], ['quick', false], ['full', true]]) {
      await store.saveSettings({ launchPace: pace, launchAnimation: 'your-colours' });
      motion.setReducedMotion(reduced);
      const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 59;
      const scr = document.createElement('div');
      scr.dataset.screen = 'main';
      scr.style.cssText = `position:fixed;left:0;top:${sat}px;width:${innerWidth}px;height:${Math.round(innerWidth * 2 / 3)}px;background:#9bbc0f;z-index:1`;
      document.body.appendChild(scr);
      const host = document.createElement('div');
      document.body.appendChild(host);
      log('LAUNCH START', pace, reduced);
      await new Promise((done) => render(html`<${GameLaunch} rom=${null} system=${sys} ready=${true} onDone=${done} />`, host));
      log('LAUNCH END', pace, reduced, JSON.stringify(lt.launchStats.last));
      render(null, host);
      host.remove();
      await sleep(1500);
      scr.remove();
      await sleep(800);
    }
    motion.setReducedMotion(null);
    log('DONE');
  } catch (e) {
    log('FAILED', String(e?.stack || e));
  }
})();
0;
