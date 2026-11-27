// souldew+ as an in-app purchase on the iPhone (ios/Sources/PlusStore.swift – StoreKit 2): the products with Apple's prices,
// buying (bound to the signed-in souldew account), restoring, Apple's own "manage subscription" sheet. A verified
// purchase goes to the accounts service from the shell; the looks then follow the signed entitlement as always
// (lib/account.mjs refreshEntitlement → the pack). No other way to buy is named anywhere on iOS.
import { call, on, platform } from './native.mjs';
import { refreshEntitlement, reload } from './account.mjs';
import { refreshPack } from './cosmetics/index.mjs';

export const iapAvailable = platform === 'ios';

let cache = null;
/** → [{ id, name, description, price, period: { unit, value }, intro?, active }] (StoreKit's words and prices). */
export async function products(force = false) {
  if (!iapAvailable) return [];
  if (!cache || force) cache = await call('store.products').catch(() => []);
  return cache || [];
}

/** Buy → { status: 'purchased' | 'pending' | 'cancelled' | 'failed', handedOff, error? }; afterwards the entitlement is re-read. */
export async function purchase(id) {
  const r = await call('store.purchase', { id }).catch((e) => ({ status: 'failed', error: e.message }));
  if (r?.status === 'purchased') await settle();
  cache = null;
  return r;
}
export async function restore() {
  const r = await call('store.restore').catch(() => ({ ok: false }));
  await settle();
  cache = null;
  return r;
}
export const manage = () => call('store.manage').catch(() => false);

/** The service has the transaction: read the entitlement (a few times – a replica may lag a moment), then the pack. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    const e = await refreshEntitlement();
    if (e?.tier === 'plus' || e?.tier === 'patron') break;
    await new Promise((r) => setTimeout(r, 1200));
  }
  await reload();
  refreshPack();
}

// renewals, refunds, a purchase on another device – the shell handed it over: read the entitlement again
if (iapAvailable) on('store', (e) => { if (e?.kind === 'handed-off' || e?.kind === 'updated') settle(); });
