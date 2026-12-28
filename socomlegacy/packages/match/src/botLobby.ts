import { TEAM_SIZE } from '../../viewer/src/net/lobby';
import { MAX_PLAYERS, type BotSetting, type BotSettings, type Team } from '../../viewer/src/net/protocol';

export interface BotRequestContext { requester: number; host: number; launched: boolean; countdown: number | null }

/**
 * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the places an FF lobby's CPUs fill to -- 15 of `MAX_PLAYERS` (16),
 * one held free (FF.R1's "15/16"), so the CPUs are `max(0, 15 - humans)` through `counts`' budget. Only a game whose
 * placement record carries `ffLobby` uses it; every other game's capacity is its record's player seats, as before.
 */
export const FF_LOBBY_PLACES_ADAPTATION = MAX_PLAYERS - 1;

/** Authored lobby extension, FBA.R3-R6. It never changes the original all-human game rules. */
export class BotLobby {
  private choice: BotSettings = { seal: 'off', terrorist: 'off' };
  private counted = false;

  constructor(private readonly capacity = MAX_PLAYERS) {}

  settings(): BotSettings { return { ...this.choice }; }
  get unranked(): boolean { return this.counted; }

  request(context: BotRequestContext, team: unknown, setting: unknown): boolean {
    if (context.requester !== context.host || context.launched || context.countdown !== null) return false;
    if (team !== 'seal' && team !== 'terrorist') return false;
    if (!isBotSetting(setting)) return false;
    this.choice[team] = setting;
    return true;
  }

  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the FF lobby's CPUs set by the server at its boot -- FILL on both
   * sides, the setting a host's two `request`s would make, with no human host to ask (FF.R11). Never called for another game.
   */
  fillByServer(): void {
    this.choice = { seal: 'fill', terrorist: 'fill' };
  }

  /** Human places take priority; saved numbered targets are not overwritten by temporary capacity. */
  counts(humans: Readonly<Record<Team, number>>): Record<Team, number> {
    const desired = (side: Team): number => {
      const setting = this.choice[side];
      return Math.max(0, Math.min(setting === 'off' ? 0 : setting === 'fill' ? TEAM_SIZE : setting, TEAM_SIZE - humans[side]));
    };
    const wanted = { seal: desired('seal'), terrorist: desired('terrorist') };
    const actual = { seal: 0, terrorist: 0 };
    const budget = Math.max(0, Math.min(MAX_PLAYERS, this.capacity) - humans.seal - humans.terrorist);
    for (let i = 0; i < budget; i++) {
      const side = actual.terrorist < wanted.terrorist && (actual.seal >= wanted.seal || humans.terrorist + actual.terrorist < humans.seal + actual.seal)
        ? 'terrorist' : 'seal';
      if (actual[side] >= wanted[side]) break;
      actual[side]++;
    }
    return actual;
  }

  /**
   * P537-F1, BTL.R10 (the owner, 2026-10-31: "No bot matches count as ranked"; supersedes BTL.R7's all-human FILL
   * hand-over): a round's start marks its match unranked when any bot setting is on -- a match launched with one is a
   * bot match even before a CPU takes a place (Fuse's launch-time rule, 114e6ea24) -- or when a CPU is seated. Every
   * map and mode, `CREATE_GAME_ALL_MAPS` or not. The setting cannot change once launched (`request`), so each round of
   * a match reads the launch's.
   */
  roundStarted(botCount: number): void {
    if (this.choice.seal !== 'off' || this.choice.terrorist !== 'off') this.counted = true;
    this.seated(botCount);
  }

  /**
   * BTL.R10: the one mark of a CPU in a match -- at a round's start (`roundStarted`) and whenever a CPU is seated once
   * launched (`RoomBots.tell`: the FF lobby's mid-round CPU, `ffLaunched`). Never cleared before `nextMatch`.
   */
  seated(botCount: number): void { this.counted ||= botCount > 0; }
  nextMatch(): void { this.counted = false; }
}

export function isBotSetting(value: unknown): value is BotSetting {
  return value === 'off' || value === 'fill' || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= TEAM_SIZE);
}
