// @vitest-environment jsdom
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import type { Grid, WorldPoly } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { setTurnStepClips } from '../src/footPlant';
import { Walker, type WalkInput } from '../src/mover';
import { loadSimClips } from '../src/simMap';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { PROTOCOL_VERSION, type ServerEvent } from '../src/net/protocol';
import { closeAll, ledgePolys, netPage, type NetPage, quad, STILL, Twin } from './helpers/netTwin';
import { turn } from './support/equalInTurns';

/**
 * CORRECTION-BLOCKED-CONVERGES (a browser adaptation of the port's netcode, OT.R27, GAME-WIDE: how every still page's
 * blocked smoothed correction resolves; the room never lays one). The judgement (`NetClient.judgeSpread`) lays a still
 * page's remainder whole only where the WALK took its spread back. The fourth delta of f207e91d8f (G1) found it measuring
 * against the page's NEWEST feet while reading stillness from the commands alone, so a body moving on its own under
 * still commands -- a fall with the stick let go, a knock's flight, a turn in place's foot plant -- was "taken back" and
 * laid back up its path. Through a REAL NetClient and WalkMode against the numbered twin room (the reviewer's harness):
 * none of those lays anything; and with the room's place jittered over the epsilon at MP72's railing the lays stay
 * bounded (G3). Synthetic geometry but for the railing (MP72, the test fixture) and the plant's clips (MOTION_P.ZAR).
 */

afterEach(() => { closeAll(); setTurnStepClips(null); });
const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const blocked = (p: NetPage): number => (p.client as unknown as { blockedCorrections?: number }).blockedCorrections ?? 0;
const flat = (): WorldPoly[] => [quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor')];

/** `ticks` page ticks with `input(i)`, the twin following numbered, snapshots every 2 ticks `lag` behind; `hook(i)` first. */
function drive(p: NetPage, twin: Twin, lag: number, ticks: number, input: (i: number) => WalkInput, hook?: (i: number) => void) {
  let last = p.sent(), lays = 0, apart = 0, most = 0;
  for (let i = 0; i < ticks; i++) {
    hook?.(i);
    const b0 = blocked(p), inp = input(i);                       // before the snapshot: a lay is made as it is heard
    if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a)); }
    p.setWish(inp);
    p.walk.frame(1 / 60);
    twin.follow(last, p.sent(), inp); last = p.sent();
    if (blocked(p) > b0) lays++;
    const w = p.w(), d = Math.hypot(w.state.x - twin.r.state.x, w.state.y - twin.r.state.y, w.state.z - twin.r.state.z);
    most = Math.max(most, d);
    if (d > 0.25) apart++;
  }
  return { lays, apart, most };
}

describe('G1: a body moving on its own under still commands is never laid back (0 whole lays)', () => {
  it('a fall off a 20 u ledge, the stick let go at the take-off, a 0.02 u page-only error laid in the air: acks 6 and 12 behind', async () => {
    const bad: string[] = [];
    for (const lag of [6, 12]) for (const errAt of [1, 3, 6]) {
      await turn();
      const p = netPage(ledgePolys(20), [0, 20, 6], 'stand');
      const twin = new Twin(p, [0, 20, 6], 'stand');
      for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
      twin.follow(-1, p.sent(), STILL);
      let off = -1;
      const o = drive(p, twin, lag, 150, (i) => (off < 0 || i < off ? FORWARD : STILL), (i) => {
        if (off < 0 && p.w().airborne) off = i;
        if (off >= 0 && i === off + errAt) { p.w().state.x += 0.02; p.w().shiftAirHit(0.02, 0); }
      });
      if (off < 0) bad.push(`lag ${lag} err ${errAt}: set-up: never off the ledge`);
      if (o.lays > 0 || o.apart > 0) bad.push(`lag ${lag} err ${errAt}: ${o.lays} whole lays, ${o.apart} ticks over 0.25 u apart (most ${o.most.toFixed(2)} u)`);
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 300_000);
  it('a knock\'s flight (page and room knocked at the same command), a 0.02 u page-only error laid during it: acks 0, 6 and 12 behind', async () => {
    const bad: string[] = [];
    for (const lag of [0, 6, 12]) for (const errAt of [2, 5, 10]) {
      await turn();
      const p = netPage(flat(), [0, 0, 0], 'stand');
      const twin = new Twin(p, [0, 0, 0], 'stand');
      for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
      twin.follow(-1, p.sent(), STILL);
      const K = [0, 30, -40] as const;
      p.walk.knock({ velocity: [...K], fall: 'fallForward' } as never);
      twin.r.knock([...K], 'fallForward');
      const o = drive(p, twin, lag, 120, () => STILL, (i) => { if (i === errAt) { p.w().state.x += 0.02; p.w().shiftGroundHit(0.02, 0, 0); p.w().shiftAirHit(0.02, 0); } });
      if (o.lays > 0) bad.push(`lag ${lag} err ${errAt}: ${o.lays} whole lays (most apart ${o.most.toFixed(2)} u)`);
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 300_000);
  it.skipIf(!fixture('RUN/MOTION_P.ZAR'))('G2: turning in place with the foot plant\'s clips loaded (seal_step, seal_stand), the stick at rest, a 0.02 u page-only error: the plant moves the body and nothing is laid, acks 0, 6, 12', async () => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    setTurnStepClips(sim.clips);
    const bad: string[] = [];
    for (const lag of [0, 6, 12]) {
      await turn();
      const p = netPage(flat(), [0, 0, 0], 'stand');
      p.walk.setActionRoots(sim.roots);
      const twin = new Twin(p, [0, 0, 0], 'stand');
      twin.r.actionRoots = sim.roots;
      for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
      twin.follow(-1, p.sent(), STILL);
      const cam = (p.walk as unknown as { camera: { setPose: (q: object) => void } }).camera;
      let yaw = 0;
      const o = drive(p, twin, lag, 200, () => STILL, (i) => {
        yaw += 6; cam.setPose({ yaw, pitch: 0 });
        twin.r.state.yaw = yaw % 360;
        if (i === 20) { p.w().state.x += 0.02; p.w().shiftGroundHit(0.02, 0, 0); }
      });
      const moved = Math.hypot(p.w().state.x, p.w().state.z);
      if (!(moved > 0.05)) bad.push(`lag ${lag}: set-up: the plant did not move the body (${moved.toFixed(3)} u)`);
      if (o.lays > 0) bad.push(`lag ${lag}: ${o.lays} whole lays while turning in place`);
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 300_000);
});

describe('G3: jitter over the epsilon at a railing -- bounded, as named (no hysteresis: a blocked spread must not wait a second judgement)', () => {
  it.skipIf(!fixture('RUN/MP72.ZDB'))('MP72\'s railing (crouched, the page at the room\'s resting place), the room\'s place jittered up to 0.2 u a horizontal axis (0.28 u, over the 0.25 epsilon), 300 ticks at acks 6 behind: at most one lay a spread, each at most 0.3 u, at most 3 in all', async () => {
    const { simMapFromBytes } = await import('../src/simMap');
    const { Walker } = await import('../src/mover');
    const ground = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
    const RAIL: [number, number, number] = [856.2299734354019 - 4, 92.393, 1682.1996879577637];
    const probe = netPage(ground, RAIL, 'crouch');
    const v = new Walker(probe.grid);
    expect(v.place(RAIL[0], RAIL[1] + 0.5, RAIL[2]), 'set-up: the room\'s place').toBe(true);
    v.stance = 'crouch';
    for (let i = 0; i < 24; i++) v.tick(STILL);
    const rest: [number, number, number] = [v.state.x, v.state.y, v.state.z];
    closeAll();
    const p = netPage(ground, rest, 'crouch');
    p.w().stance = 'crouch';
    for (let i = 0; i < 24; i++) p.walk.frame(1 / 60);
    let seed = 7, lays = 0, biggest = 0;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const walk = p.walk as unknown as { nudge: (dx: number, dy: number, dz: number, ack?: number) => void };
    const nudge = walk.nudge.bind(p.walk);
    let last = 0;
    walk.nudge = (dx, dy, dz, ack) => { last = Math.hypot(dx, dy, dz); nudge(dx, dy, dz, ack); };
    for (let i = 0; i < 300; i++) {
      const b0 = blocked(p);                                     // before the snapshot: a lay is made as it is heard
      if (i % 2 === 0) p.snap(Math.max(0, p.sent() - 6), [rest[0] + (rnd() - 0.5) * 0.4, rest[1], rest[2] + (rnd() - 0.5) * 0.4]);
      p.walk.frame(1 / 60);
      if (blocked(p) > b0) { lays += blocked(p) - b0; biggest = Math.max(biggest, last); }
    }
    console.log(`G3 railing jitter: ${lays} whole lays, the largest ${biggest.toFixed(3)} u`);
    expect(lays, 'at most 3 in 300 ticks').toBeLessThanOrEqual(3);
    expect(biggest, 'each at most the jitter').toBeLessThanOrEqual(0.3);
  }, 300_000);
});

describe('ownMotion is a read, asked for the page only', () => {
  it('a walker asked ownMotion() after every tick steps exactly as one never asked (positions, airborne, contact), over a walk off a ledge, a knock and a turn', async () => {
    const { groundGrid, packGround, Walker } = await import('../src/mover');
    const { ownersOf, PARAMS } = await import('./helpers/netTwin');
    const polys = ledgePolys(12);
    const grid = groundGrid(packGround(PARAMS, polys, ownersOf(polys)));
    const pair = [new Walker(grid), new Walker(grid)];
    for (const w of pair) { expect(w.place(0, 14, 8)).toBe(true); w.state.yaw = 0; }
    const diffs: string[] = [];
    for (let i = 0; i < 400 && diffs.length < 5; i++) {
      if (i === 200) for (const w of pair) w.knock([0, 20, 30], 'fallForward');
      for (const w of pair) { if (i > 260) w.state.yaw = (w.state.yaw + 5) % 360; w.tick(i < 120 ? FORWARD : STILL); }
      pair[0]!.ownMotion();                                       // asked of one only
      const [a, b] = pair as [InstanceType<typeof Walker>, InstanceType<typeof Walker>];
      if (a.state.x !== b.state.x || a.state.y !== b.state.y || a.state.z !== b.state.z || a.airborne !== b.airborne
        || JSON.stringify(a.floorContact()) !== JSON.stringify(b.floorContact())) diffs.push(`tick ${i}`);
    }
    expect(diffs).toEqual([]);
  });
  it('the room\'s mover never asks it: no source under the match package or the room\'s sim (net/moverSim.ts) names ownMotion; in the viewer only the walk (walk.ts) and the walker itself', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const here = dirname(fileURLToPath(import.meta.url));
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = resolve(dir, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
    });
    const naming = (dir: string): string[] => files(dir).filter((p) => readFileSync(p, 'utf8').includes('ownMotion(')).map((p) => p.slice(dir.length + 1).replace(/\\/g, '/'));
    expect(naming(resolve(here, '../../match/src'))).toEqual([]);
    expect(naming(resolve(here, '../src')).sort()).toEqual(['mover.ts', 'walk.ts']);
  });
});

/**
 * C1 of the review of 2c31f6550e, and C2 (CORRECTION-BLOCKED-CONVERGES): the judgement through a REAL NetClient and a
 * walk reduced to its answers -- the page's feet as the test lays them, `stillOver` true (the page's own gates passed) --
 * so the ROOM's side alone decides: a lay is exact only while the room's body is at rest, and whatever moves it (a floor
 * contact's push, a door's push on top, a hold clip, the dance: displacements its velocity need not show) must stop it.
 */
function judged(opts: { room: (seq: number) => [number, number, number]; roomV?: (seq: number) => [number, number, number]; walk: (seq: number, pos: [number, number, number], laid: boolean) => [number, number, number]; lag: number; ticks: number; hook?: (seq: number, client: NetClient) => void }) {
  let tap: Parameters<NetWalk['setNetTap']>[0] = null;
  // The page's body: every nudge (an installment or a lay) moves it; at each tick the walk's own answer (`opts.walk`)
  // stands it -- the walls taking the installments back, or not -- told whether a whole lay has been made. `laysAt`: the
  // command each whole lay was made at; `hook`: called after each command is sent, before its snapshot.
  let pos: [number, number, number] = [0, 0, 0], laid = false, c: NetClient | null = null, laysSeen = 0, cur = 0;
  const laysAt: number[] = [];
  const s = {
    binaryType: 'blob', readyState: 1,
    send() { /* nothing */ },
    close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
  };
  const walk = {
    setNetTap: (t: Parameters<NetWalk['setNetTap']>[0]) => { tap = t; }, respawn: () => true, setLocked: () => undefined, setDead: () => undefined,
    nudge: (dx: number, dy: number, dz: number) => {
      pos = [pos[0] + dx, pos[1] + dy, pos[2] + dz];
      const lays = (c as unknown as { blockedCorrections: number } | null)?.blockedCorrections ?? 0;
      if (lays > laysSeen) { laysSeen = lays; laid = true; laysAt.push(cur); }
    },
    stillOver: () => true,
  } as NetWalk;
  c = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => s as WebSocketLike }, walk);
  const server = (ev: object): void => s.onmessage?.({ data: JSON.stringify(ev) });
  server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  server({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 });
  const still = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
  let tick = 10;
  for (let seq = 1; seq <= opts.ticks; seq++) {
    cur = seq;
    pos = opts.walk(seq, pos, laid);
    tap!(still, [...pos]);
    opts.hook?.(seq, c);
    if (seq % 2 === 0 && seq - opts.lag >= 1) {
      const a = seq - opts.lag, r = opts.room(a), v = opts.roomV?.(a) ?? [0, 0, 0];
      s.onmessage?.({ data: encodeSnapshot({ tick: tick++, own: { ack: a, x: r[0], y: r[1], z: r[2], vx: v[0], vy: v[1], vz: v[2], facing: { yaw: 0, pitch: 0 } }, bodies: [], env: { revision: 0, epoch: 0, states: [] } } as never) });
    }
  }
  const lays = (c as unknown as { blockedCorrections: number }).blockedCorrections;
  const small = (c as unknown as { corrections: { small: number } }).corrections.small;
  c.close();
  return { lays, end: pos, laysAt, small };
}
/** A page its walls hold at the origin until a whole lay carries it past them. */
const BLOCKED = (_seq: number, pos: [number, number, number], laid: boolean): [number, number, number] => (laid ? pos : [0, 0, 0]);

describe('C1: the room\'s body must be at rest for a lay (its own state unchanged and still over the spread)', () => {
  it('the room at rest, the page blocked (the walls take every installment back): one lay, at acks 0, 6 and 12 (the gate leaves the meant case alone)', () => {
    for (const lag of [0, 6, 12]) {
      const r = judged({ room: () => [2, 0, 0], walk: BLOCKED, lag, ticks: 60 });
      expect(r.lays, `lag ${lag}`).toBe(1);
    }
  });
  // What the reviewer found ownMotion blind to, the room sharing the motion: a prone floor contact's push (7.99 u over
  // 26 ticks), a door's push on top (7.18 u over 103 ticks), a hold clip (at most 0.4 u), the dance -- each a
  // displacement of the room's body its snapshot's velocity need not carry (the push is a displacement, LATER 833).
  const MOVES: Array<[string, number, number]> = [['the floor contact\'s push', 7.99, 26], ['a door\'s push on top', 7.18, 103], ['a hold clip', 0.4, 20], ['the dance', 3, 60]];
  // The review of e036f3b903, (1): this case ran 60 ticks and asked for NO lay at all, so a room that had stopped (the floor
  // push at command 30, the hold clip at 24) and a page still held short by its walls passed: the first judgement
  // declined, and the corrections the room kept finding merged into the running spread, which never ended, so no second
  // judgement was ever armed -- the page stayed 2 u and more short of a resting room for good. Now: NO lay while the room
  // moves (no lay's ack before its rest), and once it rests ONE, at the room.
  for (const [name, dist, over] of MOVES) {
    it(`the room's body moving by ${name} (${dist} u over ${over} ticks, its velocity zero), the page blocked 2 u off: NO lay while it moves; once it rests, ONE, at the room; at acks 0, 6 and 12`, () => {
      for (const lag of [0, 6, 12]) {
        const rest = 4 + over;
        const room = (seq: number): [number, number, number] => [2 + dist * Math.min(1, Math.max(0, seq - 4) / over), 0, 0];
        const r = judged({ room, walk: BLOCKED, lag, ticks: rest + 120 });
        expect(r.laysAt.filter((s) => s - lag < rest), `lag ${lag}: a lay acked while the room moved`).toEqual([]);
        expect(r.lays, `lag ${lag}: whole lays`).toBe(1);
        expect(Math.abs(r.end[0] - (2 + dist)), `lag ${lag}: the page at the resting room`).toBeLessThan(1e-6);
      }
    });
  }
  it('the room\'s body moving with its velocity shown (a slide, 3 u a second), the page blocked: NO lay', () => {
    const r = judged({ room: (seq) => [2 + 0.05 * seq, 0, 0], roomV: () => [3, 0, 0], walk: BLOCKED, lag: 6, ticks: 60 });
    expect(r.lays).toBe(0);
  });
});

describe('V1: both halves of the room-at-rest gate, each held by a case of its own', () => {
  it('the VELOCITY half: the room\'s feet unchanged across the span but its velocity not zero (a body about to move: the first snapshot of a slide or a push, the velocity set before the feet show it), the page blocked: NO lay, at acks 0, 6 and 12', () => {
    for (const lag of [0, 6, 12]) {
      const r = judged({ room: () => [2, 0, 0], roomV: (seq) => (seq >= 6 ? [3, 0, 0] : [0, 0, 0]), walk: BLOCKED, lag, ticks: 60 });
      expect(r.lays, `lag ${lag}`).toBe(0);
    }
  });
  it('its mirror, the FEET half: the room\'s feet moved across the span with its velocity zero (a push the velocity does not carry): NO lay (also C1\'s moving-room cases)', () => {
    for (const lag of [0, 6, 12]) {
      const r = judged({ room: (seq) => [2 + 0.02 * seq, 0, 0], walk: BLOCKED, lag, ticks: 60 });
      expect(r.lays, `lag ${lag}`).toBe(0);
    }
  });
});

describe('C1 end to end: the prone step-down\'s floor push shared by page and room, a page-only error laid in it', () => {
  it('crawled off a 5 u lip with the stick let go at the crossing, a 0.5 u page-only error laid 0-4 ticks after it, acks 0, 6, 12: NO lay, and never farther from the room than with the guarantee cut out', async () => {
    const CRAWL: WalkInput = { forward: 0.4, right: 0, boost: false };
    const bad: string[] = [];
    for (const lag of [0, 6, 12]) for (const errAt of [0, 2, 4]) {
      const run = (cut: boolean) => {
        const p = netPage(ledgePolys(5), [0, 5, 6], 'prone');
        if (cut) (p.client as unknown as { judgeSpread: () => boolean }).judgeSpread = () => false;
        const twin = new Twin(p, [0, 5, 6], 'prone');
        for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
        twin.follow(-1, p.sent(), STILL);
        let crossed = -1;
        const o = drive(p, twin, lag, 200, (i) => (crossed < 0 || i < crossed ? CRAWL : STILL), (i) => {
          if (crossed < 0 && p.w().state.y < 0.01) crossed = i;
          if (crossed >= 0 && i === crossed + errAt) { p.w().state.x += 0.5; p.w().shiftGroundHit(0.5, 0, 0); }
        });
        closeAll();
        return o;
      };
      await turn();
      const o = run(false), c = run(true);
      if (o.lays > 0) bad.push(`lag ${lag} err ${errAt}: ${o.lays} whole lays`);
      if (o.most > c.most + 1e-6) bad.push(`lag ${lag} err ${errAt}: ${o.most.toFixed(3)} u apart at most, the guarantee cut out ${c.most.toFixed(3)}`);
    }
    expect(bad).toEqual([]);
  }, 300_000);
});

describe('C2: the decision is the ack\'s (G1), held by a test of its own', () => {
  it('under the epsilon at the ack, over it at the newest feet (the page moved after the ack): NO lay', () => {
    // The first snapshot (seq 8, acks 6 behind) hears 2 u: the spread heard at 8 is judged at ack 15, which comes at seq
    // 22. The page follows its installments to the room (the walk takes none back) and, after ack 15, is carried 1 u away.
    const r = judged({ room: () => [2, 0, 0], walk: (seq, pos) => (seq === 17 ? [pos[0] + 1, pos[1], pos[2]] : pos), lag: 6, ticks: 24 });
    expect(r.lays).toBe(0);
  });
  it('over the epsilon at the ack, at the room by the newest feet (it got there after the ack): ONE lay (decided on the ack, of what is left)', () => {
    // Held at the origin by its walls through the deciding ack, then (after it) stood at the room's feet by something
    // else. The deciding ack is 16 (the first at or past `judgeAt` 15 the room sends at acks 6 behind, heard at seq 22):
    // this case held it through 15 only, and passed while the decision read the prediction less what was owed at the
    // send (the review of e036f3b903, (2)) -- the page's own feet at 16 were already the room's.
    const r = judged({ room: () => [2, 0, 0], walk: (seq, pos, laid) => (laid ? pos : seq <= 16 ? [0, 0, 0] : [2, 0, 0]), lag: 6, ticks: 24 });
    expect(r.lays).toBe(1);
  });
});

/**
 * The typecheck of 4f2c43de8e (TS2339): `ownMotion()` asked `this.driver?.busy()`, a member the walker's driver type
 * (`TickDriver`) does not declare. Every driver the game installs is a `Traversal` (the page's moves, the room's
 * `MoverSim`, the zombies' bots), which has it; a driver without it -- as `moverHold.test.ts` installs one -- made the
 * call throw. Both held here: a real traversal on a ladder answers true, and a driver with no `busy` never throws.
 */
describe('ownMotion and the driver: a traversal on a ladder is a motion of the body\'s own; a driver without busy never throws', () => {
  const ladderQuad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
    modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
  } as WorldPoly);
  it('a real Traversal installed, the body mounted on a synthetic ladder (ladderWord.test.ts\'s world): ownMotion() true, the moves busy', async () => {
    const { Button, groundGrid, groundPolygons, MoverSim, packGround, Traversal, Walker } = await import('../src/sim');
    const { GATE_PARAMS } = await import('./helpers/gateTable');
    const floorQ = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => ladderQuad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
    const polys = [
      floorQ(-100, 0, 100, 100, 0), floorQ(-100, -100, 100, 0, 40),
      ladderQuad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
      ladderQuad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
      ladderQuad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    ];
    const ground = packGround(GATE_PARAMS, polys, polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })));
    const w = new Walker(groundGrid(ground));
    const t = new Traversal(w.grid, groundPolygons(ground));
    const sim = new MoverSim(w, t);
    expect(w.place(0, 0, 20)).toBe(true);
    w.state.yaw = 0;
    let seq = 0;
    const cmd = (over: object) => ({ seq: ++seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
    for (let i = 0; i < 10; i++) sim.apply(cmd({}));
    expect(w.ownMotion(), 'at rest').toBe(false);
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) sim.apply(cmd({ forward: 1 }));
    expect(t.climbPrompt()?.kind, 'set-up: the ladder offered').toBe('ladder');
    sim.apply(cmd({ forward: 1, buttons: Button.Action }));
    expect(t.busy(), 'set-up: mounted').toBe(true);
    expect(w.ownMotion(), 'on the ladder: a motion of its own').toBe(true);
  });
  it('a driver with no busy (the TickDriver contract, as moverHold.test.ts installs one): ownMotion() answers by its other parts and never throws', async () => {
    const { groundGrid, packGround, Walker } = await import('../src/mover');
    const { ownersOf, PARAMS } = await import('./helpers/netTwin');
    const polys = flat();
    const w = new Walker(groundGrid(packGround(PARAMS, polys, ownersOf(polys))));
    expect(w.place(0, 2, 0)).toBe(true);
    for (let i = 0; i < 12; i++) w.tick(STILL);
    w.driver = { tick: () => false };
    expect(() => w.ownMotion()).not.toThrow();
    expect(w.ownMotion()).toBe(false);
  });
});

/**
 * The review of e036f3b903 (the C106 row's second reader; the independent reader's measurement of (1) and (2) beside it).
 * Each held by a case through a REAL NetClient: with a REAL WalkMode against the room's place on MP72's railing (the test
 * fixture; skipped without it, said) where the walk can be made to show the fault, and through `judged` (the client with a
 * walk reduced to its walls' answer) where only the client's arithmetic is in question.
 */
const RAIL: [number, number, number] = [856.2299734354019, 91.94997758750026, 1682.1996879577637];
/** Where a walker of `stance` placed near (x, y, z) comes to rest (its walls and floor settled), or null (`proneStepDownHoldMaps`' `restAt`). */
function restOf(g: Grid, x: number, y: number, z: number, stance: 'stand' | 'crouch' | 'prone'): [number, number, number] | null {
  const v = new Walker(g);
  if (!v.place(x, y + 0.5, z) || Math.abs(v.state.y - y) > 0.2) return null;
  if (stance !== 'stand') v.stance = stance;
  for (let i = 0; i < 24; i++) v.tick(STILL);
  return [v.state.x, v.state.y, v.state.z];
}
/**
 * A page on MP72 stood at the railing in `stance`, the room's body (a twin walker, its feet AND its velocity as
 * `room.ts` sends them) at rest at its resting place across it (`e` from the railing), snapshots every 2 ticks `lag`
 * behind; `roomV(i)` overrides the room's velocity on tick `i`'s snapshot, `hook(i)` runs before tick `i`. The whole lays
 * (and the tick each was made at), whether the page stood at the room over the last 30 ticks.
 */
async function railCase(stance: 'stand' | 'crouch', e: readonly [number, number, number], lag: number, ticks: number, opts: { roomV?: (i: number) => [number, number, number] | null; hook?: (i: number, p: NetPage) => void } = {}) {
  const { simMapFromBytes } = await import('../src/simMap');
  const ground = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
  const p = netPage(ground, RAIL, stance);
  const dest = restOf(p.grid, RAIL[0] + e[0], RAIL[1] + e[1], RAIL[2] + e[2], stance);
  if (dest === null) throw new Error('set-up: the room\'s place');
  const twin = new Twin(p, dest, stance);
  for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
  let last = p.sent();
  twin.follow(-1, last, STILL);
  const laysAt: number[] = [];
  let stayed = true;
  for (let i = 0; i < ticks; i++) {
    opts.hook?.(i, p);
    const b0 = blocked(p);
    if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a), opts.roomV?.(i) ?? twin.vel(a)); }
    p.walk.frame(1 / 60);
    twin.follow(last, p.sent(), STILL); last = p.sent();
    if (blocked(p) > b0) laysAt.push(i);
    const w = p.w();
    if (i >= ticks - 30 && (w.airborne || Math.hypot(w.state.x - twin.r.state.x, w.state.y - twin.r.state.y, w.state.z - twin.r.state.z) > 0.05)) stayed = false;
  }
  const twinV = twin.vel(p.sent());
  return { lays: blocked(p), laysAt, reached: stayed, p, twinV };
}

describe('the review of e036f3b903 (1): a declined judgement is judged again -- corrections merged every snapshot never hold a still page short for ever', () => {
  it.skipIf(!fixture('RUN/MP72.ZDB'))('MP72\'s railing (crouched and standing, acks 0, 6 and 12 behind): the room\'s body still moving through the first spread (its velocity not yet zero), then at rest with ITS OWN velocity -- the page reaches it by ONE whole lay, made once the room rests', async () => {
    const bad: string[] = [];
    for (const stance of ['crouch', 'stand'] as const) for (const lag of [0, 6, 12]) {
      await turn();
      const MOVING = 30;                                         // the room's first 15 snapshots carry a velocity
      const r = await railCase(stance, [-4, 0.443, 0], lag, 240, { roomV: (i) => (i < MOVING ? [0.5, 0, 0] : null) });
      if (Math.hypot(...r.twinV) !== 0) bad.push(`${stance} lag ${lag}: set-up: the resting room's own velocity is not zero (${r.twinV.join(', ')})`);
      if (!r.reached || r.lays !== 1) bad.push(`${stance} lag ${lag}: ${r.reached ? 'reached' : 'MISS'}, ${r.lays} whole lays`);
      if (r.laysAt.some((i) => i < MOVING)) bad.push(`${stance} lag ${lag}: laid while the room moved (ticks ${r.laysAt.join(', ')})`);
      closeAll();
    }
    expect(bad.join('\n')).toBe('');
  }, 300_000);
});

describe('the review of e036f3b903 (2): the judgement measures the page\'s OWN feet at the ack, whatever was merged since it was sent', () => {
  // The independent reader's table (a real NetClient, this harness, the walls taking every installment back, the room at
  // rest, 600 ticks): 0.5 u at acks 6 and 12 and 0.8-1.2 u at acks 6 never converged -- `owed` was recorded once, at the
  // send, while the corrections merged after it shifted that command's prediction without being added to it, so "the
  // prediction less what it still owed" overstated the page's feet at the ack by them and the remainder measured shrank
  // under the epsilon as the lag grew.
  const firstJudging = (lag: number): number => {
    let heard = 0;
    for (let s = 2; ; s += 2) if (s - lag >= 1) { heard = s; break; }
    for (let s = heard + 2; ; s += 2) if (s - lag >= heard + 7) return s;
  };
  it('the room at rest E off a page its walls hold (E 0.5-1.2 u), acks 0, 6 and 12 behind: ONE whole lay, at the FIRST judging snapshot, to the room', () => {
    const bad: string[] = [];
    for (const E of [0.5, 0.8, 1.0, 1.2]) for (const lag of [0, 6, 12]) {
      const r = judged({ room: () => [E, 0, 0], walk: BLOCKED, lag, ticks: 200 });
      const want = firstJudging(lag);
      if (r.lays !== 1 || r.laysAt[0] !== want || Math.abs(r.end[0] - E) > 1e-6) bad.push(`E ${E} lag ${lag}: ${r.lays} lays at ${r.laysAt.join(', ') || '-'} (the first judging snapshot ${want}), ${Math.abs(r.end[0] - E).toFixed(3)} u from the room`);
    }
    expect(bad.join('\n')).toBe('');
  });
  it('the claim "a correction always converges", at every lag 0-12 and every remainder 0.3-8 u: the blocked page reaches the room in 600 ticks by one whole lay', () => {
    const bad: string[] = [];
    for (const E of [0.3, 0.5, 0.8, 1.0, 1.2, 1.6, 2, 4, 8]) for (let lag = 0; lag <= 12; lag++) {
      const r = judged({ room: () => [E, 0, 0], walk: BLOCKED, lag, ticks: 600 });
      if (r.lays !== 1 || Math.abs(r.end[0] - E) > 1e-6) bad.push(`E ${E} lag ${lag}: ${r.lays} lays, ${Math.abs(r.end[0] - E).toFixed(3)} u from the room`);
    }
    expect(bad.join('\n')).toBe('');
  });
});

describe('the review of e036f3b903 (3): a body moved by a motion of its own the page alone makes is never laid back while the room rests', () => {
  // Acks 12 behind: the spread heard at the first snapshot (tick 0, command S) is decided at ack S + 8, heard at tick 20;
  // the page's own motion starts at tick 9 (command S + 10), after that ack -- the commands still, the room at rest, the
  // body carried by its own clip where the room has not run it yet.
  it.skipIf(!fixture('RUN/MP72.ZDB'))('MP72\'s railing, the room at rest across it, acks 12 behind: the page\'s own crouched reload (its clip\'s root moving it under still commands) started after the deciding ack -- NO whole lay while it plays', async () => {
    const holding: number[] = [];
    const r = await railCase('crouch', [-4, 0.443, 0], 12, 160, {
      hook: (i, p) => {
        if (i === 9) expect(p.walk.hold('seal_crouch_reload', 1.9), 'set-up: the reload held').toBe(true);
        if (p.w().holding !== null) holding.push(i);
      },
    });
    expect(holding.length, 'set-up: the hold played').toBeGreaterThan(40);
    expect(r.laysAt.filter((i) => holding.includes(i)), 'whole lays while the page\'s own clip moved it').toEqual([]);
  }, 300_000);
  it.skipIf(!fixture('RUN/MP72.ZDB'))('the same, standing, the page dancing from tick 9 (a synthetic victory clip whose root strides along the facing): NO whole lay while it dances', async () => {
    type DanceClip = Parameters<Walker['setVictoryMotion']>[0];
    const t = new Float32Array(85 * 3);
    for (let i = 0; i < 85; i++) t[3 * i] = i * 0.05;
    const clip = { name: 'victory_funky', frameCount: 85, parts: [{ name: 'skel_root', translations: t }] } as unknown as DanceClip;
    const dancing: number[] = [];
    const r = await railCase('stand', [-4, 0.443, 0], 12, 160, {
      hook: (i, p) => {
        if (i === 9) p.w().setVictoryMotion(clip, { playback: 2.5, noFire: 1 });
        if (p.w().victoryMotion !== null) dancing.push(i);
      },
    });
    expect(dancing.length, 'set-up: the dance played').toBeGreaterThan(40);
    expect(r.laysAt.filter((i) => dancing.includes(i)), 'whole lays while the page danced').toEqual([]);
  }, 300_000);
  it('the walker: on every tick a still body moves with no correction laid, ownMotion() answers true -- a kit hold, the dance, a door\'s clip pushed on top, the prone floor contact\'s push', async () => {
    const { groundGrid, packGround } = await import('../src/mover');
    const { ownersOf, PARAMS } = await import('./helpers/netTwin');
    const make = (polys: WorldPoly[], at: [number, number, number], stance: 'stand' | 'crouch' | 'prone') => {
      const w = new Walker(groundGrid(packGround(PARAMS, polys, ownersOf(polys))));
      expect(w.place(at[0], at[1] + 0.5, at[2])).toBe(true);
      w.state.yaw = 0;
      if (stance !== 'stand') w.stance = stance;
      for (let i = 0; i < 90; i++) w.tick(STILL);
      return w;
    };
    const blind: string[] = [];
    /** `n` still ticks: each that moved the feet with `ownMotion()` false is a blind one. */
    const watch = (name: string, w: Walker, n: number, input: (i: number) => WalkInput = () => STILL) => {
      let moved = 0, missed = 0;
      for (let i = 0; i < n; i++) {
        const x = w.state.x, y = w.state.y, z = w.state.z;
        w.tick(input(i));
        if (Math.hypot(w.state.x - x, w.state.y - y, w.state.z - z) > 1e-6) { moved++; if (!w.ownMotion()) missed++; }
      }
      if (moved === 0) blind.push(`${name}: set-up: the body never moved`);
      if (missed > 0) blind.push(`${name}: ${missed} of ${moved} moving ticks answered no motion of its own`);
    };
    const hold = make(flat(), [0, 0, 0], 'crouch');
    expect(hold.hold('seal_crouch_reload', 1.9), 'set-up: the reload held').toBe(true);
    watch('a crouched reload\'s hold', hold, 120);
    type DanceClip = Parameters<Walker['setVictoryMotion']>[0];
    const t = new Float32Array(85 * 3);
    for (let i = 0; i < 85; i++) t[3 * i] = i * 0.05;
    const dance = make(flat(), [0, 0, 0], 'stand');
    dance.setVictoryMotion({ name: 'victory_funky', frameCount: 85, parts: [{ name: 'skel_root', translations: t }] } as unknown as DanceClip, { playback: 2.5, noFire: 1 });
    watch('the dance', dance, 120);
    const door = make(flat(), [0, 0, 0], 'stand');
    let k = 0;
    door.pushedOnTop = () => (k < 90 ? { clip: 'seal_kickopendoor', t: k / 60, cuttable: false } : null);
    watch('a door\'s kick clip pushed on top', door, 100, () => { k++; return STILL; });
    // The prone step-down's floor contact (C1 end to end's set-up): crawled off a 5 u lip, the stick let go at the
    // crossing; the contact's push carries the body on under still commands.
    const prone = make(ledgePolys(5), [0, 5, 6], 'prone');
    let crossed = false;
    for (let i = 0; i < 600 && !crossed; i++) { prone.tick({ forward: 0.4, right: 0, boost: false }); crossed = prone.state.y < 0.01; }
    expect(crossed, 'set-up: crawled off the lip').toBe(true);
    watch('the prone floor contact\'s push', prone, 60);
    expect(blind.join('\n')).toBe('');
  });
});

describe('the review of e036f3b903 (4): a replay drops the judgement its predictions were the evidence of', () => {
  it('a replay after the sixth installment and before the deciding acknowledgement (acks 6 behind): the first comparable snapshot\'s error is SPREAD, not laid whole', () => {
    // The spread heard at command 8 (ack 2) lays its six installments on 9-14 and is judged at ack 15 or later (seq 22).
    // At 16 the walk runs 13-16 again (a dance or a door's push heard late: `NetClient.replayed(12)`); the predictions
    // 13-16 are no longer compared, so the first comparable snapshot acks 17 (seq 24): a NEW error, never spread.
    let smallAt: number | null = null;
    const r = judged({
      room: () => [2, 0, 0], walk: BLOCKED, lag: 6, ticks: 26,
      hook: (seq, c) => {
        if (seq === 16) { expect((c as unknown as { correctionTicks: number }).correctionTicks, 'set-up: every installment laid').toBe(0); c.replayed(12); }
        if (seq === 24) smallAt = (c as unknown as { corrections: { small: number } }).corrections.small;
      },
    });
    expect(smallAt, 'set-up: reached').not.toBeNull();
    expect(r.laysAt.filter((s) => s >= 16), 'a whole lay on the first comparable snapshot after the replay').toEqual([]);
    expect(r.small, 'that snapshot\'s error spread').toBeGreaterThan(smallAt!);
  });
});

describe('the review of e036f3b903 (5): a new round and a hand-over to another walk leave none of the old body\'s correction state', () => {
  it('rebind: the old walk is told nothing is pending any more (its pending rise cleared), and the judgement and the room\'s states heard go with it', () => {
    const told: Array<[number, number, number]> = [];
    // A client spreading a rise on walk A (its walls holding the body), handed to walk B.
    const s = { binaryType: 'blob', readyState: 1, send() { /* nothing */ }, close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); }, onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'], onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'] };
    let tap: Parameters<NetWalk['setNetTap']>[0] = null;
    const a = { setNetTap: (t: Parameters<NetWalk['setNetTap']>[0]) => { tap = t; }, respawn: () => true, setLocked: () => undefined, setDead: () => undefined, nudge: () => undefined, stillOver: () => true, correctionPending: (dx: number, dy: number, dz: number) => { told.push([dx, dy, dz]); } } as NetWalk;
    const b = { setNetTap: () => undefined, respawn: () => true, setLocked: () => undefined, setDead: () => undefined, nudge: () => undefined, stillOver: () => true, correctionPending: () => undefined } as NetWalk;
    const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => s as WebSocketLike }, a);
    const server = (ev: object): void => s.onmessage?.({ data: JSON.stringify(ev) });
    server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
    server({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 });
    const still = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    for (let seq = 1; seq <= 8; seq++) {
      tap!(still, [0, 0, 0]);
      if (seq % 2 === 0) s.onmessage?.({ data: encodeSnapshot({ tick: 10 + seq, own: { ack: seq, x: 0, y: 3, z: 0, vx: 0, vy: 0, vz: 0, facing: { yaw: 0, pitch: 0 } }, bodies: [], env: { revision: 0, epoch: 0, states: [] } } as never) });
    }
    const k = client as unknown as { correctionTicks: number; judgeAt: number | null; roomSeen: unknown[] };
    expect(k.correctionTicks, 'set-up: a rise being spread').toBeGreaterThan(0);
    expect(told.at(-1)![1], 'set-up: the old walk told a pending rise').toBeGreaterThan(0);
    client.rebind(b);
    expect(told.at(-1), 'the old walk told nothing is pending').toEqual([0, 0, 0]);
    expect(k.judgeAt, 'the judgement of the old walk\'s spread dropped').toBeNull();
    expect(k.roomSeen.length, 'the room\'s states heard against the old walk dropped').toBe(0);
    client.close();
  });
  it('newEpoch: the round\'s turn drops the pending judgement and the room\'s states heard', () => {
    let k: { judgeAt: number | null; roomSeen: unknown[] } | null = null;
    judged({
      room: () => [2, 0, 0], walk: BLOCKED, lag: 6, ticks: 12,
      hook: (seq, c) => {
        if (seq !== 12) return;
        k = c as unknown as { judgeAt: number | null; roomSeen: unknown[] };
        expect(k.judgeAt, 'set-up: a judgement pending').not.toBeNull();
        expect(k.roomSeen.length, 'set-up: the room\'s states heard').toBeGreaterThan(0);
        expect(c.newEpoch(((c.roundEpoch() ?? 0) + 1) & 0xffff)).toBe(true);
        expect(k.judgeAt, 'the judgement dropped').toBeNull();
        expect(k.roomSeen.length, 'the room\'s states dropped').toBe(0);
      },
    });
    expect(k).not.toBeNull();
  });
  // The third reader of 171f8c9fce (round and walk boundaries): the two resets above dropped the judgement and the room's
  // states but kept the spread itself -- the correction still to lay and its installments left -- so the NEXT command
  // (`applyCorrection`) nudged the replacement walk, or the new round's body, by the old body's error. Each case below
  // looks at that next tick, through the real NetClient.
  const spreading = () => {
    const s = { binaryType: 'blob', readyState: 1, send() { /* nothing */ }, close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); }, onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'], onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'] };
    const taps: Array<Parameters<NetWalk['setNetTap']>[0]> = [];
    const nudged: Array<{ walk: string; d: [number, number, number] }> = [];
    const told: Array<{ walk: string; d: [number, number, number] }> = [];
    const walk = (name: string) => ({
      setNetTap: (t: Parameters<NetWalk['setNetTap']>[0]) => { if (t) taps.push(t); }, respawn: () => true, setLocked: () => undefined, setDead: () => undefined,
      nudge: (dx: number, dy: number, dz: number) => { nudged.push({ walk: name, d: [dx, dy, dz] }); }, stillOver: () => true,
      correctionPending: (dx: number, dy: number, dz: number) => { told.push({ walk: name, d: [dx, dy, dz] }); },
    }) as NetWalk;
    const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => s as WebSocketLike }, walk('a'));
    const server = (ev: object): void => s.onmessage?.({ data: JSON.stringify(ev) });
    server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
    server({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 });
    const still = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    const send = (): void => { taps.at(-1)!(still, [0, 0, 0]); };
    for (let seq = 1; seq <= 8; seq++) {
      send();
      if (seq % 2 === 0) s.onmessage?.({ data: encodeSnapshot({ tick: 10 + seq, own: { ack: seq, x: 0, y: 3, z: 0, vx: 0, vy: 0, vz: 0, facing: { yaw: 0, pitch: 0 } }, bodies: [], env: { revision: 0, epoch: 0, states: [] } } as never) });
    }
    const k = client as unknown as { correctionTicks: number; correction: [number, number, number] };
    expect(k.correctionTicks, 'set-up: a rise being spread').toBeGreaterThan(0);
    expect(k.correction[1], 'set-up: some of it still to lay').toBeGreaterThan(0);
    return { client, walk, send, nudged, told, k };
  };
  it('rebind, the tick after: the replacement walk\'s first command lays none of the old walk\'s spread on it, and it is told nothing pending', () => {
    const { client, walk, send, nudged, told, k } = spreading();
    client.rebind(walk('b'));
    send();
    send();
    expect(nudged.filter((n) => n.walk === 'b'), 'installments of the old walk\'s spread laid on the replacement walk').toEqual([]);
    expect(told.filter((t) => t.walk === 'b' && t.d.some((v) => v !== 0)), 'the replacement walk told a pending correction').toEqual([]);
    expect(k.correctionTicks, 'no installment left').toBe(0);
    expect(k.correction, 'nothing left to lay').toEqual([0, 0, 0]);
    client.close();
  });
  it('newEpoch, the tick after: the new round\'s first command lays none of the last round\'s spread, and the walk is told nothing pending', () => {
    const { client, send, nudged, told, k } = spreading();
    const n0 = nudged.length;
    expect(client.newEpoch(((client.roundEpoch() ?? 0) + 1) & 0xffff)).toBe(true);
    expect(told.at(-1)?.d, 'the walk told nothing is pending at the round\'s turn').toEqual([0, 0, 0]);
    send();
    send();
    expect(nudged.slice(n0), 'installments of the last round\'s spread laid in the new round').toEqual([]);
    expect(k.correctionTicks, 'no installment left').toBe(0);
    expect(k.correction, 'nothing left to lay').toEqual([0, 0, 0]);
    client.close();
  });
});

describe('the third reader of 171f8c9fce (`Walker.slideOrMove`): a floor push the walls take back is no motion of the body\'s own', () => {
  // The floor contact's push was marked as the body's own motion (`ownMotion`) as soon as it was laid, before `move`
  // resolved it: a retained face pushing the body INTO A WALL marked every still tick as moving while the feet stayed
  // put, so no span past a spread was ever still (`WalkMode.stillOver`) and the guarantee declined every judgement --
  // the page held off the room for good. Crawled prone off a 5 u lip, the stick let go at the crossing, a wall 16 u past
  // the lip: the contact is kept and pushes on every frame, and the wall holds the feet where they crossed.
  const W = 16;
  const pressed = (): WorldPoly[] => [...ledgePolys(5), quad([100, 0, -W, 100, 20, -W, -100, 20, -W, -100, 0, -W], 'worldmodel/wall', 2)];
  const CRAWL: WalkInput = { forward: 0.4, right: 0, boost: false };
  it('the real Walker: on the ticks the push is laid and the wall holds the feet, ownMotion() answers false; with no wall, the ticks the push moved them answer true', async () => {
    const { groundGrid, packGround } = await import('../src/mover');
    const { ownersOf, PARAMS } = await import('./helpers/netTwin');
    const bad: string[] = [];
    for (const [name, polys] of [['a wall 16 u past the lip', pressed()], ['no wall', ledgePolys(5)]] as const) {
      const w = new Walker(groundGrid(packGround(PARAMS, polys, ownersOf(polys))));
      expect(w.place(0, 5.5, 6)).toBe(true);
      w.state.yaw = 0;
      w.stance = 'prone';
      for (let i = 0; i < 90; i++) w.tick(STILL);
      let crossed = false;
      for (let i = 0; i < 600 && !crossed; i++) { w.tick(CRAWL); crossed = w.state.y < 0.01; }
      if (!crossed) { bad.push(`${name}: set-up: never crawled off the lip`); continue; }
      // Observe (not change) the push each tick: the move `floorContactPushed` hands on against the one it was given.
      let pushed = false;
      const probe = w as unknown as { floorContactPushed: (dx: number, dz: number, dt: number) => [number, number] };
      const real = probe.floorContactPushed.bind(w);
      probe.floorContactPushed = (dx, dz, dt) => { const r = real(dx, dz, dt); if (r[0] !== dx || r[1] !== dz) pushed = true; return r; };
      let held = 0, moved = 0, heldOwn = 0, movedBlind = 0;
      for (let i = 0; i < 240; i++) {
        const x = w.state.x, y = w.state.y, z = w.state.z;
        pushed = false;
        w.tick(STILL);
        if (!pushed || w.airborne || w.bodyOwner() !== null) continue;
        if (w.state.x === x && w.state.y === y && w.state.z === z) { held++; if (w.ownMotion()) heldOwn++; }
        else { moved++; if (!w.ownMotion()) movedBlind++; }
      }
      if (name === 'no wall' && moved === 0) bad.push(`${name}: set-up: the push never moved the feet`);
      if (name !== 'no wall' && held === 0) bad.push(`${name}: set-up: the wall never held the pushed feet (z ${w.state.z.toFixed(3)})`);
      if (heldOwn > 0) bad.push(`${name}: ${heldOwn} of ${held} ticks the push was laid and the feet stayed put answered a motion of its own`);
      if (movedBlind > 0) bad.push(`${name}: ${movedBlind} of ${moved} ticks the push moved the feet answered no motion of its own`);
    }
    expect(bad.join('\n')).toBe('');
  });
  it('through the real WalkMode, the gate the judgement reads (`NetClient.judgeSpread` asks `stillOver` of the spread\'s span): a page pressed against the wall by its kept contact, every push held, is still over the span', () => {
    const p = netPage(pressed(), [0, 5, 6], 'prone');
    for (let i = 0; i < 90; i++) p.walk.frame(1 / 60);
    p.setWish(CRAWL);
    for (let i = 0; i < 600 && p.w().state.y >= 0.01; i++) p.walk.frame(1 / 60);
    p.setWish(STILL);
    for (let i = 0; i < 60; i++) p.walk.frame(1 / 60);
    const w = p.w();
    expect(w.state.y, 'set-up: crawled off the lip').toBeLessThan(0.01);
    expect(w.floorContact(), 'set-up: the contact kept').not.toBeNull();
    const from = p.sent() + 1, at: [number, number, number] = [w.state.x, w.state.y, w.state.z];
    for (let i = 0; i < 30; i++) p.walk.frame(1 / 60);
    const to = p.sent();
    expect([w.state.x, w.state.y, w.state.z], 'set-up: the wall held the feet over the span').toEqual(at);
    expect(w.floorContact(), 'set-up: the contact still kept, so still pushing').not.toBeNull();
    expect(to - from + 1, 'set-up: 30 commands kept').toBe(30);
    expect(p.walk.stillOver(from, to), 'the span the judgement reads is still').toBe(true);
  });
});
