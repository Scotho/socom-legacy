// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, MotionClip, SpawnSlot, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { packGround, WalkMode } from '../src/walk';
import { NetClient } from '../src/net/client';
import { LoopbackMatch, simMapOfLoaded } from '../src/net/loopback';
import { lookContextOf } from '../src/net/lookGate';
import { BAKED_LOADOUT, kitRecords } from '../src/loadout';
import { PROTOCOL_VERSION } from '../src/net/protocol';
import { Play } from '../src/play';
import { VictoryPage } from '../src/victory';
import type { VictoryData } from '../src/victoryData';
import type { ActionEndReason, SwapProgress, Walker } from '../src/mover';
import { Kit, type Firearm } from '../src/kit';

/**
 * PAR-37 (research 251 section 9, the PARITY-1 close's owed item): the page's commands after the dance's `seq` are run
 * again under the dance once the page hears it, from the mover state kept at that command, through the room's own
 * `MoverSim` -- so the page and the room agree on the dance's life, the stance, the weapon and the position. Each case
 * is a pair: the page's real `WalkMode` and `VictoryPage` against the loopback room, both fed the same commands, the
 * request at S (the room's last command run when it takes it) and the room's answer held on the way down until the page
 * has sent more commands (the window), then heard. The dance is the synthetic `victory_funky` of `victoryNet.test.ts`.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const ground = () => packGround(PARAMS, [FLOOR], OWNERS);
const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
  side, index, position: [x, 0, z], onFloor: true, step: 2, facing: [1, 0], loc: { map: 0, x: 0, z: 0 },
});

/**
 * LATER 1773 (R28): a synthetic RODEO (no disc) -- 85 keys whose root walks `RODEO_STEP` units a key along X, fast enough
 * that the body's velocity under the dance is over `reloadMoving`'s 20 u/s, as the rodeo's own root runs for about half a
 * second (research 303; LATER 1773).
 */
const RODEO_STEP = 1.5;
/** R39: the root stops moving after key `holdAt` (the rodeo's moving stretch, then a still one): a later reload is still. */
function danceClip(holdAt = Infinity): MotionClip {
  const n = 85, t = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const k = Math.min(i, holdAt); t[3 * i] = RODEO_STEP * k; t[3 * i + 2] = i < holdAt ? 3 * Math.sin(i / 9) : 3 * Math.sin(holdAt / 9); }
  return { name: 'victory_funky', version: 5, duration: n / 30, frameCount: n, rate: 30, unknown10: -1, unknown14: 1, parts: [{ name: 'skel_root', translations: t }] } as unknown as MotionClip;
}
const victoryOf = (holdAt = Infinity): VictoryData => ({
  missing: [],
  variants: [{ name: 'victory_funky', weight: 1, clip: danceClip(holdAt), motion: { playback: 2.5, looped: false, noFire: 1 } as VictoryData['variants'][number]['motion'] }],
});
let VICTORY: VictoryData = victoryOf();
const LOADED = () => ({ path: 'RUN/MP99.ZDB', name: 'FLAT', ground: ground(), slots: [slot(0, 0, -100, 0), slot(1, 0, 100, 0)], respawns: [slot(0, 0, -300, 0)], doors: [], victory: VICTORY });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

class Seat {
  send(): void {}
  close(): void {}
}

type Message = { data: unknown };
type Listener = ((ev: Message) => void) | null;

async function rig() {
  const match = new LoopbackMatch(simMapOfLoaded(LOADED()), null, { auto: false, random: () => 0.5 });
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c);
  const walk = new WalkMode(fly);
  walk.setGround(ground(), [0, 0, 0]);
  fly.setPose({ x: -100, y: 40, z: 0, yaw: 0, pitch: 0 });
  const stick = { forward: 0, right: 0 };
  fly.groundWish = () => ({ forward: stick.forward, right: stick.right, boost: false });
  const records = kitRecords(null, BAKED_LOADOUT);
  walk.setLookContext((w) => lookContextOf(records[w]));
  // The down-link, held on demand: what the room sends from the request on waits, in order, until released. The up-link's
  // command frames likewise (`up`): the request, a JSON event, goes at once, so the room takes it behind the page.
  let sock: { onmessage: Listener } | null = null;
  const up = { holding: false, held: [] as Uint8Array[] };
  const socket = (url: string) => {
    const s = match.socket(url), send = s.send.bind(s);
    s.send = (data: string | Uint8Array) => { if (up.holding && typeof data !== 'string') up.held.push(data); else send(data); };
    sock = s as unknown as { onmessage: Listener };
    return s;
  };
  const upRelease = (): void => { up.holding = false; for (const d of up.held.splice(0)) match.room.binary(client.id, d); };
  const client = new NetClient({ url: 'loopback:', map: 'MP99', name: 'Solo', socket }, walk);
  const down = { holding: false, held: [] as Message[] };
  const victory = new VictoryPage({ client: () => client, map: () => ({ victory: VICTORY }), play: new Play(), walk, release: () => {} });
  client.on((ev) => victory.event(ev));
  await flush();
  const inner = sock!.onmessage!;
  sock!.onmessage = (ev) => { if (down.holding) down.held.push(ev); else inner(ev); };
  const run = async (n: number, each?: () => void): Promise<void> => {
    for (let i = 0; i < n; i++) { each?.(); fly.update(1 / 60); walk.frame(1 / 60); match.step(); await flush(); }
  };
  await run(60);
  const room = match.room;
  room.hello(99, new Seat(), { type: 'hello', version: PROTOCOL_VERSION, name: 'Other', map: 'MP99' });
  room.text(99, { type: 'ready' });
  await run(30);
  const player = room.player(client.id)!, other = room.player(99)! as unknown as { team: string; alive: boolean; diedAt: number; sim: typeof player.sim };
  other.team = player.team === 'seal' ? 'terrorist' : 'seal';       // the fixture's: the corpse an enemy's
  /** The corpse laid 20 units off the room's mover, where it stands now. */
  const corpseNear = (): void => {
    const at = player.sim.walker.state;
    Object.assign(other.sim.walker.state, { x: at.x, y: at.y, z: at.z + 20 });
    other.alive = false; other.diedAt = room.tick;
  };
  corpseNear();
  await run(2);
  const page = (): Walker => walk['walker']!;
  const ends = { page: [] as ActionEndReason[], room: [] as ActionEndReason[] };
  walk.onActionEnd((e) => { if (e.body?.source === 'victory') ends.page.push(e.reason); });
  player.sim.walker.onActionEnd((e) => { if (e.body?.source === 'victory') ends.room.push(e.reason); });
  /** The request at S: the room takes it now, after the last command it ran; its answer is held from here. */
  const ask = (): number => {
    expect(victory.state().offer).toBe('available');
    down.holding = true;
    expect(victory.fire()).toBe(true);
    expect(player.sim.walker.victoryMotion).not.toBeNull();            // the room's dance began after S
    return player.sim.seq;
  };
  /** The room's answer heard: the held messages delivered up to the dance's start (`victory` with a clip). */
  const hear = async (): Promise<void> => {
    down.holding = false;
    while (down.held.length) {
      const m = down.held.shift()!;
      inner(m);
      if (typeof m.data === 'string' && (JSON.parse(m.data) as { type: string; clip?: unknown }).type === 'victory') break;
    }
    await flush();
  };
  /** Everything held on the way down delivered at once: the dance's start and what followed it in one batch. */
  const hearAll = async (): Promise<void> => {
    down.holding = false;
    while (down.held.length) inner(down.held.shift()!);
    await flush();
  };
  /** The rest of what was held (the room's stop, the snapshots), delivered. */
  const rest = async (): Promise<void> => {
    while (down.held.length) inner(down.held.shift()!);
    await flush();
  };
  /** The page against the room, after the room ran the page's last command. */
  const agree = (): void => {
    const p = page(), r = player.sim.walker;
    expect(player.sim.seq).toBe(client.lastSeq());
    expect({ dancing: p.victoryMotion !== null, ends: ends.page }).toEqual({ dancing: r.victoryMotion !== null, ends: ends.room });
    expect({ stance: p.stance, pending: p.pendingStance }).toEqual({ stance: r.stance, pending: r.pendingStance });
    expect(walk.hand()).toBe(player.sim.weapon);
    expect(Math.hypot(p.state.x - r.state.x, p.state.y - r.state.y, p.state.z - r.state.z)).toBeLessThan(0.01);
  };
  return { down, fly, walk, match, client, player, run, victory, stick, ask, hear, hearAll, rest, agree, page, ends, corpseNear, up, upRelease };
}

import { reloadMoving } from '../src/reloadClip';

/**
 * LATER 1773, R28 (the controller's, 2026-11-29T21:38Z; the Codex second read cx-1773-dance, FAIL high): the room keeps the
 * dance through a reload taken while the body moves (room.ts: `stopVictory` only if `!reloadMoving(v)` at the reload's
 * command -- CZSealBody::Reload's still test, r0001 `FUN_005a82e0` D:L462925-462926, r0004 `FUN_005ae000`
 * D4:L503998-503999), and the page must agree -- both its live stop (`VictoryPage.reloaded`) and the pending dance's
 * replay (`WalkMode` `danceStopAt`). REDs before the fix: the page stopped its dance on every reload.
 */
describe('LATER 1773 (R28): a reload under a moving dance -- the page keeps the dance as the room does', () => {
  it("the rig: the rodeo's root moves the room's body past reloadMoving (the control)", async () => {
    const r = await rig();
    r.ask();
    await r.hear();
    await r.run(6);
    const s = r.player.sim.walker.state;
    expect(r.player.sim.walker.victoryMotion).not.toBeNull();
    expect(reloadMoving(s.vx, s.vy, s.vz), `the room's body under the dance: (${s.vx.toFixed(2)}, ${s.vz.toFixed(2)})`).toBe(true);
  });

  it('live: a reload while the dance plays and moves -- the room keeps it, so does the page (RED: the page stopped it)', async () => {
    const r = await rig();
    r.ask();
    await r.hear();
    await r.run(6);
    r.agree();
    // The body's clip: the rig's Play has no clips (its dance stays pending), so the stop is counted, not read off it.
    const play = (r.victory as unknown as { d: { play: { stopVictory(): void } } }).d.play;
    let bodyStops = 0;
    const stopVictory = play.stopVictory.bind(play);
    play.stopVictory = () => { bodyStops++; stopVictory(); };
    r.client.send({ type: 'reload', seq: r.client.lastSeq() });
    r.victory.reloaded();
    await r.run(4);
    expect(r.player.sim.walker.victoryMotion, 'the room keeps the dance').not.toBeNull();
    expect(r.page().victoryMotion, 'the page keeps the dance').not.toBeNull();
    expect(bodyStops, "the page's body clip not stopped").toBe(0);
    await r.rest();
    r.agree();
  });

  it("pending: a reload while the request is in flight and the room's dance moves -- the replay keeps it (RED: stopped at R+1)", async () => {
    const r = await rig();
    r.ask();
    await r.run(6);
    const s = r.player.sim.walker.state;
    expect(reloadMoving(s.vx, s.vy, s.vz)).toBe(true);
    r.client.send({ type: 'reload', seq: r.client.lastSeq() });
    r.victory.reloaded();
    await r.run(2);
    expect(r.player.sim.walker.victoryMotion, 'the room keeps the dance').not.toBeNull();
    await r.hear();
    await r.run(1);
    r.agree();
    expect(r.page().victoryMotion, 'the page keeps the dance').not.toBeNull();
    await r.rest();
    await r.run(4);
    r.agree();
  });
});

/**
 * R39 (the controller's, 2026-11-29T22:1xZ; the Codex second read cx-1773-fix, FAIL high): two replay paths left. (1) A
 * reload taken while the run under the dance waits for its tick (a press pending when the dance is heard): the page's
 * mover is still the pre-dance one, so the page must not decide the stop on it -- the room decides it at the reload's
 * command under the dance, and so must the run. (2) Two reloads while the request is in flight: each is decided at its own
 * command; a moving first one must not drop a still later one. REDs before the fix.
 */
describe("R39: the reload stop decided in the run, at each reload's own command", () => {
  it("a reload while the run waits for a pressed tick, the room's dance moving: the room keeps it, so does the page (RED: stopped)", async () => {
    VICTORY = victoryOf();
    const r = await rig();
    r.ask();
    await r.run(4);
    const s = r.player.sim.walker.state;
    expect(reloadMoving(s.vx, s.vy, s.vz)).toBe(true);
    expect(r.walk.setStance('crouch')).toBe(true);                      // rides the next command: the run waits for it
    await r.hear();
    expect(r.page().victoryMotion).toBeNull();                          // the run waits
    const play = (r.victory as unknown as { d: { play: { stopVictory(): void } } }).d.play;
    let bodyStops = 0;
    const stopVictory = play.stopVictory.bind(play);
    play.stopVictory = () => { bodyStops++; stopVictory(); };
    r.client.send({ type: 'reload', seq: r.client.lastSeq() });
    r.victory.reloaded();
    await r.run(4);
    expect(r.player.sim.walker.victoryMotion, 'the room keeps the dance').not.toBeNull();
    r.agree();
    expect(r.page().victoryMotion, 'the page keeps the dance').not.toBeNull();
    expect(bodyStops, "the page's body clip not stopped").toBe(0);
    await r.rest();
    r.agree();
  });

  // The room takes no second reload inside one dance in this rig (the first leaves the magazine full, and its lock runs
  // 2 s -- `RELOAD_SECONDS_PLACEHOLDER`, no clips here -- against a dance of about 145 ticks), so this pins the PAGE's
  // bookkeeping alone: two reloads the page kept while the request was in flight, each decided at its own command.
  it('two reloads kept while the request is in flight, the first moving and the second still: the page stops at the second (RED: kept it)', async () => {
    VICTORY = victoryOf(10);                                         // the root still after key 10
    const r = await rig();
    r.ask();
    await r.run(2);
    let s = r.player.sim.walker.state;
    expect(reloadMoving(s.vx, s.vy, s.vz), 'the first reload: moving').toBe(true);
    r.victory.reloaded();                                            // the page's reload (not sent: the room's is not under test)
    for (let i = 0; i < 60; i++) { await r.run(1); s = r.player.sim.walker.state; if (!reloadMoving(s.vx, s.vy, s.vz)) break; }
    await r.run(2);
    s = r.player.sim.walker.state;
    expect(reloadMoving(s.vx, s.vy, s.vz), 'the second reload: still').toBe(false);
    const second = r.client.lastSeq();
    r.victory.reloaded();
    await r.run(2);
    await r.hear();
    await r.run(2);
    expect(r.page().victoryMotion, 'the page stops the dance at the still reload').toBeNull();
    expect(r.ends.page).toEqual(['stopped']);
    expect(r.client.lastSeq()).toBeGreaterThan(second + 1);
    VICTORY = victoryOf();
  });
});

