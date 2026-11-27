// The desktop's launch stage (views/launchstage.mjs, synced) takes the cartridge label's picture from the desktop's
// library view; on the phone the bundled catalog cover (lib/covers.mjs), so this is only the name it imports.
import { catalogCover } from '../lib/covers.mjs';

export function coverOf(library, { gameId, rom } = {}) {
  return catalogCover(rom || (gameId ? { gameId, exact: true } : null));
}
