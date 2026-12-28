import { gameDetailsPopupView } from '../../src/screens/gameDetailsPopup';
import { describe, expect, it } from 'vitest';
import { BriefingRoomCommands, currentGameDetails, gameDetails, type GameListEntry } from '../../src/screens/briefingRoomCommands';
import type { MissionRecord } from '../../src/screens/createGameCommands';
import { UiVarManager } from '../../src/uiVars';
import { VALVE_TYPE, ValveStore } from '../../src/valves';

/**
 * DGR A2 (MISSION OT.R137, the owner's intentional divergence), the fresh review's F3 of 56a843987f: a respawn game on
 * Desert Glory plays SUPPRESSION, so the briefing room's GAME DETAILS (listed `gameDetails`, `FUN_002e1f20`; own
 * `currentGameDetails`, `FUN_002e24d0`) name it SUPPRESSION and its TYPE filter (`FUN_002e31e0`) files it under
 * SUPPRESSION -- through the page's hook `respawnAlso` (viewer `briefingRoomHost.ts` from `ownerRespawnMap`; this package
 * may not import the viewer, so the hook here is a local stub: MP6 of TYPE 4 only). Without the hook, or with the game's
 * respawn off, every reader is the original's (EXTRACTION). Generated values only: the mission table is a test's.
 */
const MISSIONS: MissionRecord[] = [
  { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true },
  { number: 71, name: 'FISH HOOK', type: 4, multiplayer: true },
  { number: 2, name: 'FROSTFIRE', type: 5, multiplayer: true },
];
/** The page's hook, stubbed: `ownerRespawnMap(`MP${n}`, type)` with the constant `{ MP6: true }`. */
const respawnAlso = (n: number, type: number): boolean => n === 6 && type === 4;

const stats = (list: number[]): string => {
  const b = new Uint8Array(256);
  b[0] = 0x44; b[1] = 1; b[2] = 20;
  list.forEach((m, i) => { b[8 + i] = m; });
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};
/** A listed game: RulesSet bit 1 (2) is RESPAWN. No password, no friendly fire, open (worldStatus 1), speed 0. */
const game = (level: number, respawn: boolean): GameListEntry => ({
  status: 0, mediusWorldId: 7, playerCount: 1, minPlayers: 2, maxPlayers: 24, gameLevel: level, playerSkillLevel: 0, rulesSet: respawn ? 2 : 0,
  genericField1: 1, genericField2: 0, genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameName: 'g', gameStats: stats([level]), endOfList: false,
});

describe("DGR A2 (OT.R137): the briefing room's GAME DETAILS name a respawn Desert Glory game SUPPRESSION", () => {
  it('listed: with the hook and RESPAWN on, SUPPRESSION; respawn off, or no hook, EXTRACTION; Fish Hook stays EXTRACTION', () => {
    expect(gameDetails(game(6, true), MISSIONS, respawnAlso).mission!.typeWord).toBe('SUPPRESSION');
    expect(gameDetails(game(6, true), MISSIONS, respawnAlso).mission!.text).toBe('DESERT GLORY\nSUPPRESSION\nROUND COUNT:1\nROUND TIME:20\nRESPAWN\n');
    expect(gameDetails(game(6, false), MISSIONS, respawnAlso).mission!.typeWord).toBe('EXTRACTION');
    expect(gameDetails(game(6, true), MISSIONS).mission!.typeWord).toBe('EXTRACTION');
    expect(gameDetails(game(71, true), MISSIONS, respawnAlso).mission!.typeWord).toBe('EXTRACTION');
    expect(gameDetails(game(2, true), MISSIONS, respawnAlso).mission!.typeWord).toBe('SUPPRESSION');
  });

  it('OT.R282: on a map of any mission type a respawn game names SUPPRESSION and no other mission, listed, own and in its popup; classic, its own', () => {
    const WORDS = { 1: 'BREACH', 2: 'DEMOLITION', 3: 'ESCORT', 4: 'EXTRACTION', 5: 'SUPPRESSION' } as const;
    const every = (_n: number, type: number): boolean => type >= 1 && type <= 4;   // the page's `ownerRespawnMap`
    const table = [[61, 1], [72, 2], [52, 3], [71, 4], [2, 5]].map(([number, type]) => ({ number: number!, name: `MAP ${number}`, type: type!, multiplayer: true }));
    for (const { number, type } of table) for (const respawn of [true, false]) {
      const want = respawn ? 'SUPPRESSION' : WORDS[type as 1];
      const v = new ValveStore();
      v.set('mp_max_rounds', 1, VALVE_TYPE.PERM); v.set('mp_max_round_time', 1200, VALVE_TYPE.PERM); v.set('mp_allow_respawn', respawn ? 1 : 0, VALVE_TYPE.PERM);
      const texts = [
        gameDetails(game(number, respawn), table, every).mission!.text,
        currentGameDetails(v, { playList: [number], mission: `mp${number}` }, table, every),
        JSON.stringify(gameDetailsPopupView(game(number, respawn), table, every)),
      ];
      for (const t of texts) expect(Object.values(WORDS).filter((w) => t.includes(w)), `MP${number} respawn ${respawn}: ${t}`).toEqual([want]);
    }
  });

  it("own game: mp_allow_respawn on with the hook, SUPPRESSION; off, or no hook, EXTRACTION", () => {
    const valves = (respawn: number): ValveStore => {
      const v = new ValveStore();
      v.set('mp_max_rounds', 1, VALVE_TYPE.PERM); v.set('mp_max_round_time', 1200, VALVE_TYPE.PERM); v.set('mp_allow_respawn', respawn, VALVE_TYPE.PERM);
      return v;
    };
    const held = { playList: [6], mission: 'mp6' };
    expect(currentGameDetails(valves(1), held, MISSIONS, respawnAlso)).toBe('SUPPRESSION\nROUND COUNT:1\nROUND TIME:20 min.\nRESPAWN\n');
    expect(currentGameDetails(valves(0), held, MISSIONS, respawnAlso)).toBe('EXTRACTION\nROUND COUNT:1\nROUND TIME:20 min.\n');
    expect(currentGameDetails(valves(1), held, MISSIONS)).toBe('EXTRACTION\nROUND COUNT:1\nROUND TIME:20 min.\nRESPAWN\n');
  });
});

describe("DGR A2 (OT.R137): the briefing room's TYPE filter files a respawn Desert Glory game under SUPPRESSION", () => {
  /** The filter valves as `readAutoplayFilters` reads them: TYPE `type`, every other filter passing all. */
  const room = (type: number, hook: boolean): BriefingRoomCommands => {
    const valves = new ValveStore();
    for (const [n, x] of [['GameTypeFilter', type], ['GamePlayerFilter', 0], ['GameSpeedFilter', 0xffff], ['FF_FILTER', 2], ['LockedFilter', 2]] as const) valves.set(n, x, VALVE_TYPE.PERM);
    const c = new BriefingRoomCommands({ uiVars: new UiVarManager(), valves: () => valves, rooms: () => [], missions: () => MISSIONS, ...(hook ? { respawnAlso } : {}) });
    c.readAutoplayFilters();
    return c;
  };
  const SUPPRESSION_FILTER = 0xfc, EXTRACTION_FILTER = 0xfa;   // GAME_TYPE_FILTER_TYPES

  it('with the hook: a respawn MP6 game passes SUPPRESSION, not EXTRACTION; a classic one the reverse', () => {
    expect(room(SUPPRESSION_FILTER, true).admits(game(6, true))).toBe(true);
    expect(room(EXTRACTION_FILTER, true).admits(game(6, true))).toBe(false);
    expect(room(SUPPRESSION_FILTER, true).admits(game(6, false))).toBe(false);
    expect(room(EXTRACTION_FILTER, true).admits(game(6, false))).toBe(true);
    expect(room(EXTRACTION_FILTER, true).admits(game(71, true))).toBe(true);   // Fish Hook: the original's
  });

  it("without the hook: the original's filter (MP6 is EXTRACTION, respawn or not)", () => {
    expect(room(SUPPRESSION_FILTER, false).admits(game(6, true))).toBe(false);
    expect(room(EXTRACTION_FILTER, false).admits(game(6, true))).toBe(true);
  });
});
