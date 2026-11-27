// The browser's part of a sign-in against a LOCAL accounts service with the fake Discord (tests/accounts-local.mjs):
// start page → fake Discord → callback → the service's confirmation → the URL of the app's loopback (not followed).
const PUBLIC = 'http://127.0.0.1:8788';

export async function browse(startUrl, who) {
  const jar = new Map();
  const req = async (url, opts = {}) => {
    const r = await fetch(url, { ...opts, redirect: 'manual', headers: { ...(opts.headers || {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of r.headers.getSetCookie?.() || []) {
      const kv = c.split(';')[0];
      const i = kv.indexOf('=');
      jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
    }
    return r;
  };
  const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: PUBLIC, 'sec-fetch-site': 'same-origin' }, body: new URLSearchParams(o).toString() });
  let r = await req(startUrl);
  const fake = r.headers.get('location');
  if (r.status !== 302 || !fake) throw new Error(`start: ${r.status} ${await r.text()}`);
  const state = new URL(fake, PUBLIC).searchParams.get('state');
  r = await req(`${PUBLIC}/dev/fake-discord/authorize`, form({ state, id: who.id, username: who.username, global_name: who.name, action: 'authorize' }));
  const cb = r.headers.get('location');
  r = await req(cb);
  // (a refused link – discord_in_use, discord_already_linked – goes straight back to the app's loopback)
  const direct = r.headers.get('location');
  if (r.status === 302 && direct?.startsWith('http://127.0.0.1:') && !direct.startsWith(PUBLIC)) return direct;
  const page = await r.text();
  const token = /name="token" value="([^"]+)"/.exec(page)?.[1];
  if (!token) throw new Error(`confirmation page: ${r.status} ${page.slice(0, 200)}`);
  r = await req(`${PUBLIC}/auth/discord/confirm`, form({ token, action: 'continue' }));
  const back = r.headers.get('location');
  if (r.status !== 302 || !back?.startsWith('http://127.0.0.1:')) throw new Error(`confirm: ${r.status} ${back}`);
  return back;
}

