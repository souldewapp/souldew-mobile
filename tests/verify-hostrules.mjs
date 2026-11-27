// Checks a phone-signed rules value with the desktop's own verifier (shared/hostrules.mjs verifyHostRules, Node's
// WebCrypto): node tests/verify-hostrules.mjs <desktop checkout> '<SIGNED json from tests/hostrules30.js>'
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const [desk, json] = process.argv.slice(2);
const { verifyHostRules } = await import(pathToFileURL(join(desk, 'shared', 'hostrules.mjs')).href);
const { id, key, v, t } = JSON.parse(json);
const ok = await verifyHostRules(id, key, v, t);
const forged = await verifyHostRules(id, key, { ...v, lives: 3 }, t);
console.log(`desktop verifier: phone's signature ${ok ? 'valid' : 'INVALID'}, changed value ${forged ? 'ACCEPTED' : 'refused'}`);
process.exit(ok && !forged ? 0 : 1);
