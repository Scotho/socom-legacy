import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_MAPS_SWITCH, BOT_BEHAVIOURS_OFF, BOT_MAPS, botBehaviours, botGameTypeAdmits, botGatesAdmit } from '../src/botGates';
import { runNavigationBuild } from '../src/navigationProcess';

/**
 * DGR A3 (product track, an adaptation: bots are OT.R81's, the game had none; DGR.R3): CPUs in a Desert Glory respawn
 * game. The owner's ruling OT.R137 (MISSION; `docs/plans/2026-11-22-desert-glory-respawn.md` DGR.R1) offers Desert Glory
 * (MP6) as RESPAWN with no hostages, "in the 24/7 bot lobby rotation once the bot profile passes"; his order of
 * 2026-12-05: "the next allowable respawn map to be day desert glory ... available for the 24/7 respawn rotation on
 * sunday". So `BOT_MAPS` gains MP6: the room admits CPUs there in a respawn game alone (H315), never a clan game
 * (BTL.R9); the bots run pursuit alone, ladders and climbs OFF (DGR.R4: "ladders and climbs stay off for bots"), with or
 * without `CREATE_GAME_ALL_MAPS`; the host builds MP6's graph at its start; the 24/7 lobby's `--maps` accepts it. The
 * room's game-type gate (`RoomBots.for`, type 5) admits MP6's own disc type, EXTRACTION (4; research 192), since a
 * respawn room on Desert Glory is the owner's divergence (A1's room, `agent/dg-respawn`). Merged only once the owner's
 * "Short bar for Sunday (Recommended)" passes on A1's room (DGR.R2; relayed by the controller, 2026-12-05): no part of
 * the map unreachable for bots; 0 bots stuck in 2 headless and 2 real-graphics 10-minute runs; no seat killed again and
 * again right after respawning; the room's tick in budget. The full soak (DGR.R4's 10 seeds, the networked run, the
 * 3-hour soak) runs after Sunday. Written blind (no run on the hub).
 */

describe('DGR A3: Desert Glory (MP6) is one of BOT_MAPS', () => {
  it('BOT_MAPS is Frostfire, Vigilance and Desert Glory, in that order', () => {
    expect([...BOT_MAPS]).toEqual(['MP2', 'MP51', 'MP6']);
  });

  it('the gates admit an MP6 respawn game alone: no classic game (H315), no clan game (BTL.R9)', () => {
    for (const stem of ['MP6', 'mp6']) {
      expect(botGatesAdmit(stem, true, false, false), stem).toBe(true);
      expect(botGatesAdmit(stem, false, false, false), `${stem} classic`).toBe(false);
      expect(botGatesAdmit(stem, true, true, false), `${stem} clan`).toBe(false);
    }
  });
});

describe('DGR A3, DGR.R4: on Desert Glory the bots run pursuit alone; ladders and climbs stay off', () => {
  const PURSUIT_ONLY = { ...BOT_BEHAVIOURS_OFF, pursuit: true };

  it('a respawn room: pursuit on, ladders, climbs and routes off -- as Frostfire\'s and Vigilance\'s (BTL.R11)', () => {
    expect(botBehaviours('MP6', true, {})).toEqual(PURSUIT_ONLY);
    expect(botBehaviours('mp6', true, {})).toEqual(PURSUIT_ONLY);
  });

  it('CREATE_GAME_ALL_MAPS=1 turns nothing more on for MP6 (it is a BOT_MAPS map now, no longer an all-maps one)', () => {
    const env = { [ALL_MAPS_SWITCH]: '1' };
    expect(botBehaviours('MP6', true, env)).toEqual(PURSUIT_ONLY);
    expect(botBehaviours('MP6', true, env).ladders).toBe(false);
    expect(botBehaviours('MP6', true, env).climbs).toBe(false);
    expect(botBehaviours('MP6', false, env)).toEqual(BOT_BEHAVIOURS_OFF);
  });
});

describe('DGR A3: the room\'s game-type gate admits MP6\'s own type (EXTRACTION, 4) and nothing else new', () => {
  it('type 5 and an unread type admit on any map; MP6 admits 4; another map\'s 4, and MP6\'s other types, do not', () => {
    for (const stem of ['MP2', 'MP51', 'MP6']) {
      expect(botGameTypeAdmits(stem, 5, false), `${stem} 5`).toBe(true);
      expect(botGameTypeAdmits(stem, undefined, false), `${stem} unread`).toBe(true);
    }
    expect(botGameTypeAdmits('MP6', 4, false)).toBe(true);
    expect(botGameTypeAdmits('mp6', 4, false)).toBe(true);
    for (const t of [1, 2, 3]) expect(botGameTypeAdmits('MP6', t, false), `MP6 ${t}`).toBe(false);
    for (const stem of ['MP2', 'MP51', 'MP71', 'MP10']) expect(botGameTypeAdmits(stem, 4, false), `${stem} 4`).toBe(false);
    expect(botGameTypeAdmits('MP2', 1, false)).toBe(false);
  });

  it('CREATE_GAME_ALL_MAPS=1 lifts the game-type gate, as before (P537-L2)', () => {
    expect(botGameTypeAdmits('MP7', 1, true)).toBe(true);
    expect(botGameTypeAdmits('MP71', 4, true)).toBe(true);
  });

  it('RoomBots.for asks the one gate with its map\'s stem and type (source pin)', () => {
    const src = readFileSync(new URL('../src/roomBots.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/if \(!botGameTypeAdmits\(room\.map\.stem, room\.map\.gameType\)\) return null;/);
    expect(src).not.toMatch(/room\.map\.gameType !== 5/);
  });
});

describe('DGR A3: the host\'s builder makes MP6\'s graph at its start', () => {
  it('runNavigationBuild with no map named builds MP2, MP51 and MP6, serially; S2U_BOT_NAV_MAPS=MP6 is accepted', async () => {
    const all: string[] = [];
    expect(await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav' }, log: () => {}, lower: () => {}, raiseOom: () => {}, held: () => false,
      build: async (_disc, _dir, map) => { all.push(map); return { file: `/nav/${map}.json`, nodes: 1, edges: 0, sha256: 'test', bytes: 1 }; },
    })).toBe(0);
    expect(all).toEqual(['MP2', 'MP51', 'MP6']);
    const one: string[] = [];
    expect(await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'mp6' }, log: () => {}, lower: () => {}, raiseOom: () => {}, held: () => false,
      build: async (_disc, _dir, map) => { one.push(map); return { file: `/nav/${map}.json`, nodes: 1, edges: 0, sha256: 'test', bytes: 1 }; },
    })).toBe(0);
    expect(one).toEqual(['MP6']);
  });
  // The 24/7 lobby's half (`ffLobbyMapsError`, `ff open --maps MP2,MP51,MP6`) is central's `test/ffRotation.test.ts`.
});
