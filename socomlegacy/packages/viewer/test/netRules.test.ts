// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { Hud, spectatorHudView } from '../src/hud';
import { deadHelpLines } from '../src/weaponSelect';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { PROTOCOL_VERSION, type Rules, type ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';
import { GAME_FRAME_DT, HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { noInput } from '../src/gamepad';
import { deathEye, newDeathCamera } from '../src/deathCamera';
import { SPECTATOR_VOTE_ANY_VIEW_OWNER, voteRowsOpen, voteRowsOpenByReading } from '../src/spectatorVote';
import { canOpen, SPECTATE_KIT_CHANGE_OWNER } from '../src/weaponSelectState';
import { DEATH_TO_TEAMMATE_CEILING_S, DEATH_TO_TEAMMATE_MAX_MARGIN_S_OWNER, DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER } from '../src/spectatorView';
import { DEATH_CLIP_LONGEST_S_READING } from '../src/motionPose';
import { oneShotSeconds } from '../src/locomotion';
import type { PlayClips } from '../src/play';

/**
 * The page in a match, by its rules: the round-start banner driven from the server's round (`FUN_001fb420`), the
 * classic round's messages and the dead's follow camera. A fake socket stands in for the server.
 */

/** Frostfire's objective lines (MP2 `objectives` `start`: WAIT 5, the raw names by `player_team`), as the page reads them with its cues. */
const FROSTFIRE_OBJECTIVE = {
  0: [{ text: 'OBJECTIVE:', locId: null, scale: 0.9, waitBefore: 5 }, { text: 'ELIMINATE THE TERRORISTS', locId: null, scale: 0.7, waitBefore: 0 }],
  8: [{ text: 'OBJECTIVE:', locId: null, scale: 0.9, waitBefore: 5 }, { text: 'ELIMINATE THE SEALS', locId: null, scale: 0.7, waitBefore: 0 }],
};

function page(rules: Rules, solo = false, extra: Partial<NetPageDeps> = {}) {
  const sent: string[] = [];
  let socket: WebSocketLike | null = null;
  const hud = new Hud();
  hud.setVisible(true);
  const modes: string[] = [];
  const deathKillers: { killer: (() => number[] | null) | null; follow: number | undefined }[] = [];
  const poses: ({ x: number } | null)[] = [];
  /**
   * DEATHCAM-LOOK-DOWN: the page's calls to lock the own death camera and to pan it straight down, in order -- 'down:now'
   * asked at once (a ghost's seat), 'down@teammate' asked while the view is on a teammate (the walk makes it at once).
   */
  const deathViews: string[] = [];
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: (killer: (() => number[] | null) | null, follow?: number) => { deathKillers.push({ killer, follow }); }, setMode: (m: string) => { modes.push(m); return true; },
    lockDeathCamera: () => { deathViews.push('lock'); return true; }, unlockDeathCamera: () => { deathViews.push('unlock'); return true; }, deathLookDown: (now?: boolean) => { deathViews.push(now ? 'down:now' : modes.at(-1) === 'fly' ? 'down@teammate' : 'down'); return true; },
    mode: () => 'walk',
  } as unknown as WalkMode;
  const bodies: { id: number; flags: number; feet: [number, number, number]; yaw: number }[] = [];
  const kits = new Map<number, number[]>();
  const types = new Map<number, number>();
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    setKit: (id: number, kit: number[]) => { kits.set(id, kit); }, setType: (id: number, type: number) => { types.set(id, type); },
  } as unknown as RemotePlayers;
  const respawns: number[] = [];
  const kitsSpawned: (readonly number[] | null)[] = [];
  const charsSpawned: (number | null)[] = [];
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: (p) => { poses.push(p); },
    respawned: (kit, char) => { respawns.push(respawns.length + 1); kitsSpawned.push(kit ?? null); charsSpawned.push(char ?? null); },
    roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], objective: () => FROSTFIRE_OBJECTIVE,
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: (d: string | Uint8Array) => { if (typeof d === 'string') sent.push(d); }, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
  };
  const net = new NetPage({ ...deps, ...(solo ? { solo } : {}), ...extra }, 'ws://test/ws', 'MP2', 'Tester', undefined, false, rules);
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  // The client reads the bodies from its snapshots; the tests hand them in directly.
  (net.client as unknown as { bodies: () => unknown[] }).bodies = () => bodies;
  const banner = (): string[] => hud.state().model.banner.map((b) => b.lines.map((l) => l.text).join('/'));
  const welcome = (over: Partial<Extract<ServerEvent, { type: 'welcome' }>> = {}): void => server({
    type: 'welcome', id: 1, version: 4, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules, round: 1, rounds: rules === 'respawn' ? 1 : 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] }, ...over,
  });
  const requests = (): unknown[] => sent.map((d) => JSON.parse(d) as { type: string }).filter((e) => e.type === 'loadout');
  const hello = (): Record<string, unknown> => JSON.parse(sent[0]!) as Record<string, unknown>;
  return { net, hud, sent, server, banner, welcome, bodies, modes, poses, deathKillers, deathViews, respawns, kitsSpawned, charsSpawned, kits, types, requests, hello };
}

describe('the round-start banner online (FUN_001fb420 L57633-57648)', () => {
  it('the hello names the rules', () => {
    const { sent } = page('classic');
    expect(JSON.parse(sent[0]!)).toMatchObject({ type: 'hello', version: PROTOCOL_VERSION, map: 'MP2', rules: 'classic' });
  });

  it('respawn reads the server-carried one-round count at the join and at each match (research 348 §1)', () => {
    const { hud, server, banner, welcome } = page('respawn');
    hud.step(20);
    welcome();
    hud.step(1);
    expect(banner()).toEqual(['STARTING ROUND 1 OF 1']);
    hud.step(20);
    server({ type: 'roundStart', round: 1, seconds: 1200, wins: { seal: 0, terrorist: 0 }, rounds: 1, epoch: 1, startTick: 0 });
    hud.step(6);
    expect(banner()).toEqual(['STARTING ROUND 1 OF 1', 'OBJECTIVE:/ELIMINATE THE TERRORISTS']);
    // The count is received room data, including an explicit instrument's override; no respawn-only label branch.
    hud.step(20);
    server({ type: 'roundStart', round: 1, seconds: 2, wins: { seal: 0, terrorist: 0 }, rounds: 3, epoch: 2, startTick: 0 });
    hud.step(1);
    expect(banner()).toEqual(['STARTING ROUND 1 OF 3']);
    welcome({ rounds: 5 });
    hud.step(1);
    expect(banner()).toEqual(['STARTING ROUND 1 OF 5']);
  });

  it('classic shows the true round of 11, then PLAYING TIEBREAKER ROUND; the objective by side', () => {
    const { hud, server, banner, welcome } = page('classic');
    welcome({ team: 'terrorist' });
    hud.step(20);
    server({ type: 'roundStart', round: 3, seconds: 360, wins: { seal: 1, terrorist: 1 }, rounds: 11, epoch: 3, startTick: 0 });
    hud.step(6);
    expect(banner()).toEqual(['STARTING ROUND 3 OF 11', 'OBJECTIVE:/ELIMINATE THE SEALS']);
    hud.step(20);
    server({ type: 'roundStart', round: 12, seconds: 360, wins: { seal: 5, terrorist: 5 }, rounds: 11, epoch: 12, startTick: 0 });
    hud.step(1);
    expect(banner()).toEqual(['PLAYING TIEBREAKER ROUND']);
  });

  it('GHOST-BANNER (LATER 81): a ghost welcomed into a running round gets the round\'s banner, beside the game\'s ghost lines as WEAPON EXCHANGE\'s prompt (not the message window)', () => {
    // Research 322 section 5.2 (reading, pending review): the late console's load state makes the ghost first
    // (`FUN_001f5e70` D:L55680-55681 -> `FUN_002b7d60` D:L158633-158638), then CoreState's init posts the round's banner,
    // no seat tested (`FUN_001ec480` D:L50946 -> `FUN_002a7d40` D:L149758 -> `FUN_001fb420` D:L57632-57649); the ghost's
    // own view keeps the message window shown (`FUN_001f97b0` D:L57112 -> `FUN_001f7a90` D:L56423), its lines the help
    // lines (D:L57049-57060). Was: no banner (the pin of 2026-09-29, kept through S1g and NU-11; no source read).
    const { net, hud, banner, welcome } = page('classic');
    hud.step(20);
    welcome({ ghost: true, round: 3 });
    hud.step(1);
    expect(banner()).toEqual(['STARTING ROUND 3 OF 11']);
    expect(net.prompt()).toMatchObject({ ghost: true });
    expect(net.gate()).toEqual({ inMatch: true, alive: false, cameraOnSelf: true, spectator: false });
  });

  it("LATER 85 (the review's F1): a round's start that names the seat in `ghosts` (its console still loading, no body) keeps it a ghost; one that does not -- a room sending none, as before -- clears it", () => {
    // research 322 section 5.3: a late classic seat has no body until its console's load; the room's start passes it by and
    // names it (`roundStart.ghosts`), and the hand-off replays that start after the welcome.
    const start = (round: number, ghosts?: number[]): Extract<ServerEvent, { type: 'roundStart' }> => ({
      type: 'roundStart', round, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick: 0, ...(ghosts ? { ghosts } : {}),
    });
    const a = page('classic');
    a.welcome({ ghost: true, round: 1 });
    a.server(start(2, [1, 4]));
    expect(a.net.prompt(), 'named: still a ghost').toMatchObject({ ghost: true });
    expect(a.net.gate().alive).toBe(false);
    a.server(start(3, [4]));
    expect(a.net.prompt(), 'another seat named: this one cleared, as before').toBeNull();
    // The launch's load hold: welcomed not a ghost, round 1's start passing it by -- a ghost of round 1.
    const b = page('classic');
    b.welcome({ ghost: false, round: 1 });
    b.server(start(1, [1]));
    expect(b.net.prompt()).toMatchObject({ ghost: true });
    // A room that sends no `ghosts` (the reverse order: a newer page, an older room): every start clears, exactly as today.
    const c = page('classic');
    c.welcome({ ghost: true, round: 1 });
    c.server(start(2));
    expect(c.net.prompt()).toBeNull();
  });

  it("PAR-48b: a ghost's HUD through the page, as both pages read it (`spectatorHudView(net, walk)`): 'own', then the teammate it cycles to, then none at the round", () => {
    // research 282 §7: the ghost is the dispatch's not-alive seat (FUN_001f7ff0 D:L56564, D:L56589-56595); its lines on
    // its own object (FUN_001f97b0 D:L57048-57060) and on a teammate (FUN_001f9f20 D:L57162-57165). The bench decides it (this
    // stand-in walk is alive; since NU-11b F1 the page makes a ghost's walk dead from its seat, nu11GhostWalk.test.ts).
    const walk = { mode: () => 'walk', isDead: () => false };
    const { net, server, welcome, bodies } = page('classic');
    welcome({ ghost: true });
    // LATER 118: a ghost's view carries the ghost's six help lines (`NetPage.ghost()`; research 282 §8).
    expect(spectatorHudView(net, walk)).toEqual({ path: 'own', followed: null, stats: null, help: deadHelpLines({ ghost: true, watching: false, device: 'pad' }) });
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));    // the ghost cycles (deadCycleRuns)
    net.frame(0.016, {} as never, false);
    // PV-6b: this page's deps draw no player's view (no `spectatePov`), so none is offered and the HUD has no line for it
    // (was `pov: 'offered'`, PV-6h's, before the page knew whether a view could be drawn; `netPagePov.test.ts` holds both).
    expect(spectatorHudView(net, walk)).toEqual({ path: 'teammate', followed: { name: 'Mate', health: null }, stats: null, help: deadHelpLines({ ghost: true, watching: true, device: 'pad' }) });
    server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0 });
    expect(spectatorHudView(net, walk)).toBeNull();
    net.close();
    // Promoted from the line into a classic round in play (protocol 5, PL-8): the same ghost.
    const promoted = page('classic');
    promoted.welcome({ role: 'spectator', team: undefined, queue: 1 });
    promoted.server({ type: 'promoted', team: 'seal', ghost: true } as ServerEvent);
    expect(spectatorHudView(promoted.net, walk)).toEqual({ path: 'own', followed: null, stats: null, help: deadHelpLines({ ghost: true, watching: false, device: 'pad' }) });
    promoted.net.close();
  });
});

describe('the classic round on the page', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /**
   * The page's clock (`performance.now`, the death's `at` and its pose's seconds) held at 0 from here on and stepped by
   * hand: `at(ms)` sets it and runs one page frame (DEATH-TO-TEAMMATE's switch falls due in `NetPage.frame`).
   */
  function deathClock(net: NetPage): { at: (ms: number) => void } {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    return { at: (ms: number): void => { clock = ms; net.frame(0.016, {} as never, false); } };
  }
  /** The ceiling in ms: the longest death clip's one-shot length + the owner's 0.5 s (R317). */
  const CEILING_MS = (): number => DEATH_TO_TEAMMATE_CEILING_S * 1000;
  /** A no-clip death's wait in ms: the owner's short fixed hold, 2.0 s (OT.R183; 2026-12-01T18:17:58Z, "Short fixed hold (Recommended)"). */
  const HOLD_MS = (): number => DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER * 1000;

  it('posts the elimination lines', () => {
    const { hud, server, banner, welcome } = page('classic');
    welcome();
    hud.step(20);
    server({ type: 'eliminated', winner: 'seal' });
    hud.step(0.5);
    expect(banner()).toEqual(['ALL TERRORISTS ELIMINATED/SEALS VICTORIOUS!']);
  });

  // DEATH-TO-TEAMMATE (PR #983; two intentional departures, RULED: OT.R183, H511 answered "both"):
  // each switch reaches the page by its own dep -- `deathFollowS` (`./deathCamera` DEATH_KILLER_FOLLOW_S_ADAPTATION) and
  // `deathToTeammate` (`./spectatorView` DEATH_TO_TEAMMATE_ADAPTATION) -- so either, both or neither can be ruled in.
  // The switch-OFF cases are the original's path (the press first: research 314 §5.6 item 1); the switch-ON cases the PR's.
  const TEAMMATE_OFF: Partial<NetPageDeps> = { deathToTeammate: false };
  const TEAMMATE_ON: Partial<NetPageDeps> = { deathToTeammate: true };

  // Switch 2 off (DEATH_TO_TEAMMATE_ADAPTATION false via the page's dep): the original's path. Its title is pinned by
  // the parity registry (round.json round.death.cycle-living-teammates).
  it('dead: the game\'s lines, never the respawn prompt; Space follows the living teammates only', () => {
    const { net, hud, server, banner, welcome, bodies, modes, poses } = page('classic', false, TEAMMATE_OFF);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'joined', id: 4, name: 'Down', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 }, { id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 }, { id: 4, flags: 0, feet: [500, 0, 0], yaw: 0 });
    hud.step(20);
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    hud.step(6);
    const lines = banner();
    // The dead's lines are WEAPON EXCHANGE's prompt (`promptLines`, drawn by the page's overlay), never posted as well.
    expect(lines.some((l) => l.includes('You have died'))).toBe(false);
    expect(net.prompt()).toMatchObject({ ghost: false });
    expect(net.gate()).toEqual({ inMatch: true, alive: false, cameraOnSelf: true, spectator: false });
    expect(lines.some((l) => l.includes('respawn'))).toBe(false);
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    net.frame(0.016, {} as never, false);
    expect(modes).toContain('fly');
    expect(poses.at(-1)!.x).toBeCloseTo(100, 0);                // the living teammate, not the foe nor the dead one
    expect(net.prompt()).toBeNull();                           // the camera off oneself: no prompt, no menu (S6)
    expect(net.gate().cameraOnSelf).toBe(false);
    net.close();
  });

  // DEATH_TO_TEAMMATE_ADAPTATION on: the own death goes to the next living teammate, as one Right press would, once the
  // death animation has played out (R316), at most the ceiling (R317) -- the original waits for the press (research 314
  // §5.6 item 1). A death with no clip: at the owner's 2.0 s hold (DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER), not the ceiling.
  it('dead (switch 2 on): the game\'s lines, never the respawn prompt; to the living teammate after the death animation (no clip: the 2.0 s hold), Space on to the own body', () => {
    const { net, hud, server, banner, welcome, bodies, modes, poses } = page('classic', false, TEAMMATE_ON);
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'joined', id: 4, name: 'Down', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 }, { id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 }, { id: 4, flags: 0, feet: [500, 0, 0], yaw: 0 });
    hud.step(20);
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    hud.step(6);
    const lines = banner();
    expect(lines.some((l) => l.includes('You have died'))).toBe(false);
    expect(lines.some((l) => l.includes('respawn'))).toBe(false);
    clock.at(HOLD_MS() - 1);
    expect(net.spectator.watching).toBeNull();                  // the own body until the hold: never before it
    expect(modes).not.toContain('fly');
    // No press: the camera is off oneself on the first update at or after the hold (R322).
    clock.at(HOLD_MS());
    expect(modes).toContain('fly');
    expect(poses.at(-1)!.x).toBeCloseTo(100, 0);                // the living teammate, not the foe nor the dead one
    expect(net.spectator.watching).toBe(2);
    expect(net.prompt()).toBeNull();                           // the camera off oneself: the watching lines (S6)
    expect(net.gate()).toEqual({ inMatch: true, alive: false, cameraOnSelf: false, spectator: false });
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));   // the cycle's next stop: the own body
    net.frame(0.016, {} as never, false);
    expect(net.spectator.watching).toBeNull();
    expect(net.prompt()).toMatchObject({ ghost: false });
    expect(net.gate().cameraOnSelf).toBe(true);
    net.close();
  });

  it('dead with no living teammate (switch 2 on): the view stays on the own body (the prompt, the camera on oneself)', () => {
    const { net, server, welcome, bodies, modes } = page('classic', false, TEAMMATE_ON);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'joined', id: 4, name: 'Down', team: 'seal' });
    bodies.push({ id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 }, { id: 4, flags: 0, feet: [500, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    expect(modes).not.toContain('fly');
    expect(net.spectator.watching).toBeNull();
    expect(net.prompt()).toMatchObject({ ghost: false });
    expect(net.gate().cameraOnSelf).toBe(true);
    net.close();
  });

  it('respawn rules (switch 2 on): the dead watch their own body until the respawn, as before -- no move to a teammate', () => {
    const { net, server, welcome, bodies, modes } = page('respawn', false, TEAMMATE_ON);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    expect(modes).not.toContain('fly');
    expect(net.spectator.watching).toBeNull();
    net.close();
  });

  // DEATHCAM-LOOK-DOWN (`./deathCamera` DEATH_LOOK_DOWN_ADAPTATION; an intentional departure proposed for the owner's
  // ruling): the page's own classic death locks the death camera at the kill and, once the death animation has played
  // out (the same due as DEATH-TO-TEAMMATE's, `deathToTeammateDueS`), asks it straight down over the body -- beside
  // OT.R183's move to a living teammate (kept on, the developer's word 2026-12-05), so the own body, cycled back to, is
  // straight down; with no teammate living the view stays and pans. Right / Left still cycle; a press does not drop it.
  it('DEATHCAM-LOOK-DOWN (the defaults): locked at the kill; at the death animation\'s end the view goes to the teammate and the own body is made straight down', () => {
    const { net, server, welcome, bodies, modes, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    expect(deathViews).toEqual(['lock']);
    clock.at(HOLD_MS() - 1);
    expect(deathViews).toEqual(['lock']);                        // never before the death animation's end
    expect(modes).not.toContain('fly');
    clock.at(HOLD_MS());
    expect(modes).toContain('fly');                             // OT.R183's move, first
    expect(net.spectator.watching).toBe(2);
    expect(deathViews).toEqual(['lock', 'down@teammate']);       // then the own body's look-down, made off the view
    clock.at(HOLD_MS() + 5000);
    expect(deathViews).toEqual(['lock', 'down@teammate']);       // once
    net.close();
  });

  it('DEATHCAM-LOOK-DOWN: no living teammate -- the view stays on the own body and pans straight down at the death animation\'s end', () => {
    const { net, server, welcome, bodies, modes, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    bodies.push({ id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(HOLD_MS());
    expect(modes).not.toContain('fly');
    expect(net.spectator.watching).toBeNull();
    expect(deathViews).toEqual(['lock', 'down']);
    net.close();
  });

  it('DEATHCAM-LOOK-DOWN: a late joiner seated a ghost is straight down over its ghost place at once; the switch off leaves the ghost\'s view', () => {
    for (const [extra, want] of [[{}, ['down:now']], [{ deathLookDown: false }, []]] as const) {
      const { net, welcome, deathViews } = page('classic', false, extra);
      welcome({ ghost: true, round: 3 });
      expect(net.prompt()).toMatchObject({ ghost: true });
      expect(deathViews).toEqual(want);
      net.close();
    }
  });

  it('DEATHCAM-LOOK-DOWN: a press before the end still cycles to the teammate, and the look-down still falls due (the cycle back lands on it)', () => {
    const { net, server, welcome, bodies, modes, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(500);
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    net.frame(0.016, {} as never, false);
    expect(modes).toContain('fly');
    expect(net.spectator.watching).toBe(2);
    clock.at(HOLD_MS());
    expect(deathViews).toEqual(['lock', 'down@teammate']);       // the press dropped OT.R183's move, not the look-down
    net.close();
  });

  it('DEATHCAM-LOOK-DOWN: respawn rules keep today\'s death camera (classic only), and the switch off is today\'s path', () => {
    for (const [rules, extra] of [['respawn', {}], ['classic', { deathLookDown: false }]] as const) {
      const { net, server, welcome, deathViews } = page(rules, false, extra);
      const clock = deathClock(net);
      welcome();
      server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
      clock.at(HOLD_MS() + 1000);
      expect(deathViews).toEqual([]);
      net.close();
      vi.restoreAllMocks();
    }
  });

  it('DEATHCAM-LOOK-DOWN: a round start naming this seat a ghost -- a respawn room keeps its view, a classic one is straight down at once', () => {
    for (const [rules, want] of [['respawn', []], ['classic', ['down:now']]] as const) {
      const { net, server, welcome, deathViews } = page(rules);
      welcome();
      server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0, ghosts: [1] });
      expect(deathViews, rules).toEqual(want);                     // the joint review of 35838ac568: respawn names ghosts too
      net.close();
    }
  });

  it('DEATHCAM-LOOK-DOWN: the round over before the due drops the pending pan', () => {
    const { net, server, welcome, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(500);
    server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0 });
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0, kit: [62, 15, 122, 126, 194] });
    clock.at(HOLD_MS() + 1000);
    expect(deathViews).toEqual(['lock']);
    net.close();
  });

  // LAST-DEATH-CAMERA (the owner, 2026-12-09, in the main controller's seat, verbatim: "when the last player on a team
  // dies (ending the end of a round, unless a bomb was planted), there is no need to force the camera of that player or
  // anyone spectating that player to face straight up."; amends OT.R202): the room's `eliminated` (room.ts: broadcast only
  // when the elimination decided the round; never while a bomb is planted, `plantedStopsClock`) heard while the own
  // classic look-down is still pending, with the own death the side's last, releases the lock and drops the pan. The
  // original's network death camera never forces a look (`FUN_00297410` D:L140893-140954, `FUN_002980d0`
  // D:L141342-141387; the round's end online writes no camera, `FUN_002a9b30` D:L150613-150668).
  const PLANTED = {
    type: 'bomb', state: 3, pos: [0, 0, 0], carrier: null, planter: 3, plantingTeam: 'terrorist', defuser: null,
    detonateTick: 9000, pickupAfterTick: 0,
  } as unknown as ServerEvent;

  it('LAST-DEATH-CAMERA: the last death of the side ending the round is not forced straight down and not locked', () => {
    const { net, server, welcome, bodies, modes, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    bodies.push({ id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    expect(deathViews).toEqual(['lock']);                        // as today until the room decides the round
    server({ type: 'eliminated', winner: 'terrorist' });
    expect(deathViews).toEqual(['lock', 'unlock']);              // released at once: the stick is free again
    clock.at(HOLD_MS() + 5000);
    expect(deathViews).toEqual(['lock', 'unlock']);              // and no look-down falls due
    expect(modes).not.toContain('fly');
    expect(net.spectator.watching).toBeNull();                   // the own body, its death camera as OT.R116 left it
    net.close();
  });

  it('LAST-DEATH-CAMERA: with a bomb planted the round goes on, so the last death keeps the forced look as today', () => {
    const { net, server, welcome, bodies, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    bodies.push({ id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 });
    server(PLANTED);
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(HOLD_MS());                                         // the room sends no elimination while it is planted
    expect(deathViews).toEqual(['lock', 'down']);
    clock.at(HOLD_MS() + 5000);
    expect(deathViews).toEqual(['lock', 'down']);                // held to the detonation or the defuse: nothing released
    net.close();
  });

  it('LAST-DEATH-CAMERA: a death that is not the last keeps the forced look, even when a later teammate death ends the round', () => {
    const { net, server, welcome, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'kill', killer: 3, victim: 2, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'eliminated', winner: 'terrorist' });
    clock.at(HOLD_MS());
    expect(deathViews).toEqual(['lock', 'down']);                // the teammate died last, not this page
    net.close();
  });

  it('LAST-DEATH-CAMERA: a round the own side wins, or a hostage result, releases nothing', () => {
    for (const ev of [
      { type: 'eliminated', winner: 'seal' },
      { type: 'eliminated', winner: 'terrorist', reason: 'rescue' },
      { type: 'eliminated', winner: 'terrorist', reason: 'hostageKills' },
    ] as ServerEvent[]) {
      const { net, server, welcome, deathViews } = page('classic');
      const clock = deathClock(net);
      welcome();
      server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
      server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
      server(ev);
      clock.at(HOLD_MS());
      expect(deathViews, JSON.stringify(ev)).toEqual(['lock', 'down']);
      net.close();
      vi.restoreAllMocks();
    }
  });

  it('LAST-DEATH-CAMERA: the elimination heard after the look-down began leaves it as it stands (no jump back)', () => {
    const { net, server, welcome, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(HOLD_MS());
    server({ type: 'eliminated', winner: 'terrorist' });         // a death before the 15 s watch: the round ends later
    expect(deathViews).toEqual(['lock', 'down']);
    net.close();
  });

  it('LAST-DEATH-CAMERA: the next round starts clean -- its own last death is judged afresh, a plain death forced as today', () => {
    const { net, server, welcome, deathViews } = page('classic');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'kill', killer: 3, victim: 2, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'eliminated', winner: 'terrorist' });
    expect(deathViews).toEqual(['lock', 'unlock']);
    server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0 });
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0, kit: [62, 15, 122, 126, 194] });
    clock.at(10000);
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'eliminated', winner: 'seal' });              // this round the own side won: no release
    clock.at(10000 + HOLD_MS());
    expect(deathViews).toEqual(['lock', 'unlock', 'lock', 'down']);
    net.close();
  });

  it('LAST-DEATH-CAMERA: a follower is never forced -- a dead teammate watching the last player, and an online spectator', () => {
    // The dead teammate: his own death came first, its look-down made off the view while he watched the teammate (OT.R183).
    const mate = page('classic');
    const clock = deathClock(mate.net);
    mate.welcome();
    mate.server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    mate.server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    mate.bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    mate.server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(HOLD_MS());
    expect(mate.net.spectator.watching).toBe(2);
    expect(mate.deathViews).toEqual(['lock', 'down@teammate']);
    mate.server({ type: 'kill', killer: 3, victim: 2, weapon: '552', how: 'weapon', clip: null });
    mate.server({ type: 'eliminated', winner: 'terrorist' });
    clock.at(HOLD_MS() + 5000);
    expect(mate.deathViews).toEqual(['lock', 'down@teammate']);  // no forced look on the watched death
    expect(mate.net.spectator.watching).toBe(2);                 // the view stays on the watched body (LATER 69)
    mate.net.close();
    vi.restoreAllMocks();
    // The online spectator: no death camera of its own at all.
    const watcher = page('classic');
    deathClock(watcher.net);
    watcher.welcome({ role: 'spectator', team: undefined, queue: 1 });
    watcher.server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    watcher.server({ type: 'kill', killer: 3, victim: 2, weapon: '552', how: 'weapon', clip: null });
    watcher.server({ type: 'eliminated', winner: 'terrorist' });
    expect(watcher.deathViews).toEqual([]);
    watcher.net.close();
  });

  it('LAST-DEATH-CAMERA: respawn rules are unchanged (no lock, nothing to release)', () => {
    const { net, server, welcome, deathViews } = page('respawn');
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    server({ type: 'eliminated', winner: 'terrorist' });
    clock.at(HOLD_MS() + 1000);
    expect(deathViews).toEqual([]);
    net.close();
  });

  it('DEAD_CYCLE_WHILE_MENU_READING (switch 2 off, the original\'s path): with WEAPON EXCHANGE open (HUD mode 1) Space cycles no teammate', () => {
    let open = true;
    const { net, server, welcome, bodies, modes } = page('classic', false, { ...TEAMMATE_OFF, menuOpen: () => open });
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(modes).not.toContain('fly');
    open = false;
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(modes).toContain('fly');
    net.close();
  });

  it('DEAD_CYCLE_WHILE_MENU_READING (switch 2 on): the death\'s own move is no press, so an open menu does not hold it; Space is held', () => {
    let open = true;
    const { net, server, welcome, bodies, modes } = page('classic', false, { ...TEAMMATE_ON, menuOpen: () => open });
    const clock = deathClock(net);
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    clock.at(HOLD_MS() - 1);                                    // the update before the no-clip hold: the own body
    expect(net.spectator.watching).toBeNull();
    clock.at(HOLD_MS());                                        // the first update at the hold: made
    // A side effect of the adaptation (research 314 s8): the original's latch refuses a press under the menu (D:L451683).
    expect(modes).toContain('fly');
    expect(net.spectator.watching).toBe(2);
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(net.spectator.watching).toBe(2);                     // held: not on to the own body
    open = false;
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(net.spectator.watching).toBeNull();                   // the cycle again: the own body
    net.close();
  });

  describe('DEATH-TO-TEAMMATE\'s two switches, each takeable alone: the four combinations through a page death', () => {
    /**
     * The follow the page hands the walk with the killer (`WalkMode.setDeathKiller`'s `follow`), run on a real death
     * camera for 1 s: true when the camera still reads the killer then (a 5 s follow), false when it never did (0).
     */
    function followsKiller(calls: { killer: (() => number[] | null) | null; follow: number | undefined }[]): boolean {
      const last = calls.at(-1)!;
      expect(last.killer).not.toBeNull();
      const cam = newDeathCamera(last.killer as never, true, last.follow);
      for (let i = 0; i < 60; i++) deathEye(cam, [0, 25, 28], [0, 0, 0], 0, 1 / 60);
      return cam.killer !== null;
    }
    /** A classic death by the Terrorist 3, the SEAL 2 living unless `alone`. */
    function die(follow: number, teammate: boolean, alone = false) {
      const p = page('classic', false, { deathFollowS: follow, deathToTeammate: teammate });
      const clock = deathClock(p.net);
      p.welcome();
      if (!alone) p.server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
      p.server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
      if (!alone) p.bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 });
      p.bodies.push({ id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 });
      p.server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
      const space = (): void => { globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' })); p.net.frame(0.016, {} as never, false); };
      // the update before the no-clip hold, then the first at it: switch 2's move, if any, is made at the second; then the ceiling
      const settle = (): void => { clock.at(HOLD_MS() - 1); clock.at(HOLD_MS()); clock.at(CEILING_MS()); };
      return { ...p, clock, space, settle };
    }

    for (const follow of [5, 0]) {
      it(`follow ${follow} s, switch 2 off: the own body and its prompt first; Space to the teammate, Space back to the own body`, () => {
        const d = die(follow, false);
        expect(followsKiller(d.deathKillers)).toBe(follow > 0);
        d.settle();
        expect(d.net.spectator.watching).toBeNull();
        expect(d.net.prompt()).toMatchObject({ ghost: false });
        expect(d.net.gate().cameraOnSelf).toBe(true);
        expect(d.modes).not.toContain('fly');
        d.space();
        expect(d.net.spectator.watching).toBe(2);
        expect(d.net.gate().cameraOnSelf).toBe(false);
        d.space();
        expect(d.net.spectator.watching).toBeNull();
        expect(d.net.gate().cameraOnSelf).toBe(true);
        d.net.close();
      });

      it(`follow ${follow} s, switch 2 on: to the teammate after the death animation (no clip: the 2.0 s hold); Space back to the own body`, () => {
        const d = die(follow, true);
        // The follow is handed to the walk all the same; away on the teammate it is never shown (the return is mode 7).
        expect(followsKiller(d.deathKillers)).toBe(follow > 0);
        expect(d.net.spectator.watching).toBeNull();               // the own body through the death animation
        d.clock.at(HOLD_MS() - 1);
        expect(d.net.spectator.watching).toBeNull();               // never before the hold
        d.clock.at(HOLD_MS());
        expect(d.net.spectator.watching).toBe(2);
        expect(d.net.gate().cameraOnSelf).toBe(false);
        expect(d.modes).toContain('fly');
        d.space();
        expect(d.net.spectator.watching).toBeNull();
        expect(d.net.prompt()).toMatchObject({ ghost: false });
        expect(d.net.gate().cameraOnSelf).toBe(true);
        d.net.close();
      });

      it(`follow ${follow} s, switch 2 on, no living teammate: the own body stays, its prompt, the follow as given`, () => {
        const d = die(follow, true, true);
        expect(followsKiller(d.deathKillers)).toBe(follow > 0);
        d.settle();
        expect(d.net.spectator.watching).toBeNull();
        expect(d.net.prompt()).toMatchObject({ ghost: false });
        expect(d.net.gate().cameraOnSelf).toBe(true);
        expect(d.modes).not.toContain('fly');
        d.net.close();
      });
    }
  });

  /**
   * DEATH-TO-TEAMMATE's timing (OT.R183; the owner's R316 and R317; the controller's R322): switch 2 moves the view on
   * the first page update whose check finds the own death clip played out -- `(now - at) >= oneShotSeconds` of that
   * clip's own entry, the end `deathPose` holds on, on the clock the pose reads -- and never on one before it: within one
   * display frame of the end, not render-acknowledged (LATER 1940, R322). In any case no later than the ceiling, the
   * longest death clip's one-shot length (DEATH_CLIP_LONGEST_S_READING) + DEATH_TO_TEAMMATE_MAX_MARGIN_S_OWNER, met the
   * same way. A death with no clip, or a clip with no motion-table entry: the owner's short fixed hold,
   * DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER 2.0 s (OT.R183; 2026-12-01T18:17:58Z), not the ceiling. A press cycles at once,
   * and the pending move is then dropped.
   */
  describe('DEATH-TO-TEAMMATE: switch 2 after the own death animation, at most the longest death clip + 0.5 s (R316, R317)', () => {
    /** A made-up clip and table: `name` of `frames` keys and `playback` seconds (a fake: the test's own numbers). */
    function clipsOf(name: string, playback: number, frames: number): PlayClips {
      return { clips: [{ name, frameCount: frames }] as unknown as PlayClips['clips'], table: [[name, { playback } as never]] };
    }
    /** A classic death by the Terrorist 3 with clip `clip`, the SEAL 2 living; the clock at 0 at the kill. */
    function die(clip: string | null, clips: PlayClips | null, teammate = true) {
      const p = page('classic', false, { deathToTeammate: teammate, clips: () => clips });
      const clock = deathClock(p.net);
      p.welcome();
      p.server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
      p.server({ type: 'joined', id: 3, name: 'Foe', team: 'terrorist' });
      p.bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 }, { id: 3, flags: 64, feet: [300, 0, 0], yaw: 0 });
      p.server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip });
      const space = (): void => { globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' })); p.net.frame(0.016, {} as never, false); };
      return { ...p, clock, space };
    }
    const SHORT = 'death_stand_rarm01';
    const SHORT_S = oneShotSeconds(2.4, 26);                   // the fake entry's one-shot length

    it('the ceiling is the longest death clip\'s one-shot length + the owner\'s 0.5 s', () => {
      expect(DEATH_TO_TEAMMATE_MAX_MARGIN_S_OWNER).toBe(0.5);
      expect(DEATH_TO_TEAMMATE_CEILING_S).toBe(DEATH_CLIP_LONGEST_S_READING + 0.5);
      expect(SHORT_S).toBeLessThan(DEATH_TO_TEAMMATE_CEILING_S);
    });

    it('the no-clip hold is the owner\'s 2.0 s, under the ceiling and under the short fake clip (so a clip is never held to it)', () => {
      expect(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER).toBe(2.0);
      expect(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER).toBeLessThan(DEATH_TO_TEAMMATE_CEILING_S);
      expect(SHORT_S).toBeGreaterThan(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
    });

    it('a clip shorter than the ceiling: the own body on every update before its end, the teammate on the first at or after it', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26));
      for (const ms of [0, 16, SHORT_S * 500, SHORT_S * 1000 - 1]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching, `at ${ms} ms`).toBeNull();
        expect(d.net.gate().cameraOnSelf).toBe(true);
        expect(d.modes).not.toContain('fly');
      }
      d.clock.at(SHORT_S * 1000);                               // the first update at the end: the switch
      expect(d.net.spectator.watching).toBe(2);
      expect(d.net.gate().cameraOnSelf).toBe(false);
      expect(d.modes).toContain('fly');
      d.net.close();
    });

    it('a death with no clip: the own body on every update before the 2.0 s hold, the teammate on the first at it -- not the ceiling', () => {
      const d = die(null, clipsOf(SHORT, 2.4, 26));
      for (const ms of [0, 16, HOLD_MS() / 2, HOLD_MS() - 1]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching, `at ${ms} ms`).toBeNull();
        expect(d.modes).not.toContain('fly');
      }
      d.clock.at(HOLD_MS());                                     // the first update at the hold: the switch
      expect(d.net.spectator.watching).toBe(2);
      expect(d.net.gate().cameraOnSelf).toBe(false);
      expect(d.modes).toContain('fly');
      expect(HOLD_MS()).toBeLessThan(CEILING_MS());              // well before the 8.2 s ceiling
      d.net.close();
    });

    it('a clip not loaded, no clips loaded, a loaded clip with no table, or a table lacking its entry: at the 2.0 s hold', () => {
      const noTable: PlayClips = { ...clipsOf(SHORT, 2.4, 26), table: null };
      const otherEntry: PlayClips = { ...clipsOf(SHORT, 2.4, 26), table: [['death_stand_head01', { playback: 2.4 } as never]] };
      const cases: [string, PlayClips | null][] = [['death_stand_head01', clipsOf(SHORT, 2.4, 26)], ['death_stand_head01', null], [SHORT, noTable], [SHORT, otherEntry]];
      for (const [clip, clips] of cases) {
        const d = die(clip, clips);
        d.clock.at(oneShotSeconds(26 / 30, 26) * 1000);            // the keys / 30 stand-in's end, seen twice: no signal
        d.clock.at(oneShotSeconds(26 / 30, 26) * 1000 + 16);
        expect(d.net.spectator.watching, clip).toBeNull();
        d.clock.at(HOLD_MS() - 1);
        expect(d.net.spectator.watching).toBeNull();
        d.clock.at(HOLD_MS());
        expect(d.net.spectator.watching, clip).toBe(2);
        d.net.close();
        vi.restoreAllMocks();
      }
    });

    it('nothing later than the ceiling: a clip longer than it (an injected fake) still switches at the ceiling', () => {
      expect(oneShotSeconds(20, 40)).toBeGreaterThan(DEATH_TO_TEAMMATE_CEILING_S);
      const d = die(SHORT, clipsOf(SHORT, 20, 40));
      d.clock.at(CEILING_MS() - 1);
      expect(d.net.spectator.watching).toBeNull();
      d.clock.at(CEILING_MS());
      expect(d.net.spectator.watching).toBe(2);
      d.net.close();
    });

    it('a press mid-clip cycles at once, and the pending move then never moves the view again', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26));
      d.clock.at(SHORT_S * 500);
      d.space();
      expect(d.net.spectator.watching).toBe(2);                 // at once, as the dead cycle
      d.space();
      expect(d.net.spectator.watching).toBeNull();              // back to the own body, by hand
      for (const ms of [SHORT_S * 1000, CEILING_MS(), CEILING_MS() + 5000]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching, `at ${ms} ms`).toBeNull();
      }
      d.net.close();
    });

    it('a press on the last update before the due: no automatic move after it', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26));
      d.clock.at(SHORT_S * 1000 - 1);                            // the update just before the end: not due
      expect(d.net.spectator.watching).toBeNull();
      d.space();                                                // a press: to the teammate, at once
      expect(d.net.spectator.watching).toBe(2);
      d.space();                                                // and back to the own body, by hand
      expect(d.net.spectator.watching).toBeNull();
      for (const ms of [SHORT_S * 1000, SHORT_S * 1000 + 16, CEILING_MS(), CEILING_MS() + 16, CEILING_MS() + 5000]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching, `at ${ms} ms`).toBeNull();
      }
      d.net.close();
    });

    it('a round start naming this seat a ghost before the end (no press): the view never moves to a teammate (Fable T1)', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26));
      d.clock.at(SHORT_S * 500);
      d.server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0, ghosts: [1] });
      expect(d.net.prompt()).toMatchObject({ ghost: true });     // seated a ghost
      for (const ms of [SHORT_S * 1000, SHORT_S * 1000 + 16, CEILING_MS(), CEILING_MS() + 16, CEILING_MS() + 5000]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching, `at ${ms} ms`).toBeNull();
        expect(d.modes).not.toContain('fly');
      }
      d.net.close();
    });

    it('switch 2 off: nothing moves at the clip\'s end nor at the ceiling', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26), false);
      for (const ms of [SHORT_S * 1000, CEILING_MS(), CEILING_MS() + 5000]) {
        d.clock.at(ms);
        expect(d.net.spectator.watching).toBeNull();
        expect(d.modes).not.toContain('fly');
      }
      d.net.close();
    });

    it('a respawn (a new round\'s unbench) before the end drops the pending move', () => {
      const d = die(SHORT, clipsOf(SHORT, 2.4, 26));
      d.clock.at(SHORT_S * 500);
      d.server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 0 });
      d.clock.at(CEILING_MS());
      expect(d.net.spectator.watching).toBeNull();
      expect(d.modes).not.toContain('fly');
      d.net.close();
    });
  });

  // SPECTATE_KIT_CHANGE_OWNER (the owner, 2026-11-11, verbatim: "Spectating another player on your team should still
  // allow you to bring up the weapon change menu."): the page's gate is unchanged -- the camera is off oneself, so the
  // original's vote rows stay shut (`voteRowsOpenByReading`; SPECTATOR_VOTE_ANY_VIEW_OWNER, OT.R168, opens them, the
  // owner's departure) -- and `canOpen` opens the menu on it; open, the menu holds the
  // dead's cycle and the spectator camera's keys and pad (HUD mode 1, DEAD_CYCLE_WHILE_MENU_READING), so the teammate
  // watched is the one watched when it closes.
  it('SPECTATE_KIT_CHANGE_OWNER: watching a teammate the menu opens; open, the cycle holds the same teammate', () => {
    let open = false;
    const { net, server, welcome, bodies } = page('classic', false, { menuOpen: () => open });
    const walk = { mode: () => 'walk', isDead: () => false };
    const watching = (): string | null => spectatorHudView(net, walk)?.followed?.name ?? null;   // the teammate followed
    welcome();
    server({ type: 'joined', id: 2, name: 'Mate', team: 'seal' });
    server({ type: 'joined', id: 4, name: 'Pal', team: 'seal' });
    bodies.push({ id: 2, flags: 64, feet: [100, 0, 0], yaw: 0 }, { id: 4, flags: 64, feet: [500, 0, 0], yaw: 0 });
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    net.frame(0.016, {} as never, false);
    const watched = watching();
    expect(watched).not.toBeNull();
    const gate = net.gate();
    expect(gate).toEqual({ inMatch: true, alive: false, cameraOnSelf: false, spectator: false });
    expect([voteRowsOpenByReading(gate), voteRowsOpen(gate)]).toEqual([false, SPECTATOR_VOTE_ANY_VIEW_OWNER]);
    expect(canOpen(gate)).toBe(SPECTATE_KIT_CHANGE_OWNER);
    expect(canOpen(gate)).toBe(true);
    open = true;                                                  // WEAPON EXCHANGE open over the watched teammate
    for (const code of ['Space', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'KeyX', 'KeyC']) {
      globalThis.dispatchEvent(new KeyboardEvent('keydown', { code }));
      globalThis.dispatchEvent(new KeyboardEvent('keyup', { code }));
    }
    for (const lane of ['leanRight', 'leanLeft', 'action', 'stance'] as const) {
      net.spectatorPad({ ...noInput(), [lane]: true });
      net.spectatorPad(noInput());
    }
    net.frame(0.016, {} as never, false);
    expect(watching()).toBe(watched);
    expect(net.gate()).toEqual(gate);
    open = false;                                                 // closed: the same teammate's view
    net.frame(0.016, {} as never, false);
    expect(watching()).toBe(watched);
    globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));   // the cycle runs again
    net.frame(0.016, {} as never, false);
    expect(watching()).not.toBe(watched);
    net.close();
  });
});

describe('protocol 9 on the page: the character types (web sprint 5 S2)', () => {
  it('the hello names the page\'s type for each side; without the dep it names none (the room\'s default)', () => {
    const typed = page('classic', false, { types: () => ({ seal: 2, terrorist: 1 }) });
    expect(typed.hello()).toMatchObject({ type: 'hello', version: PROTOCOL_VERSION, types: { seal: 2, terrorist: 1 } });
    const plain = page('classic');
    expect(plain.hello()).not.toHaveProperty('types');
    typed.net.close(); plain.net.close();
  });

  it('a loadout request names the type of the page\'s side; the answer hands on the type the room holds', () => {
    const answers: unknown[] = [];
    let types = { seal: 0, terrorist: 3 };
    const { net, server, welcome, requests } = page('classic', false, {
      types: () => types, loadoutAnswer: (_kit, _refused, _list, char) => { answers.push(char); },
    });
    welcome({ team: 'terrorist' });
    net.requestLoadout([]);
    expect(requests().at(-1)).toEqual({ type: 'loadout', picks: [], char: 3 });
    types = { seal: 0, terrorist: 1 };
    net.requestLoadout([{ slot: 0, id: 58 }]);
    expect(requests().at(-1)).toEqual({ type: 'loadout', picks: [{ slot: 0, id: 58 }], char: 1 });
    server({ type: 'loadout', kit: [58, 5, 121, 126, 255], refused: null, char: 1 });
    server({ type: 'loadout', kit: [58, 5, 121, 126, 255], refused: null });     // a room that names none
    expect(answers).toEqual([1, null]);
    net.close();
  });

  it('its own spawn hands on the type the room rebuilt it as; the others\' types reach their bodies before their kits', () => {
    const { net, server, welcome, charsSpawned, types } = page('classic');
    welcome({ players: [{ id: 2, name: 'Foe', team: 'terrorist', kit: [57, 5, 121, 126, 255], char: 2 }, { id: 3, name: 'Old', team: 'seal' }] });
    expect([...types]).toEqual([[2, 2]]);                                     // a player without one keeps the default
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0, kit: [62, 15, 122, 126, 194], char: 3 });
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0, kit: [62, 15, 122, 126, 194] });
    expect(charsSpawned).toEqual([3, null]);
    server({ type: 'spawn', id: 2, at: [0, 0, 0], yaw: 0, after: 0, kit: [58, 5, 121, 126, 255], char: 1 });
    expect(types.get(2)).toBe(1);
    net.close();
  });
});

describe('protocol 7 on the page: the loadout request, its answer, the kits the spawns carry, the shots by id', () => {
  it('sends the side\'s picks, takes the answer; after a reconnect\'s welcome the list goes again (a pick survives it)', () => {
    const picks = [{ slot: 0, id: 62 }];
    const answers: unknown[] = [];
    const { net, server, welcome, requests } = page('classic', false, {
      picks: () => picks, loadoutAnswer: (kit, refused, request) => { answers.push({ kit, refused, request }); },
    });
    welcome();                                                  // a (re)join as a player: the list is sent again
    expect(requests()).toEqual([{ type: 'loadout', picks }]);
    net.requestLoadout([...picks, { slot: 2, id: 122 }]);
    expect(requests().at(-1)).toEqual({ type: 'loadout', picks: [...picks, { slot: 2, id: 122 }] });
    server({ type: 'loadout', kit: [62, 15, 122, 126, 194], refused: null });
    server({ type: 'loadout', kit: [62, 15, 122, 126, 194], refused: { reason: 'refused', at: 1 } });
    // Each answer is handed the request it answers (in order): the welcome's re-send, then the confirm's.
    expect(answers).toEqual([
      { kit: [62, 15, 122, 126, 194], refused: null, request: { list: picks } },
      { kit: [62, 15, 122, 126, 194], refused: { reason: 'refused', at: 1 }, request: { list: [...picks, { slot: 2, id: 122 }] } },
    ]);
    net.close();
  });

  it('no picks yet: the welcome sends nothing; a spectator never asks', () => {
    const { net, welcome, requests } = page('classic', false, { picks: () => [] });
    welcome();
    expect(requests()).toEqual([]);
    const s = page('classic', false, { picks: () => [{ slot: 0, id: 62 }] });
    s.welcome({ role: 'spectator', team: null });
    s.net.requestLoadout([{ slot: 0, id: 62 }]);
    expect(s.requests()).toEqual([]);
    net.close(); s.net.close();
  });

  it('its own spawn hands on the room\'s kit; another\'s is that body\'s kit, as the welcome\'s players are', () => {
    const { net, server, welcome, kitsSpawned, kits } = page('classic');
    welcome({ players: [{ id: 2, name: 'Foe', team: 'terrorist', kit: [57, 5, 121, 126, 255] }] });
    expect(kits.get(2)).toEqual([57, 5, 121, 126, 255]);
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0, kit: [62, 15, 122, 126, 194] });
    expect(kitsSpawned).toEqual([[62, 15, 122, 126, 194]]);
    server({ type: 'spawn', id: 2, at: [0, 0, 0], yaw: 0, after: 0, kit: [58, 5, 121, 126, 255] });
    expect(kits.get(2)).toEqual([58, 5, 121, 126, 255]);
    net.close();
  });

  it('another player\'s shot is drawn and heard by the record of the item it names', () => {
    const effects: string[] = [];
    const r552 = { ...HELD_RIFLE, name: '552', id: 57 };
    const { net, server, welcome } = page('classic', false, {
      roundEffects: (e) => { effects.push(e.weapon.name); },
      recordOf: (id) => (id === 57 ? r552 : null),
    });
    welcome();
    server({ type: 'joined', id: 2, name: 'Foe', team: 'terrorist' });
    server({ type: 'shot', id: 2, weapon: 57, from: [0, 0, 0], to: [1, 0, 0], normal: null, material: null });
    server({ type: 'shot', id: 2, weapon: 15, from: [0, 0, 0], to: [1, 0, 0], normal: null, material: null });
    for (let i = 0; i < 2; i++) net.frame(GAME_FRAME_DT, new PerspectiveCamera(), false);   // R4P-253: one shown a game frame
    expect(effects).toEqual(['552', HELD_SIDEARM.name]);       // an item without a record here: the side's slot that holds it
    net.close();
  });
});

describe('the kit of the page at a spawn (research 91 §4.3: FUN_00598b90 -> FUN_00599b60 -> FUN_00599f00)', () => {
  it('its own spawn refreshes the kit as the server does; another player spawn never; each round spawn again', () => {
    const { net, server, welcome, respawns } = page('classic');
    welcome();
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: null });
    expect(respawns).toHaveLength(0);
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
    expect(respawns).toHaveLength(1);
    server({ type: 'spawn', id: 2, at: [10, 0, 0], yaw: 0, after: 0 });
    expect(respawns).toHaveLength(1);                           // another player's spawn is theirs
    server({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 1, terrorist: 0 }, rounds: 11, epoch: 2, startTick: 0 });
    server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
    expect(respawns).toHaveLength(2);                           // a classic round's start is a spawn too
    net.close();
  });
});

describe('the Online line while the offline match runs (wave-3 carry-over: it read "single player: no server")', () => {
  it('the offline match (`./net/loopback`) reports offline, not off; a server match reports its connection', () => {
    expect(page('respawn', true).net.status().state).toBe('offline');
    expect(page('respawn').net.status().state).not.toMatch(/^off/);
  });
});
