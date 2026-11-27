// BLZ ("bottom LZ", CUE 2011) compression of DS code (arm9.bin, overlays) – a line-by-line port of UPR 4.6.1's
// cuecompressors/BLZCoder.java BLZ_EncodePub (non-GARC path) to typed arrays. UPR's Java version runs ~10× slower
// under TeaVM (every array access checked); the output is byte for byte the same (checked through the whole-ROM
// checksums of randomizer/test/compare.mjs). GPL-3.0 like UPR.
const BLZ_SHIFT = 1;
const BLZ_MASK = 0x80;
const BLZ_THRESHOLD = 2;
const BLZ_N = 0x1002;
const BLZ_F = 0x12;
const BLZ_MAXIM = 0x01400000;
const BLZ_BEST = 1;

function invert(buffer, offset, length) {
  let bottom = offset + length - 1;
  while (offset < bottom) {
    const ch = buffer[offset];
    buffer[offset++] = buffer[bottom];
    buffer[bottom--] = ch;
  }
}

// SEARCH(p, raw_buffer, raw, raw_end) → [l, p]
function search(p, rb, raw, rawEnd, out) {
  let l = BLZ_THRESHOLD;
  const max = raw >= BLZ_N ? BLZ_N : raw;
  for (let pos = 3; pos <= max; pos++) {
    let len;
    for (len = 0; len < BLZ_F; len++) {
      if (raw + len === rawEnd) break;
      if (len >= pos) break;
      if (rb[raw + len] !== rb[raw + len - pos]) break;
    }
    if (len > l) {
      p = pos;
      if ((l = len) === BLZ_F) break;
    }
  }
  out[0] = l;
  out[1] = p;
}

function writeUnsigned(buffer, offset, value) {
  buffer[offset] = value & 0xff;
  buffer[offset + 1] = (value >> 8) & 0xff;
  buffer[offset + 2] = (value >> 16) & 0xff;
  buffer[offset + 3] = (value >> 24) & 0x7f;
}

/** BLZ_EncodePub(data, arm9, best, ref) for ref != "GARC": Int8Array → Int8Array. */
export function blzEncode(data, arm9, bestMode) {
  const best = bestMode ? BLZ_BEST : 0;
  const rawLen = data.length;
  const rb = new Int32Array(rawLen + 3);
  for (let i = 0; i < rawLen; i++) rb[i] = data[i] & 0xff;

  let pakLen = rawLen + (((rawLen + 7) / 8) | 0) + 11;
  let pb = new Int32Array(pakLen);
  let pakTmp = 0;
  let rawTmp = rawLen;
  let rawNew = rawLen;
  if (arm9) rawNew -= 0x4000;

  invert(rb, 0, rawLen);
  let pak = 0;
  let raw = 0;
  let rawEnd = rawNew;
  let mask = 0;
  let flg = 0;
  let lenBest;
  let posBest = 0;
  let lenNext;
  let posNext = 0;
  let lenPost;
  let posPost = 0;
  const sr = [0, 0];
  while (raw < rawEnd) {
    if ((mask = mask >>> BLZ_SHIFT) === 0) {
      pb[(flg = pak++)] = 0;
      mask = BLZ_MASK;
    }
    search(posBest, rb, raw, rawEnd, sr);
    lenBest = sr[0];
    posBest = sr[1];
    if (best === BLZ_BEST) {
      if (lenBest > BLZ_THRESHOLD) {
        if (raw + lenBest < rawEnd) {
          raw += lenBest;
          search(posNext, rb, raw, rawEnd, sr);
          lenNext = sr[0];
          posNext = sr[1];
          raw -= lenBest - 1;
          search(posPost, rb, raw, rawEnd, sr);
          lenPost = sr[0];
          posPost = sr[1];
          raw--;
          if (lenNext <= BLZ_THRESHOLD) lenNext = 1;
          if (lenPost <= BLZ_THRESHOLD) lenPost = 1;
          if (lenBest + lenNext <= 1 + lenPost) lenBest = 1;
        }
      }
    }
    pb[flg] = pb[flg] << 1;
    if (lenBest > BLZ_THRESHOLD) {
      raw += lenBest;
      pb[flg] |= 1;
      pb[pak++] = ((lenBest - (BLZ_THRESHOLD + 1)) << 4) | ((posBest - 3) >>> 8);
      pb[pak++] = (posBest - 3) & 0xff;
    } else {
      pb[pak++] = rb[raw++];
    }
    if (pak + rawLen - raw < pakTmp + rawTmp) {
      pakTmp = pak;
      rawTmp = rawLen - raw;
    }
  }
  while (mask > 0 && mask !== 1) {
    mask = mask >>> BLZ_SHIFT;
    pb[flg] = pb[flg] << 1;
  }
  pakLen = pak;
  invert(rb, 0, rawLen);
  invert(pb, 0, pakLen);

  if (pakTmp === 0 || rawLen + 4 < ((pakTmp + rawTmp + 3) & 0xfffffffc) + 8) {
    // (UPR's Java loops forever here – it never happens for real DS code; fail loudly instead)
    throw new Error('BLZ: data does not compress');
  }
  const tmp = new Int32Array(rawTmp + pakTmp + 11);
  for (let len = 0; len < rawTmp; len++) tmp[len] = rb[len];
  for (let len = 0; len < pakTmp; len++) tmp[rawTmp + len] = pb[len + pakLen - pakTmp];
  pb = tmp;
  pak = rawTmp + pakTmp;
  const encLen = pakTmp;
  let hdrLen = 8;
  const incLen = rawLen - pakTmp - rawTmp;
  while ((pak & 3) > 0) {
    pb[pak++] = 0xff;
    hdrLen++;
  }
  writeUnsigned(pb, pak, encLen + hdrLen);
  pak += 3;
  pb[pak++] = hdrLen;
  writeUnsigned(pb, pak, incLen - hdrLen);
  pak += 4;
  const newLen = pak;
  if (!(newLen < BLZ_MAXIM + 1)) return null;
  const out = new Int8Array(newLen);
  for (let i = 0; i < newLen; i++) out[i] = pb[i];
  return out;
}
