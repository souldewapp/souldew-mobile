#!/usr/bin/env node
// The admin calls the parity tests make against the LOCAL service of tests/plus-local.mjs (its throwaway admin key):
//   node tests/plus-admin.mjs <scratch> grant <user id> <supporter|plus|patron> [days]
//   node tests/plus-admin.mjs <scratch> revoke <grant id>
//   node tests/plus-admin.mjs <scratch> reports            (open reports – did the app's report arrive?)
//   node tests/plus-admin.mjs <scratch> user <user id>      (the moderation view – after a deletion: 404)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [scratch, cmd, ...args] = process.argv.slice(2);
const key = readFileSync(join(scratch, 'admin.key'), 'utf8').trim();
const { base } = JSON.parse(readFileSync(join(scratch, 'plus.json'), 'utf8'));
if (!/^http:\/\/127\.0\.0\.1:/.test(base)) throw new Error('only the local test service');
export async function admin(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'X-Admin-Key': key }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
if (cmd && !process.env.PLUS_ADMIN_LIB) {
  let r;
  if (cmd === 'grant') r = await admin('POST', '/v1/admin/grants', { user_id: args[0], tier: args[1], days: Number(args[2] || 30), reason: 'parity test' });
  else if (cmd === 'revoke') r = await admin('DELETE', `/v1/admin/grants/${args[0]}`);
  else if (cmd === 'reports') r = await admin('GET', '/v1/admin/reports?status=open');
  else if (cmd === 'user') r = await admin('GET', `/v1/admin/users/${args[0]}`);
  console.log(JSON.stringify(r));
}
