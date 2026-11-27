// The randomizer's Web Worker: Universal Pokemon Randomizer ZX 4.6.1 + the souldew bridge, compiled to JavaScript
// with TeaVM (upr.js, built by randomizer/), off the page's thread so the app stays responsive. The original ROM is
// read in ranges with synchronous requests to the shell (/_n/romrange) – allowed in a worker, and a 512 MB DS ROM
// never has to fit into memory. Messages:
//   {id, cmd: 'info', romId, ext, size}                      → {id, ok, info}
//   {id, cmd: 'randomize', romId, ext, size, settings, seed}  → {id, phase} …, then {id, ok, result, output}
// output = {size, segments: [{dst, data: Uint8Array} | {dst, src, len}]}: applied in order onto an empty file
// (the shell does that: rando.begin/write/end).
import * as upr from './upr.js';
import { blzEncode } from './blz.js';

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      const res = await fetch(new URL('./upr-res.bin', import.meta.url));
      upr.loadResources(new Int8Array(await res.arrayBuffer()));
      upr.setBlz(blzEncode);
    })();
  }
  return ready;
}

function romSource(romId, size) {
  return {
    size,
    read(pos, len) {
      const x = new XMLHttpRequest();
      x.open('GET', `/_n/romrange?id=${encodeURIComponent(romId)}&off=${pos}&len=${len}`, false);
      x.responseType = 'arraybuffer';
      x.send();
      if (x.status !== 200 || !x.response || x.response.byteLength !== len) throw new Error(`ROM read failed at ${pos} (+${len}): ${x.status}`);
      return new Int8Array(x.response);
    },
  };
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    await init();
    const src = romSource(m.romId, m.size);
    if (m.cmd === 'info') {
      const info = JSON.parse(upr.info(src, m.ext));
      self.postMessage({ id: m.id, ok: !info.error, info, error: info.error || null });
    } else if (m.cmd === 'randomize') {
      const t0 = Date.now();
      const result = JSON.parse(upr.randomize(src, m.ext, m.settings, String(m.seed), (phase) => self.postMessage({ id: m.id, phase, ms: Date.now() - t0 })));
      if (result.error) {
        self.postMessage({ id: m.id, ok: false, error: result.error, result });
        return;
      }
      const out = upr.takeOutput();
      // copies of the bytes (the Java arrays behind them stay in the worker), transferred without another copy
      const segments = [];
      const transfer = [];
      for (const s of out.segments) {
        if (s.data) {
          const u8 = new Uint8Array(s.data.length);
          u8.set(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.length));
          segments.push({ dst: s.dst, data: u8 });
          transfer.push(u8.buffer);
        } else segments.push({ dst: s.dst, src: s.src, len: s.len });
      }
      result.ms = Date.now() - t0;
      self.postMessage({ id: m.id, ok: true, result, output: { size: out.size, segments } }, transfer);
    } else {
      self.postMessage({ id: m.id, ok: false, error: `unknown command ${m.cmd}` });
    }
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
