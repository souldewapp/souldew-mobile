#!/usr/bin/env node
// A local souldew accounts service for the app's account tests – never the production one. A copy of the service's
// source (souldew-accounts) in a scratch folder, fresh keys made just for this run (nothing read from a production setup:
// no .dev.vars, no production keys), a local D1 there, the dev-only fake Discord (DEV_FAKE_DISCORD – the Worker
// refuses it unless PUBLIC_URL is this computer) and `wrangler dev` on 127.0.0.1:8788. No ADMIN_KEY: admin routes stay
// closed. Runs until stopped (Ctrl-C / SIGTERM).
//
//   ACC=<accounts service checkout> node tests/accounts-local.mjs [<scratch folder>]     → prints "READY http://127.0.0.1:8788"
// The BMC webhook secret of this run is written to <scratch>/bmc.secret (mode 600) for the tier test.
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { homedir } from 'node:os';

const ACC = resolve(process.env.ACC || join(homedir(), 'souldew-accounts'));
const scratch = resolve(process.argv[2] || join(process.cwd(), 'build', 'accounts-local'));
const PORT = 8788;
const PUBLIC = `http://127.0.0.1:${PORT}`;
if (!existsSync(join(ACC, 'src', 'index.ts'))) {
  console.error(`not the accounts service: ${ACC}`);
  process.exit(2);
}
rmSync(scratch, { recursive: true, force: true });
const app = join(scratch, 'service');
mkdirSync(app, { recursive: true });
for (const f of ['src', 'migrations', 'package.json', 'tsconfig.json', 'wrangler.toml']) cpSync(join(ACC, f), join(app, f), { recursive: true });
symlinkSync(join(ACC, 'node_modules'), join(app, 'node_modules'));

const { generateEd25519, generateSecret } = await import(pathToFileURL(join(ACC, 'tools', 'keygen.mjs')).href);
const bmc = generateSecret();
const vars = {
  PUBLIC_URL: PUBLIC, DEV_FAKE_DISCORD: '1', DISCORD_CLIENT_ID: 'fake-client-id', DISCORD_CLIENT_SECRET: `fake-${generateSecret()}`,
  SESSION_SIGNING_KEY: JSON.stringify(generateEd25519().jwk), ENTITLEMENT_SIGNING_KEY: JSON.stringify(generateEd25519().jwk),
  PACK_MASTER_KEY: generateSecret(), EMAIL_HASH_KEY: generateSecret(), BMC_WEBHOOK_SECRET: bmc,
};
writeFileSync(join(scratch, 'dev.env'), Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n', { mode: 0o600 });
writeFileSync(join(scratch, 'bmc.secret'), bmc, { mode: 0o600 });

const wrangler = join(app, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
const state = join(scratch, 'state');
execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'souldew-accounts', '--local', '--persist-to', state], { cwd: app, env, stdio: ['ignore', 'ignore', 'inherit'] });
const wr = spawn(process.execPath, [wrangler, 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--env-file', join(scratch, 'dev.env'), '--persist-to', state,
  '--infer-origin-from-routes=false', '--show-interactive-dev-session=false', '--log-level', 'warn'], { cwd: app, env, stdio: ['ignore', 'inherit', 'inherit'] });
const stop = () => {
  try { wr.kill('SIGTERM'); } catch { /* gone */ }
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
wr.on('exit', (c) => process.exit(c ?? 1));
for (let i = 0; i < 180; i++) {
  const ok = await fetch(`${PUBLIC}/health`).then((r) => r.ok, () => false);
  if (ok) {
    console.log(`READY ${PUBLIC}`);
    break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
