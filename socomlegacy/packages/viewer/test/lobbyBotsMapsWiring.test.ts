import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * DGR A3 (product track, an adaptation; MISSION OT.R137): the page tells GAME LOBBY which maps' respawn games may offer
 * BOTS from the room's own list, `match/src/botGates.ts` `BOT_MAPS` (so Desert Glory, MP6, with it) -- the ui package's
 * `GameLobbyCommandsOptions.botMissionAlso`, wired where the page makes its `GameLobbyCommands` (`gameLobbyHost.ts`).
 * A source pin: the page's own mount is not run here. Written blind (no run on the hub).
 */
describe('DGR A3: the page wires GAME LOBBY\'s BOTS maps to BOT_MAPS', () => {
  it('gameLobbyHost.ts imports BOT_MAPS and hands botMissionAlso its test', () => {
    const src = readFileSync(new URL('../src/gameLobbyHost.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/import \{ BOT_MAPS \} from '\.\.\/\.\.\/match\/src\/botGates';/);
    expect(src).toMatch(/botMissionAlso: \(n: number\) => BOT_MAPS\.includes\(`MP\$\{n\}`\)/);
  });
});
