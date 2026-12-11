import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { HELD_RIFLE, HELD_SIDEARM, ITEM } from '@s2u/scene';
import { slotSelectable } from '../src/equipment';
import type { ReplayRecord } from '../../match/src/replay/format';
import { asNetClient, ReplayClient, type LoadedSegment } from '../src/replay/replayClient';
import { ALPHA, BRAVO, body as replayBody, header } from './replayFixture';
import {
  AT_REST, DEFAULT_MODEL, DEFAULT_ROUND, HUD_COLOURS, HUD_LAYOUT, Hud, hudLayout, hudPass, ROUND_SCREEN_HIDES, SCOREBOARD_HIDES,
  SPECTATOR_HIDES, START_MENU_HIDES, TEAMMATE_HIDES, TIMER_BAR_FADE, timerBarFill, type HudModel,
} from '../src/hud';
import { pinnedMatchSocket } from '../src/connectHost';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { emptyFold, EVENT_CLASS, foldedJoin, foldEvent } from '../src/replay/fold';
import * as reticleModule from '../src/reticle';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

/**
 * ESCORT-TIMER-BAR (research 175 §4 item 3; match `extraction.ts` `ESCORT_TIMER_BAR_READING`): SEALcheck's set 0 command
 * 81, `HUD_START_DEFUSE_TIMER` -- 30 s on The Mixer and Foxhunt, 20 s on Guidance, counting down -- starts the HUD's
 * timer bar (`hudStartDefuseTimer` 0x219330 registers `g_fDefuseTime` as the weapons' timer). `BitmapReticule`'s Init
 * makes two untextured widgets in the reticle's third group: the box black at (532, 185)-(586, 201), the fill in the
 * HUD's text colour from (534, 187) to (534, 199); `TimerProgressTick` (0x213680) shows the box at 38.4 and the fill at
 * 100 while the timer runs, its right edge at (int)(534 + 50 x the share) -- the share 1 - left / max counting down,
 * left / max counting up -- and once let go fades both from the fill's alpha at 400 a second, hidden under 0. The
 * HUD's tick counts the time down by its frame and lets the timer go at 0 (`BitmapReticule::HudTick` 0x216770); the
 * local player's death clears it (`CZSealBody::OnDeath`, `CZWeapon::ClearTimer(0)`); a round's start hides it at once
 * (`HideTimer` 0x213610, from `CHUD::ReInit_Init`). (The decompilation's matched tree, `docs/atlas/decomp/tree/src`:
 * `Apps/FTS/hud_bitmapreticule.cpp`, `gamez/zfts/fts_mission.cpp`, `gamez/zseal/seal.cpp`.)
 */

const PS2 = { width: 640, height: 448 };
const PINNED = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
const SIZES: Record<string, { width: number; height: number }> = { white: { width: 1, height: 1 } };
const model = (over: Partial<HudModel> = {}): HudModel => ({ ...DEFAULT_MODEL, ...over });
const bar = (m: HudModel, frame = PS2) => hudLayout(frame, m, SIZES, AT_REST).quads.filter((q) => q.element === 'timerBar');
const edges = (q: { x: number; y: number; w: number; h: number }) => [q.x - q.w / 2, q.y - q.h / 2, q.x + q.w / 2, q.y + q.h / 2];

describe("the timer bar's widgets (BitmapReticule::Init, TimerProgressTick)", () => {
  it('draws the box 532-586 x 185-201 black at 38.4/128 and the fill from x 534 (50 px at full, its right edge truncated) over y 187-199, (128, 128, 128) at 100/128, untextured; nothing without a timer', () => {
    expect(HUD_LAYOUT.timerBar).toEqual({ box: { x: 532, y: 185, w: 54, h: 16 }, fill: { x: 534, y: 187, w: 50, h: 12 } });
    expect(HUD_COLOURS.timerBox).toEqual([0, 0, 0, 38.4 / 128]);
    expect(HUD_COLOURS.timerFill).toEqual([128 / 255, 128 / 255, 128 / 255, 100 / 128]);
    const [box, fill] = bar(model({ timerBar: { fill: 0.5 } }));
    expect(box!.texture).toBe('white');
    expect(edges(box!)).toEqual([532, 185, 586, 201]);
    expect(box!.rgba).toEqual([0, 0, 0, 38.4 / 128]);
    expect(edges(fill!)).toEqual([534, 187, 559, 199]);                          // 534 + 50 x 0.5
    expect(fill!.rgba).toEqual([128 / 255, 128 / 255, 128 / 255, 100 / 128]);
    expect(edges(bar(model({ timerBar: { fill: 1 } }))[1]!)).toEqual([534, 187, 584, 199]);
    expect(edges(bar(model({ timerBar: { fill: 0.999 } }))[1]!)).toEqual([534, 187, 583, 199]);   // (int)(534 + 49.95)
    expect(bar(model({ timerBar: { fill: 0 } })).map(edges)).toEqual([[532, 185, 586, 201]]);      // the box alone
    expect(bar(model())).toEqual([]);
    expect(bar(model({ timerBar: null }))).toEqual([]);
    // A wide native frame keeps its place by the reticle's centre (the console's frame is 4:3), scaled by the height.
    const wide = bar(model({ timerBar: { fill: 0.5 } }), { width: 1792, height: 896 });
    expect(edges(wide[0]!)).toEqual([896 + 212 * 2, 370, 896 + 266 * 2, 402]);
  });

  it("the share: 1 - left / max counting down (the escort's), left / max counting up", () => {
    expect(timerBarFill(30, 30, false)).toBe(0);
    expect(timerBarFill(15, 30, false)).toBe(0.5);
    expect(timerBarFill(3, 30, false)).toBeCloseTo(0.9, 12);
    expect(timerBarFill(3, 30, true)).toBeCloseTo(0.1, 12);
    expect(timerBarFill(-1, 30, false)).toBe(1);                                  // the clamp at 0 (`bomb_timer < 0 ? 0`)
  });

  it("Hud.setTimerBar: drawn while fed; fed null, both widgets fade from the fill's 100 at 400 a second, the box taking the fill's alpha and the fill its last width", () => {
    expect(TIMER_BAR_FADE).toEqual({ from: 100, perSecond: 400 });
    const hud = new Hud();
    expect(hud.state().model.timerBar ?? null).toBeNull();
    hud.setTimerBar(0.25);
    expect(hud.state().model.timerBar).toEqual({ fill: 0.25 });
    hud.step(1 / 60);
    expect(hud.state().model.timerBar).toEqual({ fill: 0.25 });
    hud.setTimerBar(0.5);
    hud.setTimerBar(null);                                                        // the timer let go
    hud.step(1 / 60);
    expect(hud.state().model.timerBar!.fill).toBe(0.5);
    expect(hud.state().model.timerBar!.fade).toBeCloseTo(100 - 400 / 60, 9);
    const [box, fill] = bar(hud.state().model);
    expect(box!.rgba[3]).toBeCloseTo((100 - 400 / 60) / 128, 9);
    expect(fill!.rgba[3]).toBeCloseTo((100 - 400 / 60) / 128, 9);
    hud.setTimerBar(null);                                                        // fed null each frame: the fade runs on
    hud.step(0.2);
    expect(hud.state().model.timerBar!.fade).toBeCloseTo(100 - 400 / 60 - 80, 9);
    hud.step(0.05);
    expect(hud.state().model.timerBar ?? null).toBeNull();                        // under 0: hidden
  });

  it("the reticle's draw test (FUN_00218da0 D:L71187-71193) never hides the bar: the HELD type always passes it -- ChangeReticule (D:L69279-69280) stores a type only at -1 or a non-zero handle, the teardown (D:L71253) sets -1 -- so a set whose fixed bitmap is missing keeps the bar drawn", () => {
    // The fold-1 gate tested the type ASKED against the map's bitmaps; the original refuses that change and draws under
    // the type it holds. With no false case left the gate is gone: no hook, no model field, no layout test.
    expect('reticleGroupDraws' in reticleModule).toBe(false);
    expect('RETICLE_NO_SET_DRAW_READING' in reticleModule).toBe(false);
    expect('groupDraws' in reticleModule.Reticle.prototype).toBe(false);
    const hud = new Hud() as Hud & { setReticleDraws?: unknown };
    expect(hud.setReticleDraws).toBeUndefined();
    // A frame whose asked set's fixed bitmap the map's HUD lacks (the fold-1 gate's false): the bar draws.
    expect(bar({ ...model({ timerBar: { fill: 0.5 } }), reticleDraws: false } as HudModel)).toHaveLength(2);
    expect(bar(model({ timerBar: { fill: 0.5 } }))).toHaveLength(2);
  });

  it("a round's start takes it down at once, no fade (HideTimer, from CHUD::ReInit_Init)", () => {
    const hud = new Hud();
    hud.setTimerBar(0.5);
    hud.startRound(DEFAULT_ROUND);
    expect(hud.state().model.timerBar ?? null).toBeNull();
  });

  it("hidden with the reticle's groups: the scoreboard and SPECTATOR HUD off, the START menu's hide-all, a round screen, a spectator's and a dead teammate-watcher's view", () => {
    for (const set of [SCOREBOARD_HIDES, START_MENU_HIDES, SPECTATOR_HIDES, TEAMMATE_HIDES, ROUND_SCREEN_HIDES]) expect(set.has('timerBar')).toBe(true);
    const shown = (m: HudModel) => hudPass(PS2, m, SIZES, AT_REST, false, null).quads.some((q) => q.element === 'timerBar');
    expect(shown(model({ timerBar: { fill: 0.5 } }))).toBe(true);
    expect(shown(model({ timerBar: { fill: 0.5 }, scoreboard: true }))).toBe(false);
    expect(shown(model({ timerBar: { fill: 0.5 }, spectatorHud: false }))).toBe(false);
    expect(shown(model({ timerBar: { fill: 0.5 }, startMenu: true }))).toBe(false);
  });
});

/** A page on a fake socket, a real HUD, the welcome's seat id 1; `welcome` extra fields for the welcome sent first. */
function pageOf(welcome: Record<string, unknown> = {}) {
  let socket: WebSocketLike | null = null;
  const hud = new Hud();
  const menu = { open: false };                                                   // the page's `menuOpen` (START, ...)
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    hydrateCorpse: () => undefined, markGhost: () => undefined,                // the join envelope's sinks
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
    menuOpen: () => menu.open,
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP52', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 1, version: 19, map: 'MP52', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] }, ...welcome,
  } as unknown as ServerEvent);
  /** One frame of the page's loop: the page's frame, then the HUD's (`main.ts`, `matchMount.ts`). */
  const frame = (dt: number): void => { net.frame(dt, {} as never, false); hud.step(dt); };
  const shown = () => hud.state().model.timerBar ?? null;
  return { net, server, frame, shown, hud, menu };
}

/**
 * A page adopting a live client whose room's tick (`serverTick`) the test runs: `frame(dt, ticks)` moves it `ticks` (by
 * default the frame's own time in ticks) and runs one frame; `flags.menu` the page's `menuOpen`, `flags.loading` its
 * `loadingHeld` (the loading hold inside it). The welcome at `tick` with `welcome`'s extra fields, then `events`.
 */
function adoptedPage(tick: number, events: ServerEvent[], welcomeExtra: Record<string, unknown> = {}) {
  const room = { tick };
  const flags = { menu: false, loading: false };
  const hud = new Hud();
  const client = new Proxy({
    on: () => () => undefined, serverTick: () => room.tick, id: 1, role: 'player', bodies: () => [],
  } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : () => undefined) });
  const walk = new Proxy({ mode: () => 'walk', isDead: () => false } as Record<string, unknown>, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as WalkMode;
  const remote = new Proxy({ bodies: () => [] } as Record<string, unknown>, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as RemotePlayers;
  const welcome = {
    type: 'welcome', id: 1, version: 19, map: 'MP52', tick, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] }, ...welcomeExtra,
  } as unknown as ServerEvent;
  const deps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    menuOpen: () => flags.menu, loadingHeld: () => flags.loading,
    game: { id: 1, ticket: 'tkt', pinned: PINNED, holds: () => {}, ended: () => {}, adopt: { client, events: [welcome, ...events] } },
    socket: () => { throw new Error('no second socket'); },
  } as unknown as NetPageDeps;
  const net = new NetPage(deps, PINNED.url, 'MP52', 'Tester', undefined, false, 'classic');
  const frame = (dt: number, ticks = dt * TICK_HZ): void => { room.tick += ticks; net.frame(dt, {} as never, false); hud.step(dt); };
  const shown = () => hud.state().model.timerBar ?? null;
  return { net, frame, shown, room, flags };
}

describe("the page draws the room's timer bar (`timerBar`)", () => {
  it('fills over its seconds from the gate (counting down: empty to full), then lets go and fades', () => {
    const p = pageOf();
    p.server({ type: 'timerBar', seconds: 30, countUp: false, at: 100 } as ServerEvent);
    p.frame(1);
    expect(p.shown()!.fill).toBeCloseTo(1 / 30, 9);
    expect(p.shown()!.fade).toBeUndefined();
    p.frame(14);
    expect(p.shown()).toEqual({ fill: 0.5 });
    p.frame(14.75);
    expect(p.shown()!.fill).toBeCloseTo(29.75 / 30, 9);
    p.frame(0.25);                                                                // 30 s: the timer let go, its fade begun
    expect(p.shown()!.fade).toBe(0);                                             // 100 - 400 x 0.25: not yet under 0
    expect(p.shown()!.fill).toBeCloseTo(29.75 / 30, 9);                         // the last width kept through the fade
    p.frame(0.25);
    expect(p.shown()).toBeNull();
    p.frame(1);
    expect(p.shown()).toBeNull();                                                 // once a start: nothing after
  });

  it("a late joiner's welcome draws the time left from the gate's tick", () => {
    const p = pageOf({ tick: 6000, timerBar: { seconds: 30, countUp: false, at: 5100 } });
    p.frame(0.5);
    expect(p.shown()!.fill).toBeCloseTo(15.5 / 30, 9);                           // (6000 - 5100) / 60 and the frame's half second
    const late = pageOf({ tick: 9000, timerBar: { seconds: 30, countUp: false, at: 5100 } });
    late.frame(0.1);
    expect(late.shown()).toBeNull();                                              // run out before the join: none
  });

  it("the review's F1: a welcome (a reconnect, a replay's seek) whose join envelope has this seat's corpse dead since the gate draws none; dead before the gate, it does", () => {
    const join = (age: number) => ({ v: 1, projectiles: [], corpses: [{ id: 1, clip: null, age }], ghosts: [] });
    const after = pageOf({ tick: 6000, timerBar: { seconds: 30, countUp: false, at: 5100 }, join: join(300) });   // died at 5700
    after.frame(0.5);
    expect(after.shown()).toBeNull();
    const before = pageOf({ tick: 6000, timerBar: { seconds: 30, countUp: false, at: 5100 }, join: join(1200) });  // died at 4800
    before.frame(0.5);
    expect(before.shown()!.fill).toBeCloseTo(15.5 / 30, 9);
    const other = pageOf({ tick: 6000, timerBar: { seconds: 30, countUp: false, at: 5100 }, join: { ...join(300), corpses: [{ id: 2, clip: null, age: 300 }] } });
    other.frame(0.5);
    expect(other.shown()!.fill).toBeCloseTo(15.5 / 30, 9);                       // another's corpse: the seat's own bar stays
  });

  it("the live path: the room's tick rules each frame (`serverTick`), the gate's tick its start", () => {
    const p = adoptedPage(5100 + 15 * TICK_HZ, [{ type: 'timerBar', seconds: 30, countUp: false, at: 5100 } as ServerEvent]);
    p.frame(5);                                                                     // adopted 15 s past the gate; the room 5 s on
    expect(p.shown()!.fill).toBeCloseTo(20 / 30, 9);
    p.room.tick = 5100 + 29 * TICK_HZ;                                              // a frame of 1/60 s, the room 9 s on (a stalled tab)
    p.frame(1 / 60, 0);
    expect(p.shown()!.fill).toBeCloseTo(29 / 30, 9);
    p.frame(0.98);
    expect(p.shown()!.fade).toBeUndefined();
    p.frame(0.03);
    expect(p.shown()!.fade).toBeDefined();                                          // 30 s of the room's time: let go
  });

  it("FIX A: a menu held N s ends the bar N s late on the room's tick too: the ticks that pass under the menu are held", () => {
    const p = adoptedPage(5100, [{ type: 'timerBar', seconds: 30, countUp: false, at: 5100 } as ServerEvent]);
    p.frame(10);
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 9);
    p.flags.menu = true;                                                            // START for 8 s: the room runs on, the HUD's clock stands
    for (let i = 0; i < 8; i++) p.frame(1);
    p.flags.menu = false;
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 9);
    p.frame(19.5);
    expect(p.shown()!.fill).toBeCloseTo(29.5 / 30, 9);                              // 37.5 s of the room since the gate, 29.5 counted
    p.frame(0.25);
    expect(p.shown()!.fade).toBeUndefined();
    p.frame(0.25);
    expect(p.shown()!.fade).toBeDefined();                                          // 30 s counted: 8 s after the room's 30
  });

  it("fold 3 (cx-979-d2, Fable E2): a backward serverTick correction under a held menu (1200 -> 1194 -> 1200) is held once: the bar stands through the pause and ends as with none", () => {
    const run = (correct: boolean) => {
      const p = adoptedPage(5100, [{ type: 'timerBar', seconds: 30, countUp: false, at: 5100 } as ServerEvent]);
      p.frame(10);                                                                  // the room 10 s past the gate
      p.flags.menu = true;
      const fills: number[] = [];
      for (let i = 0; i < 4; i++) { p.frame(1); fills.push(p.shown()!.fill); }
      p.frame(1 / 60, correct ? -6 : 0); fills.push(p.shown()!.fill);               // a late snapshot re-bases the estimate 6 ticks back
      p.frame(1 / 60, correct ? 6 : 0); fills.push(p.shown()!.fill);                // ... and the extrapolation recovers them
      for (let i = 0; i < 4; i++) { p.frame(1); fills.push(p.shown()!.fill); }
      p.flags.menu = false;
      p.frame(10);
      return { fills, fill: p.shown()!.fill };
    };
    const corrected = run(true);
    const plain = run(false);
    for (const f of corrected.fills) expect(f).toBeCloseTo(10 / 30, 9);             // the bar does not move while paused
    expect(corrected.fill).toBeCloseTo(20 / 30, 9);
    expect(corrected.fill).toBeCloseTo(plain.fill, 9);                              // the same seconds left as with no correction
  });

  it("fold 3 (cx-979-d2, Fable E2): a pause begun with the room's tick a few ticks before the gate holds only the ticks past the gate", () => {
    const p = adoptedPage(5100, [{ type: 'timerBar', seconds: 30, countUp: false, at: 5100 } as ServerEvent]);
    p.frame(1 / 60, -6);                                                            // a correction: the estimate 6 ticks before the gate
    p.flags.menu = true;
    p.frame(1 / 60, 3);                                                             // still before the gate
    expect(p.shown()!.fill).toBeCloseTo(0, 9);
    p.frame(1 / 60, 3);                                                             // at the gate
    for (let i = 0; i < 5; i++) { p.frame(1); expect(p.shown()!.fill).toBeCloseTo(0, 9); }
    p.flags.menu = false;
    p.frame(15);
    expect(p.shown()!.fill).toBeCloseTo(15 / 30, 9);                                // 20 s of the room past the gate, 5 held
  });

  it("FIX A (the review's D3): a reconnect's loading hold is not a menu: an 8 s load ends the bar on the room's time", () => {
    const p = adoptedPage(5100 + 5 * TICK_HZ, [], { timerBar: { seconds: 30, countUp: false, at: 5100 } });
    p.flags.menu = true;                                                            // the hold is in the page's `menuOpen`
    p.flags.loading = true;                                                         // ... and is the loading hold (`loadingHeld`)
    for (let i = 0; i < 8; i++) p.frame(1);
    p.flags.menu = false;
    p.flags.loading = false;
    p.frame(1 / 60, 0);
    expect(p.shown()!.fill).toBeCloseTo(13 / 30, 9);                                // 5 s before the join, 8 s of load: the room's 13
    p.frame(16.9);
    expect(p.shown()!.fade).toBeUndefined();
    p.frame(0.2);
    expect(p.shown()!.fade).toBeDefined();                                          // the room's 30 s: not 8 s late
  });

  it('FIX A: counting up reads the same clock, its share left / max', () => {
    const p = adoptedPage(5100, [{ type: 'timerBar', seconds: 30, countUp: true, at: 5100 } as ServerEvent]);
    p.frame(6);
    expect(p.shown()!.fill).toBeCloseTo(24 / 30, 9);
  });

  it("the menu pause (HudTick: the countdown only while FUN_002aa890 holds and the menu state is 0 or 1): a menu held open N s ends the bar N s later", () => {
    const p = pageOf();
    p.server({ type: 'timerBar', seconds: 30, countUp: false, at: 100 } as ServerEvent);
    p.frame(10);
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 9);
    p.menu.open = true;                                                              // START (state 3) for 8 s: the clock stands
    for (let i = 0; i < 8; i++) p.frame(1);
    p.menu.open = false;
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 9);
    p.frame(19.5);
    expect(p.shown()!.fill).toBeCloseTo(29.5 / 30, 9);                               // 38 s since the gate, 29.5 counted
    p.frame(0.25);
    expect(p.shown()!.fade).toBeUndefined();
    p.frame(0.25);
    expect(p.shown()!.fade).toBeDefined();                                           // 30 s counted, 8 s late
  });

  it("the local player's death lets it go (CZSealBody::OnDeath, CZWeapon::ClearTimer(0)): it fades, and does not come back", () => {
    const p = pageOf();
    p.server({ type: 'timerBar', seconds: 30, countUp: false, at: 100 } as ServerEvent);
    p.frame(6);
    p.server({ type: 'kill', victim: 2, killer: null, how: 'fall' } as ServerEvent);   // another's death: nothing
    p.frame(0.01);
    expect(p.shown()!.fade).toBeUndefined();
    p.server({ type: 'kill', victim: 1, killer: null, how: 'fall' } as ServerEvent);
    p.frame(0.01);
    expect(p.shown()!.fade).toBeDefined();
    p.frame(1);
    expect(p.shown()).toBeNull();
    p.frame(5);
    expect(p.shown()).toBeNull();
  });

  it("the one timer slot: the local player's own timed charge registers its fuse (FUN_005bc730 -> FUN_003d0060) and the escort's bar goes for good", () => {
    const p = pageOf();
    p.server({ type: 'timerBar', seconds: 30, countUp: false, at: 100 } as ServerEvent);
    p.frame(5);
    p.net.throwEvent('Claymore', [0, 0, 0], [0, 0, -1], {});                    // a claymore registers no fuse: the bar runs on
    p.frame(0.01);
    expect(p.shown()!.fade).toBeUndefined();
    p.net.throwEvent('C4', [0, 0, 0], [0, 0, -1], { target: 3 });               // the page's own C4 set down: item 151, timed
    p.frame(0.01);
    expect(p.shown()!.fade).toBeDefined();
    p.frame(1);
    expect(p.shown()).toBeNull();
    p.frame(5);
    expect(p.shown()).toBeNull();                                                 // the escort's registration does not resume
  });

  it("FIX C (the review's D2): item 152, the satchel, also registers a real fuse (FUN_005bc730 D:L473967-473971) but the page never places one: not selectable, not a hand item", () => {
    expect(ITEM.SATCHEL).toBe(152);
    expect(slotSelectable(ITEM.SATCHEL, { claymoresDown: 0, roundsFor: () => 0 })).toBe(false);   // equipment.ts: refused with C4 and MPBOMB
    expect(slotSelectable(ITEM.CLAYMORE, { claymoresDown: 0, roundsFor: () => 0 })).toBe(true);   // the check itself live
  });

  it("a round's start takes it down at once", () => {
    const p = pageOf();
    p.server({ type: 'timerBar', seconds: 30, countUp: false, at: 100 } as ServerEvent);
    p.frame(3);
    expect(p.shown()).not.toBeNull();
    p.server({ type: 'roundStart', round: 2, rounds: 11, seconds: 360, wins: { seal: 1, terrorist: 0 }, epoch: 1, startTick: 9000 } as unknown as ServerEvent);
    expect(p.shown()).toBeNull();
    p.frame(1);
    expect(p.shown()).toBeNull();
  });
});

describe('a replay seek past the gate (the fold)', () => {
  it("the timerBar event is stateful: the folded welcome carries it as the room's welcome does; a round's start drops it", () => {
    expect(EVENT_CLASS.timerBar).toBe('stateful');
    const s = emptyFold();
    foldEvent(s, { type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 0, startTick: 100 } as ServerEvent, 100, TICK_HZ);
    expect(foldedJoin(s, 4000, TICK_HZ, []).welcome.timerBar).toBeUndefined();
    foldEvent(s, { type: 'timerBar', seconds: 30, countUp: false, at: 5100 } as ServerEvent, 5100, TICK_HZ);
    expect(foldedJoin(s, 6000, TICK_HZ, []).welcome.timerBar).toEqual({ seconds: 30, countUp: false, at: 5100 });
    foldEvent(s, { type: 'roundStart', round: 2, seconds: 360, wins: { seal: 1, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 9000 } as ServerEvent, 9000, TICK_HZ);
    expect(foldedJoin(s, 9500, TICK_HZ, []).welcome.timerBar).toBeUndefined();
  });
});

/** A segment of `end` ticks: Alpha and Bravo, `events` at their ticks before that tick's snapshot, a snapshot every 2 ticks. */
function timerSegment(events: readonly [number, ServerEvent][], end = 4800): LoadedSegment {
  const h = header({ map: 'MP52' });
  const records: ReplayRecord[] = [{ kind: 'header', header: h }, { kind: 'players', tick: 0, players: [ALPHA, BRAVO] }];
  for (let tick = 0; tick <= end; tick++) {
    for (const [t, event] of events) if (t === tick) records.push({ kind: 'event', tick, event });
    if (tick % 2 === 0) records.push({ kind: 'snap', tick, bodies: [replayBody(1, tick), replayBody(2, -tick)] });
  }
  records.push({ kind: 'end', tick: end, reason: 'closed' });
  return { header: h, records, truncated: false };
}

/**
 * A watcher's NetPage on a ReplayClient (netPageClock's `replayPage`), a real HUD; `wait(ms)` the wall on, then a frame;
 * `menu.open` the page's `menuOpen` (the watcher's START menu, `./main`'s replay mount).
 */
async function replayTimerPage(seg: LoadedSegment) {
  let wall = 0;
  const menu = { open: false };
  const replay = new ReplayClient(Promise.resolve(seg), { name: 'Watcher', map: 'MP52', now: () => wall });
  const hud = new Hud();
  const loose = <T>(o: Record<string, unknown>): T => new Proxy(o, { get: (t, k: string) => (k in t ? t[k] : () => undefined) }) as unknown as T;
  const deps = {
    walk: loose<WalkMode>({ mode: () => 'fly', isDead: () => false, feet: () => [0, 0, 0] }),
    remote: loose<RemotePlayers>({ bodies: () => [], feet: () => null, playerType: () => 0 }),
    hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    client: () => asNetClient(replay),
    menuOpen: () => menu.open, loadingHeld: () => false,
  } as unknown as NetPageDeps;
  const net = new NetPage(deps, 'replay:', 'MP52', 'Watcher', undefined, true, 'classic');
  await replay.ready;
  const camera = new PerspectiveCamera();
  const frame = (dt = 1 / 60): void => { replay.advance(); net.frame(dt, camera, false); hud.step(dt); };
  return {
    replay, frame, menu,
    wait: (ms: number): void => { wall += ms; frame(ms / 1000); },
    shown: () => hud.state().model.timerBar ?? null,
  };
}

describe("FIX A (the Codex delta's blocking finding): a replay's bar follows its playhead's tick, not the frame's time x dtScale", () => {
  const gate: [number, ServerEvent] = [600, { type: 'timerBar', seconds: 30, countUp: false, at: 600 } as ServerEvent];

  it('paused, it stands; stepped forward N snapshots (2 ticks each), it moves by those ticks', async () => {
    const p = await replayTimerPage(timerSegment([gate]));
    p.wait((1200 * 1000) / TICK_HZ);                                                // to tick 1200: 10 s past the gate
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 6);
    p.replay.pause();
    p.wait(5000);
    expect(p.shown()!.fill).toBeCloseTo(10 / 30, 6);                                // paused: the playhead stands, so does the bar
    for (let i = 0; i < 60; i++) { p.replay.step(1); p.frame(); }                   // 60 steps: 120 ticks, 2 s of the room
    expect(p.shown()!.fill).toBeCloseTo(12 / 30, 6);
    p.replay.play();
    p.wait(1000);
    expect(p.shown()!.fill).toBeCloseTo(13 / 30, 6);                                // resumed from the stepped place: no error carried
  });

  it('at 4x it runs at 4x; a seek re-derives it from the folded welcome', async () => {
    const p = await replayTimerPage(timerSegment([gate]));
    p.wait((900 * 1000) / TICK_HZ);                                                 // 5 s past the gate
    p.replay.speed(4);
    p.wait(1000);                                                                   // 4 s of the room
    expect(p.shown()!.fill).toBeCloseTo(9 / 30, 6);
    p.replay.speed(1);
    p.replay.seek(600 + 20 * TICK_HZ);
    p.frame();
    expect(p.shown()!.fill).toBeCloseTo(20 / 30, 3);
    p.replay.seek(600 + 2 * TICK_HZ);                                               // back: the bar from the welcome again
    p.frame();
    expect(p.shown()!.fill).toBeCloseTo(2 / 30, 3);
  });
});

describe("fold 3b (R291 (2), a browser adaptation): on a replay the watcher's menu holds nothing -- the bar follows the playhead", () => {
  const gate: [number, ServerEvent] = [600, { type: 'timerBar', seconds: 30, countUp: false, at: 600 } as ServerEvent];

  it('the START menu open for 4 s of playhead: the bar falls with the playhead exactly as with the menu closed', async () => {
    const shut = await replayTimerPage(timerSegment([gate]));
    const held = await replayTimerPage(timerSegment([gate]));
    for (const p of [shut, held]) p.wait((900 * 1000) / TICK_HZ);                   // to tick 900: 5 s past the gate
    held.menu.open = true;
    for (let i = 0; i < 4; i++) for (const p of [shut, held]) p.wait(1000);         // 4 s of playhead, menu up on one
    expect(held.shown()!.fill).toBeCloseTo(9 / 30, 6);
    expect(held.shown()!.fill).toBeCloseTo(shut.shown()!.fill, 6);
    held.menu.open = false;
    for (const p of [shut, held]) p.wait(2000);
    expect(held.shown()!.fill).toBeCloseTo(11 / 30, 6);
    expect(held.shown()!.fill).toBeCloseTo(shut.shown()!.fill, 6);
  });
});
