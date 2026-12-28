import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { BotLobby, FF_LOBBY_PLACES_ADAPTATION, isBotSetting } from './botLobby';
import { botGameTypeAdmits, botGatesAdmit } from './botGates';
import { CPU_SEAT_REPLACED_AT_JOIN_ADAPTATION, MatchBots } from './bots/matchBots';
import { frostfireOpeningProfile } from './bots/frostfireOpenings';
import { validateBotNavigation, type NavigationData } from './bots/navigation';
import type { PreMatch, PreMatchAction } from './gameLobby';
import type { Room } from './room';
import type { BotSetting, BotSettings, Team } from '../../viewer/src/net/protocol';
import { JOIN_TIE_SIDE_ADAPTATION, placeJoiner, TEAM_SIZE } from '../../viewer/src/net/lobby';

export type BotRequestAnswer = { ok: boolean; action: PreMatchAction };

/**
 * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the side that holds the FF lobby's free place when both sides hold as many
 * humans -- the Terrorists, as the plan rules it (FF.R9.1): the side `assignTeam` (`viewer/src/net/lobby.ts:52-56`)
 * gives the first joiner of an empty game, and the side the boot fill (`BotLobby.counts`, FILL/FILL with no human:
 * 8 SEALs, 7 Terrorists, FF-2) already leaves short -- so a seeded lobby and a returned one with no human are the same
 * 8/7. With the free place on the side of fewer totals, the next joiner's rule (`placeJoiner`) sends him to it.
 */
export const FF_FREE_SIDE_TIE_ADAPTATION: Team = 'terrorist';

/**
 * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the FF lobby's CPUs a side, from the humans a side -- `max(0, 15 - humans)` in
 * all (FF.R8, `FF_LOBBY_PLACES_ADAPTATION`), the two sides' totals within one (8/7), the short side (the free place) the
 * one with fewer humans, `FF_FREE_SIDE_TIE_ADAPTATION` on a tie. No human is moved: every human count fits (a side's
 * humans are at most 8, and the side with fewer holds at most 7 while there are fewer than 15). Applied ONCE -- at the
 * seed and at each return (`RoomBots.ffNormalize`) -- and stored as the FF lobby's per-side target, which joins and leaves
 * then move by side (`ffFollow`, FF.R8); never recomputed at a reconcile (the review's F1, the controller's ruling for the
 * owner's "a bot leaves / a bot joins (matching side)").
 */
export function ffSides(humans: Readonly<Record<Team, number>>): Record<Team, number> {
  if (humans.seal + humans.terrorist >= FF_LOBBY_PLACES_ADAPTATION) return { seal: 0, terrorist: 0 };
  const free: Team = humans.seal < humans.terrorist ? 'seal' : humans.terrorist < humans.seal ? 'terrorist' : FF_FREE_SIDE_TIE_ADAPTATION;
  const short = Math.floor(FF_LOBBY_PLACES_ADAPTATION / 2), long = FF_LOBBY_PLACES_ADAPTATION - short;   // 7 and 8
  const total = (side: Team): number => side === free ? short : long;
  return { seal: Math.max(0, total('seal') - humans.seal), terrorist: Math.max(0, total('terrorist') - humans.terrorist) };
}

/** Authored multiplayer bots on the supported maps, shared by in-process and dedicated match games. */
export class RoomBots {
  readonly lobby: BotLobby;
  private controller: MatchBots | null = null;
  private preparation: Promise<boolean> | null = null;
  private readonly requests: Record<Team, number> = { seal: 0, terrorist: 0 };
  private readonly pending = new Map<Team, { serial: number; valid: () => boolean }>();
  private disposed = false;

  /** The bot list last handed to the pre-match lobby (`setBots`), as `id:team:name` -- area (b) 1's unchanged test. */
  private told = '';

  /**
   * FF-5 (product track, a server adaptation; plan 2026-10-27-ff-respawn-247-lobby.md FF.R9): an FF lobby's roster -- set
   * by `fillByServer` (called for a flagged game only), so `reconcile` seats `ffSides`; false for every other game.
   */
  private ff = false;
  /**
   * FF-5 (review F1, FF.R8): the FF lobby's per-side CPU target -- `ffSides` at the seed and at each return, then moved by
   * side as humans join and leave (`ffFollow`); and the humans a side it was last moved for. Null for every other game.
   */
  private ffTarget: Record<Team, number> | null = null;
  private ffHumans: Record<Team, number> = { seal: 0, terrorist: 0 };

  constructor(private readonly room: Room, private readonly pre: PreMatch, capacity: number, private readonly syncHumans: () => void,
    private readonly navigation: NavigationData, private readonly random?: () => number) {
    this.lobby = new BotLobby(capacity);
  }

  private activate(): void {
    if (this.controller) return;
    const navigation = this.navigation;
    this.controller = new MatchBots(this.room, { navigation, kits: this.room.botKits, teamProfile: frostfireOpeningProfile(this.room.map, navigation), ...this.randomOption() });
  }

  /**
   * The one place a game gets bots (OT.R81), or null -- then no `botSettings` is offered and `lobbyBots` is refused:
   * - H314's initial Frostfire rollout, extended to Vigilance on request: supported SUPPRESSION maps only;
   * - H315 ("yes respawn only to start"): a respawn game only -- a classic game offers no bots, so no match with bots is
   *   counted (a respawn game's result never is);
   * - the merge controller's ruling on area (b) 6: this host's validated navigation for the map, read ahead
   *   (`warmBotNavigation`), so no host runs bots without the graph (LATER 389: each host builds it at its start; LATER
   *   388 follows). A game made while the read is still running offers none;
   * - BTL.R9 (the merge controller, 2026-10-24, provisional; H317 to confirm): no clan game -- its forced sides refuse a
   *   joiner whose clan's side is full of humans, which central cannot foresee for a placed game (the host's swap flag and
   *   the per-side counts are unreported), so a CPU on the other side cannot make room (area (a)'s re-read finding 7).
   * Respawn and clan restrictions remain. LATER 545: the map, rules and clan gates are one function,
   * `./botGates` `botGatesAdmit`, which central's placement asks of a game's record too.
   * P537-L2 (PR #537's lifts, Fuse's 82aa02c14, behind `CREATE_GAME_ALL_MAPS=1` -- `./botGates` `allMapsSwitch`, a
   * developer's test server only): the map, rules and game-type gates lift for every disc map; the clan gate and the
   * host's graph for THAT map stay. Unset, every gate above is as it was.
   */
  static for(room: Room, pre: PreMatch, capacity: number, syncHumans: () => void, random?: () => number): RoomBots | null {
    if (!botGatesAdmit(room.map.stem, room.rules === 'respawn', pre.clan)) return null;                         // H314, H315, H317 (to confirm), BTL.R9
    if (!botGameTypeAdmits(room.map.stem, room.map.gameType)) return null;   // H314: its own game type (DGR A3: MP6's 4)
    const navigation = hostNavigation(room.map);
    return navigation ? new RoomBots(room, pre, capacity, syncHumans, navigation, random) : null;
  }

  /** Hands the bot list to the pre-match lobby, unless it is the one it holds (area (b) 1: no decide without a change). */
  private tell(bots: readonly { id: number; name: string; team: Team }[], now: number): PreMatchAction {
    // P537-F1, BTL.R10: every CPU seating goes through here; once launched, a CPU seated marks the match unranked -- a
    // mid-round seat (the FF lobby's `ffLaunched`) the same mark as a round start's (`beforeRound`, `roundStarted`)
    if (this.pre.launched) this.lobby.seated(bots.length);
    const told = bots.map((b) => `${b.id}:${b.team}:${b.name}`).join('|');
    if (told === this.told) return null;
    this.told = told;
    return this.pre.setBots(bots, now);
  }

  settings(): BotSettings { return this.lobby.settings(); }
  ids(): readonly number[] { return this.controller?.botIds() ?? []; }
  replacementSlots(): Record<Team, number> {
    const counts = { seal: 0, terrorist: 0 };
    for (const b of this.controller?.metadata() ?? []) counts[b.team]++;
    return counts;
  }
  get unranked(): boolean { return this.lobby.unranked; }

  /** Server dispatch prepares before applying a setting. Direct synchronous fixtures use the same preparation algorithm. */
  requestPrepared(account: number, team: Team, setting: BotSetting, now: () => number, stillCurrent: () => boolean):
    BotRequestAnswer | null | Promise<BotRequestAnswer | null> {
    if (this.disposed || !stillCurrent()) return null;
    if (!this.mayRequest(account, team, setting, now())) return { ok: false, action: null };
    const serial = ++this.requests[team];
    this.pending.delete(team);
    if (this.controller || setting === 'off') return this.request(account, team, setting, now());
    const navigation = this.navigation;
    const current = () => !this.disposed && this.requests[team] === serial && stillCurrent();
    const valid = () => current() && this.mayRequest(account, team, setting, now());
    this.pending.set(team, { serial, valid });
    if (!this.preparation) {
      const wanted = () => [...this.pending.values()].some((request) => request.valid());
      const yieldWork = async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (this.disposed || !wanted()) throw new Error('Bot preparation abandoned');
      };
      this.preparation = (async () => {
        await yieldWork();
        const teamProfile = frostfireOpeningProfile(this.room.map, navigation);
        await yieldWork();
        const controller = await MatchBots.prepare(this.room, { navigation, kits: this.room.botKits, teamProfile, ...this.randomOption() }, yieldWork);
        if (this.disposed || !wanted()) { controller.dispose(); return false; }
        this.controller = controller;
        return true;
      })().finally(() => { this.preparation = null; });
    }
    return this.preparation.then((ready): BotRequestAnswer | null => {
      if (!current()) return null;
      if (!ready || !valid()) return { ok: false, action: null };
      return this.request(account, team, setting, now());
    }, (): BotRequestAnswer | null => current() ? { ok: false, action: null } : null).finally(() => {
      if (this.pending.get(team)?.serial === serial) this.pending.delete(team);
    });
  }

  private mayRequest(account: number, team: Team, setting: BotSetting, now: number): boolean {
    const view = this.pre.view(now);
    // Avoid expensive work for a request BotLobby will refuse; its request remains the authoritative mutation gate.
    return account === this.pre.hostAccountId && !view.launched && view.countdown === null
      && (team === 'seal' || team === 'terrorist') && isBotSetting(setting);
  }

  request(account: number, team: Team, setting: BotSetting, now: number): { ok: boolean; action: PreMatchAction } {
    if (this.disposed) return { ok: false, action: null };
    const view = this.pre.view(now);
    if (!this.lobby.request({ requester: account, host: this.pre.hostAccountId, launched: view.launched, countdown: view.countdown }, team, setting)) return { ok: false, action: null };
    if (setting !== 'off') this.activate();
    return { ok: true, action: this.reconcile(now) };
  }

  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the FF lobby's boot fill -- the pre-launch seating a host's FILL on
   * both sides makes (`request` -> `activate` -> `reconcile`), set by the server with no human host's request
   * (`BotLobby.fillByServer`). Answers the reconcile's action, as `request` does. Called once for a flagged record only, by
   * `fillByServerPrepared` after `MatchGame.open` has reported ready -- a human may already be seated (FF-8).
   */
  fillByServer(now: number): PreMatchAction {
    if (this.disposed) return null;
    this.ff = true;                                                            // FF-5 (FF.R9.1): the stored target from here on
    this.ffTarget = ffSides({ seal: 0, terrorist: 0 });                       // the seed's 8/7, no human seated yet
    this.ffHumans = { seal: 0, terrorist: 0 };
    this.lobby.fillByServer();
    this.activate();
    return this.reconcile(now);
  }

  /**
   * FF-8 (the seat box's first run, 2026-10-27: the synchronous fill took 9.8 s of a 10 s boot, past the supervisor's 7 s
   * ready wait and central's placement wait): the boot fill off the boot's path. The controller is built by
   * `MatchBots.prepare`'s yielded work -- the path a host's own request takes (`requestPrepared`) -- then `fillByServer`
   * seats the CPUs. The game reports `ready` before this resolves. Null, and nothing seated, once disposed meanwhile.
   */
  async fillByServerPrepared(now: () => number): Promise<PreMatchAction> {
    if (this.disposed) return null;
    if (!this.controller) {
      const yieldWork = async (): Promise<void> => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (this.disposed) throw new Error('Bot preparation abandoned');
      };
      const navigation = this.navigation;
      await yieldWork();
      const teamProfile = frostfireOpeningProfile(this.room.map, navigation);
      await yieldWork();
      const controller = await MatchBots.prepare(this.room, { navigation, kits: this.room.botKits, teamProfile, ...this.randomOption() }, yieldWork);
      if (this.disposed) { controller.dispose(); return null; }
      if (!this.controller) this.controller = controller; else controller.dispose();
    }
    return this.fillByServer(now());
  }

  /** The bots' random when the game was given one (a test's seed: the async fill's review), else MatchBots' own `Math.random`. */
  private randomOption(): { random?: () => number } { return this.random ? { random: this.random } : {}; }

  step(): void { this.controller?.step(); }
  loaded(): void { for (const id of this.ids()) this.room.text(id, { type: 'loaded' }); }
  dispose(): void { this.disposed = true; this.pending.clear(); this.controller?.dispose(); }

  /**
   * BTL.R8: a human queued behind the CPUs' places takes one now, in a respawn game (`CPU_SEAT_REPLACED_AT_JOIN_ADAPTATION`);
   * in the pre-match lobby `reconcile` does it. Called after a join once the game has launched.
   */
  seatQueued(now: number): PreMatchAction {
    if (!this.pre.launched) return this.reconcile(now);           // HS-033: a claim queued in the game lobby
    if (this.ff) {
      // The human-balanced side may be full of CPUs. Promote its reserved human before following the roster.
      this.releaseForQueued();
      return this.ffLaunched(now);
    }
    if (!this.controller || this.room.rules !== CPU_SEAT_REPLACED_AT_JOIN_ADAPTATION || !this.releaseForQueued()) return null;
    this.syncHumans();
    return this.tell(this.controller.metadata(), now);
  }

  /** A human switching into a CPU-filled team has priority in the pre-match lobby. */
  prepareSwitch(id: number): void {
    if (!this.controller || this.room.roundRunning) return;
    const member = this.room.lobby.member(id);
    if (!member?.team) return;
    const target = member.team === 'seal' ? 'terrorist' : 'seal';
    if (this.room.lobby.teamCounts()[target] < TEAM_SIZE) return;
    const bots = this.controller.metadata();
    if (!bots.some((b) => b.team === target)) return;
    const counts = { seal: bots.filter((b) => b.team === 'seal').length, terrorist: bots.filter((b) => b.team === 'terrorist').length };
    counts[target]--;
    this.controller.setRoster(counts);
  }

  beforeRound(newMatch: boolean, now: number): void {
    if (newMatch) this.lobby.nextMatch();
    this.reconcile(now);
    this.controller?.prepareCharacters(newMatch);
    this.tell(this.controller?.metadata() ?? [], now);
    this.lobby.roundStarted(this.ids().length);
  }

  /** Match results retain their identities until the native return to the lobby. */
  returnedToLobby(now: number): void {
    this.controller?.resetCharacters();
    this.tell(this.controller?.metadata() ?? [], now);
  }

  /** FF-5 (FF.R9.1): the FF lobby's sides normalized once, at a match's return -- `ffSides` over the humans seated now. */
  ffNormalize(): void {
    if (!this.ff) return;
    const humans = this.humanCounts();
    this.ffTarget = ffSides(humans);
    this.ffHumans = { ...humans };
  }

  /**
   * FF-5 (review F1, FF.R8): the stored target moved by side for the humans who joined or left since it was last moved --
   * a joiner's side gives up one CPU (the other side's when his has none left), a leaver's side gains one; the CPUs
   * never more than `max(0, 15 - humans)` (`FF_LOBBY_PLACES_ADAPTATION`), the excess taken from the side with more CPUs
   * (`FF_FREE_SIDE_TIE_ADAPTATION`'s side kept short on a tie). FF-4 calls it once launched too (`ffLaunched`).
   */
  private ffFollow(humans: Readonly<Record<Team, number>>): Record<Team, number> {
    const t = { ...(this.ffTarget ?? ffSides(humans)) };
    const other = (side: Team): Team => (side === 'seal' ? 'terrorist' : 'seal');
    for (const side of ['seal', 'terrorist'] as const) {
      for (let d = humans[side] - this.ffHumans[side]; d > 0; d--) {
        if (t[side] > 0) t[side]--; else if (t[other(side)] > 0) t[other(side)]--;
      }
      for (let d = this.ffHumans[side] - humans[side]; d > 0; d--) t[side]++;
    }
    const cap = Math.max(0, FF_LOBBY_PLACES_ADAPTATION - humans.seal - humans.terrorist);
    while (t.seal + t.terrorist > cap) {
      const from: Team = t.seal > t.terrorist ? 'seal' : t.terrorist > t.seal ? 'terrorist' : FF_FREE_SIDE_TIE_ADAPTATION;
      t[from]--;
    }
    this.ffTarget = t;
    this.ffHumans = { ...humans };
    return t;
  }

  /**
   * FF-4 (product track, a server adaptation; plan 2026-10-27-ff-respawn-247-lobby.md FF.R8): the FF lobby's swap once
   * launched -- after a human's join (`seatQueued`: he took the free place, so no queue releases a CPU) or leave
   * (`humanLeft`) -- the stored target moved by side (`ffFollow`, the pre-launch reconcile's rule) and seated at once, a
   * respawn match having no round boundary to wait for (`MatchBots.setRoster`, BTL.R8). A CPU leaving goes by the
   * ordinary leave (BTL.R8's). The CPU entering: FF-4 (FF.R8), a CPU entering a running respawn round as a late joiner:
   * the controller's reading, pending review -- BTL.R8/H315's late-human mechanism (RC4), `FUN_002b7d60`
   * D:L158619-158647 (its actor placed at a start slot and dead at its load), `FUN_00543d50` D:L410440 (alpha zero),
   * `FUN_00592560` D:L451699-451724 (up only by the respawn press past 5 s): seated with the bridge's late flag a human
   * seated after the launch carries (`game.ts` `seatFor`, `late: this.pre.launched`), so the room takes it through the
   * same paths -- no spawn path of its own.
   */
  private ffLaunched(now: number): PreMatchAction {
    if (!this.controller) return null;
    this.controller.setRoster(this.ffFollow(this.humanCounts()), { late: this.pre.launched });
    this.syncHumans();
    return this.tell(this.controller.metadata(), now);
  }

  /**
   * FF-4 (FF.R8): a human's leave once the game launched. The FF lobby: one CPU joins his side (`ffLaunched`). Every
   * other game: nothing -- its refill runs only before the launch (the reconcile) or at a round's start (`beforeRound`).
   */
  humanLeft(now: number): PreMatchAction {
    return this.ff && this.pre.launched ? this.ffLaunched(now) : null;
  }

  /**
   * FF human-balance adaptation (2026-10-27-ff-human-team-balance.md): new humans go to the side with fewer
   * humans, excluding CPUs. Equal human counts keep the existing total-count tie rule -- the joiner rule on the totals,
   * a tie there to `JOIN_TIE_SIDE_ADAPTATION`'s side (the owner's order, 2026-12-05; `placeJoiner`). Never moves an
   * existing player. Count reserved queue sides too, so two hellos before their seating callbacks cannot take the same
   * last human place. The room's ordinary forced-side queue releases that side's CPU if it is full.
   */
  ffJoinSide(): Team | undefined {
    if (!this.ff) return undefined;
    const humans = this.humanCounts();
    for (const q of this.room.lobby.spectators()) {
      const side = this.room.lobby.queuedSide(q.id);
      if (side) humans[side]++;
    }
    const totals = this.room.lobby.teamCounts();
    return (humans.seal === humans.terrorist ? placeJoiner(totals.seal, totals.terrorist) : null)
      ?? placeJoiner(humans.seal, humans.terrorist) ?? undefined;
  }

  /** The humans a side in the room's lobby now (the CPUs left out), one whose claimed seat is held among them (HS-033: no CPU takes it). */
  private humanCounts(): Record<Team, number> {
    const humans = { seal: 0, terrorist: 0 };
    const ids = new Set(this.ids());
    for (const s of this.room.lobby.spectators()) if (s.team && this.room.lobby.reserved(s.id)) humans[s.team]++;
    for (const p of this.room.lobby.players()) if (!ids.has(p.id) && p.team) humans[p.team]++;
    return humans;
  }

  /** Only called in the pre-match lobby or immediately before a round's normal spawn. */
  reconcile(now: number): PreMatchAction {
    if (!this.controller) {
      // Area (b) 1: no bots run, so nothing is handed over and nothing decides -- a join or a leave acts as on every map.
      this.syncHumans();
      return null;
    }
    this.releaseForQueued();
    const humans = this.humanCounts();
    // FF-5 (FF.R9.1, review F1): the FF lobby's stored target, moved by side for joins and leaves; else as before
    this.controller.setRoster(this.ff ? this.ffFollow(humans) : this.lobby.counts(humans));
    if (!this.pre.view(now).launched) this.controller.resetCharacters();
    this.syncHumans();
    return this.tell(this.controller.metadata(), now);
  }

  /** The CPUs that give way to the queued humans (clan sides first); true when any left. */
  private releaseForQueued(): boolean {
    if (!this.controller) return false;
    const queued = this.room.lobby.spectators().filter((s) => this.room.lobby.mayTake(s.id));   // HS-033: only for one who may have the place
    if (!queued.length) return false;
    const counts = this.replacementSlots();
    const teams = this.room.lobby.teamCounts();
    const vacancies = { seal: TEAM_SIZE - teams.seal, terrorist: TEAM_SIZE - teams.terrorist };
    let flexible = 0;
    // Reserve required clan sides before assigning the flexible queue's CPU places.
    for (const q of queued) {
      const side = this.room.lobby.queuedSide(q.id);
      if (side) {
        if (vacancies[side] > 0) { vacancies[side]--; flexible++; }
        else if (counts[side]) counts[side]--;
      }
      else flexible++;
    }
    // The side with more CPUs gives way; on a tie JOIN_TIE_SIDE_ADAPTATION's side (the owner's order, 2026-12-05), so
    // the queued human -- promoted by the joiner rule, `placeJoiner` -- lands on that side (was: a SEAL CPU, the human a SEAL).
    for (let i = 0; i < flexible && counts.seal + counts.terrorist > 0; i++) {
      const side: Team = counts.terrorist > counts.seal ? 'terrorist' : counts.seal > counts.terrorist ? 'seal' : JOIN_TIE_SIDE_ADAPTATION;
      counts[side]--;
    }
    // Removing a CPU promotes queued humans through the existing Lobby.leave path.
    const before = this.ids().length;
    this.controller.setRoster(counts);
    return this.ids().length < before;
  }
}

/**
 * This host's bot navigation (FBA.R5's prebuilt graph: `tools/prepare-bot-navigation.ts` on a developer's machine, the host's
 * own build at its start on a live host, LATER 389), read once a path: the file is read asynchronously (`readFile`), then
 * its text is parsed by `JSON.parse` ON the event loop when the read lands -- one synchronous stall per map, growing with
 * the file (FF-WARM-BOUND corrects an older "off the event loop"; the match process bounds it by reading only the maps the
 * bot gates admit). `warmBotNavigation` starts the read (the match process at its game's map, central at its start for
 * `BOT_MAPS` and, under `CREATE_GAME_ALL_MAPS=1`, when a game first holds a map; `RoomBots.for` too, for a stem not yet
 * asked), `hostNavigation` answers from it -- null while the read runs, or when the file is absent or fails
 * `validateBotNavigation` or has no nodes. Validated once a map. A module loaded from no file (a jsdom suite's, whose
 * `import.meta.url` is not `file:`) has no host directory to read: its read is the absent file's (null), never a throw.
 */
const navigationReads = new Map<string, { value: unknown; read: Promise<void> }>();
const validated = new WeakMap<object, NavigationData | null>();
const navigationPath = (stem: string): string | null => {
  const dir = process.env.S2U_BOT_NAV_DIR ?? new URL('../../../public/maps/nav/', import.meta.url);
  if (typeof dir !== 'string' && dir.protocol !== 'file:') return null;
  return join(typeof dir === 'string' ? dir : fileURLToPath(dir), `${stem}.json`);
};
const readKey = (stem: string): string => navigationPath(stem) ?? `(no file) ${stem}`;

export function warmBotNavigation(stem: string): Promise<void> {
  const path = navigationPath(stem), key = readKey(stem);
  let entry = navigationReads.get(key);
  if (!entry) {
    const e: { value: unknown; read: Promise<void> } = { value: null, read: Promise.resolve() };
    if (path !== null) {
      e.value = undefined;
      e.read = readFile(path, 'utf8').then((text) => { e.value = JSON.parse(text) as unknown; }).catch(() => { e.value = null; });
    }
    navigationReads.set(key, entry = e);
  }
  return entry.read;
}

function hostNavigation(map: Room['map']): NavigationData | null {
  const entry = navigationReads.get(readKey(map.stem));
  if (!entry) { void warmBotNavigation(map.stem); return null; }
  // dot's B138 review A 2: valid JSON that is no object (false, 0, "x") is an invalid file -- never a WeakMap key
  if (typeof entry.value !== 'object' || entry.value === null) return null;
  const key = entry.value as object;
  if (!validated.has(key)) {
    const v = validateBotNavigation(map, entry.value);
    validated.set(key, v && v.nodes.length ? v : null);
  }
  const v = validated.get(key)!;
  return v && v.map === map.stem ? v : null;
}
