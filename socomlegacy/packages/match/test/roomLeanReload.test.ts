import { describe, expect, it } from 'vitest';
import { type CollisionOwner, type GridParams, type SpawnSlot, type WeaponRecord, type WorldPoly } from '@s2u/scene';
import { Button, encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { LEAN_RELOAD_GATE_READING } from '../../viewer/src/traversal';
import { FIRE_ARRIVAL_JITTER_TICKS, Room, type Conn } from '../src/room';

/**
 * L50 fold, the fable review's F3 (simulation track; reading, pending review): the room's half of the lean's reload gate,
 * through `watchMoves`' `walker.reloading` (PTW.R3 with the page's `../../viewer/src/walk` `kitReloading`;
 * `LEAN_RELOAD_GATE_READING`). r0004's `CSealCtrl::PreTick` (FUN_0059a6e0, D4:L494382-494399) writes no lean request
 * while IsReloading (r0004 0x5ad790, r0001 `FUN_005a7ab0` D:L462512-462565) answers: no peek starts under a still or a
 * moving reload; a held one is kept (the re-review's R1: the port's behaviour before the fold stands, PLAN-2 s.8 --
 * the per-case reading of r0001 `FUN_0057d810` D:L440457-440465 is recorded in research 86 s7.2, not applied); IsReloading
 * counts no `Moving shotgun reload` (`DAT_003df0b0`, F1). The re-review's R4: the kit-timer term (the reload delay's
 * press window, the after-shot's `lockTimer`) refuses whatever clip follows. On a synthetic floor with no game data (the room tests' convention,
 * `roomLadderReload.test.ts`): the reload's lock is `RELOAD_SECONDS_PLACEHOLDER`'s without the clips, which is all
 * the gate reads. Unit-test evidence only.
 */

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

const TICK_MS = 1000 / TICK_HZ;

function flatMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

type Live = {
  alive: boolean; ran: number; reloadUntil: [number, number]; records: readonly [WeaponRecord, WeaponRecord];
  sim: { seq: number; moves: { peeking(): -1 | 0 | 1 } | null; walker: { state: { vx: number; vz: number } } };
};

function setup(shotgun = false) {
  let now = 0;
  let seed = 1;
  const room = new Room(flatMap(), null, {
    now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0,
  });
  room.hello(1, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'p1', map: 'MP99' }, '192.0.2.1');
  let seq = 0;
  /** One command (`forward` the stick, `lean` the right d-pad held), one room step; its seq. */
  const step = (forward = 0, lean = false): number => {
    const c: Command = { seq: ++seq, forward, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: lean ? Button.LeanRight : 0, stance: 0, weapon: 0 };
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: [c] }));
    now += TICK_MS;
    room.step();
    return c.seq;
  };
  for (let t = 0; t < 10; t++) step();
  const p = (room as unknown as { players: Map<number, Live> }).players.get(1)!;
  // The 870 (id 84): `reloadFamily` names the shotgun reload, its moving clip `Moving shotgun reload` (DAT_003df0b0).
  if (shotgun) p.records = [{ ...p.records[0], id: 84 }, p.records[1]];
  const peeking = (): number => p.sim.moves?.peeking() ?? 0;
  const reloadAt = (at: number): void => room.text(1, { type: 'reload', seq: at } as never);
  return { room, p, step, peeking, reloadAt };
}

describe('L50 fold F3: the room gates the peek on IsReloading through watchMoves, as the page does', () => {
  it('the reading is the fold\'s', () => {
    expect(LEAN_RELOAD_GATE_READING).toBe('start refused');
  });

  for (const forward of [0, 1]) {
    it(`a ${forward ? 'moving' : 'still'} rifle reload refuses the peek's start; the held key peeks once the lock runs out`, () => {
      const s = setup();
      for (let i = 0; i < 20; i++) s.step(forward);                 // still, or the walk under way
      const at = s.step(forward);
      s.reloadAt(at);
      s.step(forward);                                              // the reload is decided once the command after it ran
      const until = s.p.reloadUntil[0];
      expect(until, 'the reload lock armed').toBeGreaterThan(at + 1);
      let ran = 0;
      while (s.p.ran < until - 1) {
        s.step(forward, true);
        expect(s.peeking(), `command ${s.p.ran}`).toBe(0);
        ran++;
      }
      expect(ran).toBeGreaterThan(10);
      if (forward) expect(Math.hypot(s.p.sim.walker.state.vx, s.p.sim.walker.state.vz)).toBeGreaterThan(0);   // walks on
      for (let i = 0; i < 3 && s.peeking() === 0; i++) s.step(forward, true);
      expect(s.peeking()).toBe(1);                                  // the reload over: the held key peeks
    });
  }

  it('F1: a MOVING shotgun reload (DAT_003df0b0, not in FUN_005a7ab0) does not refuse the peek once the kit timer has run out', () => {
    const s = setup(true);
    for (let i = 0; i < 20; i++) s.step(1);
    const at = s.step(1);
    s.reloadAt(at);
    s.step(1);
    const until = s.p.reloadUntil[0];
    expect(until, 'the reload lock armed').toBeGreaterThan(at + 1);
    s.step(1, true);
    expect(s.peeking()).toBe(1);                                    // RED before the fold: the lock read as IsReloading
    expect(s.p.ran).toBeLessThan(until);                            // inside the reload's lock
  });

  it('F1: a STILL shotgun reload (DAT_003df098, on the stack) refuses it', () => {
    const s = setup(true);
    for (let i = 0; i < 20; i++) s.step(0);
    const at = s.step(0);
    s.reloadAt(at);
    s.step(0);
    s.step(0, true);
    expect(s.peeking()).toBe(0);
  });

  it(`LATER 1801: a peek key on R's command or within FIRE_ARRIVAL_JITTER_TICKS (${FIRE_ARRIVAL_JITTER_TICKS}) of it: the room, which learns the reload late, ENDS the peek it started at or after R's command (r0004 writes no lean request under IsReloading, D4:L494382-494385; the page refused it)`, () => {
    for (let late = 1; late <= FIRE_ARRIVAL_JITTER_TICKS; late++) {
      const s = setup();
      for (let i = 0; i < 20; i++) s.step(0);
      const at = s.step(0, true);                                   // R and the peek key on the same command
      for (let k = 1; k < late; k++) s.step(0, true);               // the reload's text arrives `late` commands on
      expect(s.peeking(), `late ${late}: the room ran these before it knew the reload`).toBe(1);
      s.reloadAt(at);
      s.step(0, true);                                              // the reload is decided here: the peek it finds is ended
      expect(s.peeking(), `late ${late}: ended on learning it`).toBe(0);
      s.step(0, true);                                              // the key still held: refused under the reload, as the page's
      expect(s.p.ran).toBeLessThan(s.p.reloadUntil[0]);
      expect(s.peeking(), `late ${late}: no lean held through the reload`).toBe(0);
    }
  });

  it("LATER 1801: a peek started one command AFTER R's own, the reload learnt later still, ends too; the key released and pressed again after the reload peeks", () => {
    const s = setup();
    for (let i = 0; i < 20; i++) s.step(0);
    const at = s.step(0);                                           // R alone
    s.step(0, true);                                                // the peek starts at command at + 1
    expect(s.peeking()).toBe(1);
    s.reloadAt(at);
    s.step(0, true);                                                // decided here
    expect(s.peeking()).toBe(0);
    const until = s.p.reloadUntil[0];
    while (s.p.ran < until - 1) { s.step(0, true); expect(s.peeking(), `command ${s.p.ran}`).toBe(0); }
    for (let i = 0; i < 3 && s.peeking() === 0; i++) s.step(0, true);
    expect(s.peeking()).toBe(1);                                    // the reload over: the held key peeks
  });

  it("LATER 1801 (fold P1): a MOVING shotgun reload (not IsReloading, F1) does not end a peek begun at R+1: the page keeps it, so the room's lean clip runs on", () => {
    const s = setup(true);
    for (let i = 0; i < 20; i++) s.step(1);
    const at = s.step(1);
    s.step(1, true);                                                // the peek starts at command at + 1
    expect(s.peeking()).toBe(1);
    const moves = s.p.sim.moves as unknown as { leanTime: number };
    const asked = (s.p as unknown as { peekAskedAt: number }).peekAskedAt;
    s.step(1, true);
    const before = moves.leanTime;
    s.reloadAt(at);
    s.step(1, true);                                                // the reload is decided here: the moving clip is not IsReloading
    expect(s.peeking()).toBe(1);
    expect((s.p as unknown as { peekAskedAt: number }).peekAskedAt, 'no restart: the start command is the first').toBe(asked);
    expect(moves.leanTime, 'leanTime runs on, no reset').toBeGreaterThan(before);
  });

  it("LATER 1801 (fold P2): the peek begun on R-1 is kept at every lateness 0..FIRE_ARRIVAL_JITTER_TICKS (the boundary: `>= count`, not `>= count - 1`)", () => {
    for (let late = 0; late <= FIRE_ARRIVAL_JITTER_TICKS; late++) {
      const s = setup();
      for (let i = 0; i < 20; i++) s.step(0);
      s.step(0, true);                                              // the peek starts on R-1
      const at = s.step(0, true);                                   // R
      for (let k = 0; k < late; k++) s.step(0, true);
      expect(s.peeking()).toBe(1);
      s.reloadAt(at);
      s.step(0, true);
      s.step(0, true);
      expect(s.peeking(), `late ${late}`).toBe(1);
    }
  });

  it("LATER 1801: a peek started BEFORE R's command is not ended by a late-learnt reload (the kept peek, PEEK_HOLD_CONTINUES_READING)", () => {
    for (let late = 0; late <= FIRE_ARRIVAL_JITTER_TICKS; late++) {
      const s = setup();
      for (let i = 0; i < 20; i++) s.step(0, true);
      expect(s.peeking()).toBe(1);
      const at = s.step(0, true);
      for (let k = 0; k < late; k++) s.step(0, true);
      s.reloadAt(at);
      s.step(0, true);
      s.step(0, true);
      expect(s.peeking(), `late ${late}`).toBe(1);
    }
  });

  it('a peek already held when the reload begins is KEPT in the room, as on the page (LEAN_RELOAD_GATE_READING gates the start only)', () => {
    const s = setup();
    for (let i = 0; i < 20; i++) s.step(0, true);
    expect(s.peeking()).toBe(1);
    const at = s.step(0, true);
    s.reloadAt(at);
    s.step(0, true);
    const until = s.p.reloadUntil[0];
    expect(until).toBeGreaterThan(s.p.ran + 10);
    while (s.p.ran < until - 1) { s.step(0, true); expect(s.peeking(), `command ${s.p.ran}`).toBe(1); }   // RED on the fold's head: dropped
  });

  it("R4: the reload delay's press window (the kit timer, `pressLocked`) refuses the start under a moving shotgun reload; its lock past the window does not", () => {
    const s = setup(true);
    s.p.records = [{ ...s.p.records[0], reloadDelay: 1 }, s.p.records[1]];   // a long ReloadDelay, synthetic (60 commands)
    for (let i = 0; i < 20; i++) s.step(1);
    const press = s.step(1);
    s.room.text(1, { type: 'reloadPress', seq: press } as never);
    let refused = 0;
    while (s.p.sim.seq < press + 59) { s.step(1, true); expect(s.peeking(), `command ${s.p.sim.seq}`).toBe(0); refused++; }
    expect(refused).toBe(59);                                       // the window: the commands after the press's, 1 s at 60
    const at = s.step(1);                                           // the page sends its reload at the delay's end
    s.reloadAt(at);
    s.step(1);
    expect(s.p.ran).toBeLessThan(s.p.reloadUntil[0]);
    s.step(1, true);
    expect(s.peeking()).toBe(1);                                    // the moving shotgun reload: not IsReloading
  });

  for (const moving of [true, false]) {
    it(`R4: a pump's after-shot timer (\`lockTimer\`) refuses the start; past it, a ${moving ? 'MOVING pump pick lets the peek start' : 'still pump pick keeps it refused'}`, () => {
      const s = setup(true);
      for (let i = 0; i < 20; i++) s.step(moving ? 1 : 0);
      type Private = {
        layLock(p: Live, w: 0 | 1, count: number, timer: number, clip: number, kind: 'afterShot'): void;
        lockLife(p: Live, w: 0 | 1, posture: 'stand', moving: boolean, family: 'pump', seconds: number): void;
      };
      const room = s.room as unknown as Private;
      // The shot's lock as `fire` lays it (`afterShotLock`: 0.5 s, the timer alone until its clip is picked), then the
      // pick `afterShotPick` makes when the timer runs out -- which a room without the clips skips, so it is made here.
      room.layLock(s.p, 0, s.p.ran, 0.5, 0, 'afterShot');
      const timer = (s.p as unknown as { lockTimer: [number, number] }).lockTimer[0];
      expect(timer).toBeGreaterThan(s.p.ran + 10);
      // `run` picks on the timer's last command (`p.ran >= timer - 1`); the lock's timer part ends a command before it.
      while (s.p.ran < s.p.reloadUntil[0] - 1) { s.step(moving ? 1 : 0, true); expect(s.peeking(), `command ${s.p.ran}`).toBe(0); }
      expect(s.p.ran).toBeLessThan(timer);                          // all of it under the kit timer
      room.lockLife(s.p, 0, 'stand', moving, 'pump', 0.5);         // Moving shotgun pump (DAT_003df0d0) or the still pump
      s.p.reloadUntil[0] += 30;                                     // the clip's part (`afterShotPick`: round(0.5 s x 60))
      s.step(moving ? 1 : 0, true);                                 // the timer's last command, the clip picked
      expect(s.p.ran).toBe(timer - 1);
      expect(s.peeking(), 'the kit timer refuses whatever clip was picked').toBe(0);
      s.step(moving ? 1 : 0, true);                                 // past the timer: the clip alone
      expect(s.p.ran).toBeLessThan(s.p.reloadUntil[0]);
      expect(s.peeking()).toBe(moving ? 1 : 0);
    });
  }
});
