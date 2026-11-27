// The project's public addresses for the phone (shared/links.mjs, as on the desktop) – without the Buy Me a Coffee
// pages: the iPhone app shows no purchase links (App Store rule 3.1.1; how souldew+ is sold on iOS is still open), so
// nothing that links there can be reached from the phone, not even by a synced desktop module (lib/cosmetics/plus.mjs).
import { LINKS as ALL } from '/shared/links.mjs';

const { coffee, membership, ...rest } = ALL;
export const LINKS = Object.freeze(rest);
