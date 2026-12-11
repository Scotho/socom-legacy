import { describe, expect, it } from 'vitest';
import { UiVarManager } from '../../src/uiVars';
import { ValveStore } from '../../src/valves';
import { GameLobbyCommands } from '../../src/screens/gameLobbyCommands';
import type { GameListEntry } from '../../src/screens/briefingRoomCommands';

/**
 * DGR A3 (product track, an adaptation: bots are OT.R81's; MISSION OT.R137, the plan's A3 row): GAME LOBBY offers its
 * BOTS buttons on a Desert Glory (MP6) RESPAWN game, as the room now admits CPUs there (`match/src/botGates.ts`
 * `BOT_MAPS`), and never on a classic one. The ui package cannot read `BOT_MAPS` itself, so the page tells it through a
 * hook (`GameLobbyCommandsOptions.botMissionAlso`, wired in viewer `gameLobbyHost.ts`); absent, the offer is today's --
 * Frostfire and Vigilance respawn alone (H314 extended 2026-10-29, H315). Written blind (no run on the hub).
 */

const statsOf = (mission: number): string => {
  const s = new Uint8Array(256);
  s[0] = 0x44; s[1] = 5; s[2] = 6; s[4] = 8; s[8] = mission;
  return [...s].map((x) => x.toString(16).padStart(2, '0')).join('');
};
const GAME: GameListEntry = {
  status: 0, mediusWorldId: 7, playerCount: 1, minPlayers: 2, maxPlayers: 24, gameLevel: 2, playerSkillLevel: 0, rulesSet: 1,
  genericField1: 1, genericField2: 65000, genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0,
  gameName: 'bots$~Alpha', gameStats: statsOf(6), endOfList: true,
};
const CASES = [[0, 2], [2, 2], [0, 51], [2, 51], [0, 6], [2, 6], [2, 71], [2, 7], [0, 0]] as const;
const offered = (commands: GameLobbyCommands) => CASES.flatMap(([rulesSet, mission]) => {
  commands.enterGameLobby({ ...GAME, rulesSet, gameStats: statsOf(mission) });
  return commands.botsOffered() ? [`${rulesSet & 2 ? 'respawn' : 'classic'} MP${mission}`] : [];
});
const make = (o: { botMissionAlso?: (n: number) => boolean; allBotGames?: () => boolean } = {}) =>
  new GameLobbyCommands({ uiVars: new UiVarManager(), valves: () => new ValveStore(), games: () => [], ...o });

describe('DGR A3: GAME LOBBY\'s BOTS on a Desert Glory respawn game, through the page\'s hook', () => {
  it('with the hook naming MP6 (BOT_MAPS): a respawn Desert Glory game offers BOTS, a classic one does not', () => {
    const asked: number[] = [];
    const commands = make({ botMissionAlso: (n) => { asked.push(n); return [2, 51, 6].includes(n); } });
    expect(offered(commands)).toEqual(['respawn MP2', 'respawn MP51', 'respawn MP6']);
    expect(asked).toContain(6);
    expect(asked).not.toContain(0);                                  // a game with no mission asks nothing
  });

  it('the hook never widens past respawn: a hook answering true for every map still offers no classic game', () => {
    expect(offered(make({ botMissionAlso: () => true }))).toEqual(['respawn MP2', 'respawn MP51', 'respawn MP6', 'respawn MP71', 'respawn MP7']);
  });

  it('without the hook: today\'s offer, Frostfire and Vigilance respawn alone (no BOTS on Desert Glory)', () => {
    expect(offered(make())).toEqual(['respawn MP2', 'respawn MP51']);
    expect(offered(make({ allBotGames: () => false }))).toEqual(['respawn MP2', 'respawn MP51']);
  });

  it('a hook answering false keeps Frostfire and Vigilance (the hook adds maps, never removes them)', () => {
    expect(offered(make({ botMissionAlso: () => false }))).toEqual(['respawn MP2', 'respawn MP51']);
  });
});
