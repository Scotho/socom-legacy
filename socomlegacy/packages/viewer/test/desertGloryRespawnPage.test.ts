import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tacticalAllowed } from '../src/communications';
import { EXTRACT_CAPTION_READING, gameCaption, roomModeName } from '../src/hudLayout';
import { MAP_TABLE } from '@s2u/archive/mapNames';
import { ownerRespawnRoom, RESPAWN_EVERY_MAP_ADAPTATION } from '../src/net/rules';
import type { StreamPlay } from '../src/audio';
import { RoundAudio, type RoundAudioOut } from '../src/roundAudio';
import type { RoundCues } from '../src/roundCues';

/**
 * DGR A2 (MISSION OT.R137, the owner's intentional divergence; `DESERT_GLORY_RESPAWN_ADAPTATION`): the page in a respawn
 * room on Desert Glory (MP6). The room tells it game type 5 (`Room.playedType`), so what the page keys on the game type
 * is SUPPRESSION's: no EXTRACT caption (the room's type names it, `roomModeName`), no PROTECT TARGET (`tacticalAllowed`,
 * `FUN_0022fa90`: types 3-4 only). MP6's script has no `start2` (`introRespawn: null`, `test/golden/round-cues.json`) and
 * its `start` is EXTRACTION's: no intro is invented and none is played (`ownerRespawnRoom`), nor `start`'s hostage
 * objective lines (`netPage.ts` `roundBanner`). The cues below are a test's, by hand; the sound names are not the disc's.
 */
const MP6: RoundCues = {
  map: 'MP6',
  intro: { 0: [{ wait: 5 }, { sound: 'TEST_CLASSIC_INTRO', slot: true }], 8: [{ wait: 5 }, { sound: 'TEST_CLASSIC_INTRO', slot: true }] },
  introRespawn: null,
  elimination: { seal: {}, terrorist: {} },
  timeExpired: [], objective: {},
};

function players(): RoundAudioOut & { calls: string[] } {
  const p = {
    calls: [] as string[],
    voice: (name: string): StreamPlay => { p.calls.push(`voice ${name}`); return 'played'; },
    music: (name: string): StreamPlay => { p.calls.push(`music ${name}`); return 'played'; },
    stopMusic: (): void => { p.calls.push('stop'); },
  };
  return p;
}

describe('DGR A2 (OT.R137): the page in a respawn room on Desert Glory', () => {
  it('the caption is the room\'s type\'s: SUPPRESSION in the respawn room, EXTRACT in the classic one', () => {
    expect(gameCaption(roomModeName('extraction', 5))).toBe('SUPPRESSION');
    expect(gameCaption(roomModeName('extraction', 4))).toBe(EXTRACT_CAPTION_READING);
    expect(gameCaption(roomModeName('extraction', null))).toBe(EXTRACT_CAPTION_READING);
    expect(gameCaption(roomModeName('suppression', 5))).toBe('SUPPRESSION');
    expect(gameCaption(roomModeName('demolition', undefined))).toBe('DEMOLITION');
  });

  it('PROTECT TARGET is refused in the room\'s played type 5, as on any SUPPRESSION map; the classic room keeps it', () => {
    expect(tacticalAllowed(47, 5)).toBe(false);
    expect(tacticalAllowed(47, 4)).toBe(true);
    expect(tacticalAllowed(6, 5)).toBe(true);
  });

  it('ownerRespawnRoom: every map with a mission of its own under respawn rules (OT.R282), by stem or archive path; not classic, not SUPPRESSION\'s', () => {
    expect(ownerRespawnRoom('MP6', 'respawn')).toBe(true);
    expect(ownerRespawnRoom('mp6', 'respawn')).toBe(true);
    expect(ownerRespawnRoom('RUN/MP6.ZDB', 'respawn')).toBe(true);
    expect(ownerRespawnRoom('MP6', 'classic')).toBe(false);
    for (const { stem, type } of MAP_TABLE) expect(ownerRespawnRoom(stem, 'respawn'), stem).toBe(type !== 5);
    const table = RESPAWN_EVERY_MAP_ADAPTATION as { on: boolean };
    table.on = false;
    try { expect([ownerRespawnRoom('MP71', 'respawn'), ownerRespawnRoom('MP6', 'respawn')]).toEqual([false, true]); } finally { table.on = true; }
  });

  it('no intro is invented: the respawn room on MP6 plays none (no start2); the classic room plays start\'s', () => {
    const p = players(), a = new RoundAudio(p);
    a.setCues(MP6);
    a.roundStart('seal', true, 0);
    p.calls.length = 0;
    a.frame(10);
    expect(p.calls).toEqual([]);
    const q = players(), b = new RoundAudio(q);
    b.setCues(MP6);
    b.roundStart('seal', false, 0);
    q.calls.length = 0;
    b.frame(10);
    expect(q.calls).toEqual(['music TEST_CLASSIC_INTRO']);
  });

  it('OT.R282: a VIP, a breach and a bomb map play no intro in a respawn room either, their own in a classic one', () => {
    for (const map of ['MP52', 'MP61', 'MP72']) for (const respawn of [true, false]) {
      const p = players(), a = new RoundAudio(p);
      a.setCues({ ...MP6, map });
      a.roundStart('seal', respawn, 0);
      p.calls.length = 0;
      a.frame(10);
      expect(p.calls, `${map} respawn ${respawn}`).toEqual(respawn ? [] : ['music TEST_CLASSIC_INTRO']);
    }
  });

  it('a map off the map table with no start2 keeps the existing fallback to start\'s intro in a respawn room', () => {
    const p = players(), a = new RoundAudio(p);
    a.setCues({ ...MP6, map: 'MP99' });
    a.roundStart('seal', true, 0);
    p.calls.length = 0;
    a.frame(10);
    expect(p.calls).toEqual(['music TEST_CLASSIC_INTRO']);
  });
});

/**
 * DGR A2 (OT.R137), the re-read's D3 of 73022173e5: the ui's briefing room readers take the owner's map through a hook the
 * page hands (the ui tests stub it), so the page's two wiring lines are held here by their text: either one deleted, red.
 * briefingRoomHost.ts's arrow is one const, shared by BriefingRoomCommands and the game details popup (GAME-DETAILS-POPUP).
 */
describe("DGR A2 (OT.R137): the page hands the briefing room's readers the owner's respawn hook", () => {
  const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
  const read = (p: string): string => readFileSync(resolve(SRC, p), 'utf8');
  it('briefingRoomHost.ts: BriefingRoomCommands gets respawnAlso from ownerRespawnMap', () => {
    const src = read('briefingRoomHost.ts');
    expect(src).toContain("import { ownerRespawnMap } from '@s2u/archive/respawnMaps';");
    expect(src).toContain('const respawnAlso = (n: number, type: number, variant?: string): boolean => ownerRespawnMap(`MP${n}`, type, variant);');
    expect(src).toContain('new BriefingRoomCommands({');
    const commands = src.slice(src.indexOf('new BriefingRoomCommands({'));
    expect(commands.slice(0, commands.search(/\n {2}\}\);/))).toMatch(/\n {4}respawnAlso,\r?\n/);
    expect(src).toContain('gameDetailsPopupView(e, m.missions?.() ?? [], respawnAlso, m.banLines)');
  });
  it("modern/lobbies/data.ts: lobbyGameDetails passes the same hook to gameDetails", () => {
    const src = read('modern/lobbies/data.ts');
    expect(src).toContain("import { ownerRespawnMap } from '@s2u/archive/respawnMaps';");
    expect(src).toContain('return gameDetails(g.entry, missions, (n: number, type: number, variant?: string) => ownerRespawnMap(`MP${n}`, type, variant));');
  });
});
