import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CollisionOwner, GridParams, SpawnSlot, WeaponRecord, WorldPoly } from '@s2u/scene';
import { Accuracy, fireInterval, perturb } from '../../viewer/src/accuracy';
import {
  Button, cameraLook, encodeCommands, EYE_HEIGHT, faceToward, groundGrid, packGround, PROTOCOL_VERSION, ringFor, ShotCone, TICK_HZ,
  type ClientEvent, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { claimDepth } from '../../viewer/src/net/shotCone';
import { pelletsOf } from '../../viewer/src/firearms';
import type { ReplayRefusal } from '../src/replay/format';
import type { RoomRecorder } from '../src/replay/recorder';
import { CONE_REFUSED_ROUND_BLOOM_ADAPTATION, Room, type Conn } from '../src/room';

/**
 * LATER 1652 W8 (1), THE REFUSAL CASCADE (CONE_REFUSED_ROUND_BLOOM_ADAPTATION): a round the room refuses at the cone
 * (`fire: cone: *`) was refused without a bloom, while the page -- the console, whose every round fired blooms
 * (`FUN_005c3360` from `FUN_005c5340` D:L479542; research 84 s3, "Each round") -- kept it spent and bloomed (S6). The
 * page's cone was then a step ahead of the room's and the rest of the burst refused `cone` (16 live replays: 79-100% of
 * the rounds after a cone refusal, against 1-3% after a take). The fix: a cone-refused round that passed the rate check
 * and every other check before the cone blooms the room's cone as a taken round does (`ShotCone.round(seq, depth)`) and
 * stands as the cadence's last round, so a spray of cone-refused claims cannot pump the bloom.
 *
 * The harness is LATER 326's (`roomRefusedRoundCone.test.ts`): the page's `Accuracy`, each round at 0.95 of its cone's
 * corner, one ordered socket. The spoiled round is claimed at 3x the page's corner -- outside the room's cone, refused
 * `fire: cone: cone` -- and the page blooms it as it blooms every round.
 *
 * W8 (2) (REFUSAL_RECORD_ADAPTATION, an instrument): the refusal's replay record carries the claim's direction, muzzle
 * point and aim point and the room's own aim point (`ShotCone.aimPoint`), optional fields an older reader ignores.
 */

const PIN = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };
const byName = (name: string): WeaponRecord => Object.values(PIN.records).find((w) => w.name === name)!;
const M4A1 = byName('M4A1'), SPAS = byName('Spas 12'), DE = PIN.records['7']!;
type V3 = [number, number, number];
type Fire = Extract<ClientEvent, { type: 'fire' }>;
const TICK_MS = 1000 / TICK_HZ;
const unitV = (a: readonly number[]): V3 => { const l = Math.hypot(a[0]!, a[1]!, a[2]!); return [a[0]! / l, a[1]! / l, a[2]! / l]; };
const cycleOf = (rec: WeaponRecord): number => Math.min(...rec.fireModes.filter((m) => m > 0).map((m) => fireInterval(rec.fireWait, m)), rec.fireWait) * TICK_HZ - 1;
const STILL = { stance: 'stand' as const, rawStance: 'stand' as const, velocity: [0, 0, 0] as V3, airborne: false, yawRate: 0, pitchRate: 0, zoomState: 0, sticks: { forward: 0, right: 0, turn: 0, pitch: 0 } };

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
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  const respawns = [0, 1, 2].flatMap((i) => [slot(0, i, -600, -500 + i * 500), slot(1, i, 600, -500 + i * 500)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns, notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

interface Row { round: number; out: string; roundsBefore: number; roundsAfter: number; burstBefore: number; burstAfter: number; throwBefore: unknown; throwAfter: unknown }

function seat(rec: WeaponRecord) {
  let now = 0, s = 1;
  const refusals: ReplayRefusal[] = [];
  const recorder: RoomRecorder = {
    snapshot: () => undefined, event: () => undefined, players: () => undefined, close: () => undefined,
    refusal: (_tick, r) => { refusals.push(r); },
  };
  const room = new Room(flatMap(), null, { now: () => now, random: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, launchCountdownS: 0, recorder }, null, null);
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP99' }, `10.0.0.${id}`);
  room.step();
  const p = room.player(1)!, q = room.player(2)!;
  const P = p as unknown as { records: [WeaponRecord, WeaponRecord]; cone: ShotCone; mags: { rounds(): number }[]; throwStart: unknown };
  P.records = [rec, DE]; P.cone = new ShotCone(rec); P.mags = [ringFor(rec), ringFor(DE)];
  p.sim.walker.place(0, 20, 0); q.sim.walker.place(100, 20, 0);
  const R = room as unknown as { fire: (pp: unknown, ev: Fire) => void };
  const orig = R.fire.bind(room);
  const rows: Row[] = [];
  const roundOf = new Map<number, number>();
  R.fire = (pp: unknown, ev: Fire): void => {
    const round = roundOf.get(ev.seq) ?? -1;
    room.takeDrops();
    const before = { rounds: P.mags[0]!.rounds(), burst: p.cone.state().burst, throwStart: P.throwStart };
    orig(pp, ev);
    const d = room.takeDrops();
    rows.push({
      round, out: d ? Object.keys(d).join('+') : 'fired', roundsBefore: before.rounds, roundsAfter: P.mags[0]!.rounds(), burstBefore: before.burst, burstAfter: p.cone.state().burst,
      throwBefore: before.throwStart, throwAfter: P.throwStart,
    });
  };
  return { room, p, rows, roundOf, refusals, advance: (ms: number): void => { now += ms; } };
}

/**
 * `spoiled`: the round claimed at 3x the page's corner (refused `cone`). `junk`: that many more claims sent at the same
 * command, outside the cone too (a spray at one command). `junkDir`: those claims' direction made 3 long (refused 'dir',
 * before the cone). `junkFirst`: the junk sent before the spoiled round, not after. `withAt`: the spoiled round names
 * its aim point (`at`, 200 along the look). `how` (the review's F2, F3): 'cone' as above; 'eye', the claim inside the
 * page's corner from an eye 100 to the side (refused `cone: eye`); 'at', inside the corner with an aim point 50 off the
 * look (refused `cone: at`); 'muzzleOut', at 3x the corner from a muzzle 80 along the aim (refused `muzzle far`).
 * `armThrow`: a throw's request stands when the spoiled round is judged (the review's F4).
 */
interface Spoil { spoiled: number; junk?: number; junkDir?: boolean; junkFirst?: boolean; withAt?: boolean; how?: 'cone' | 'eye' | 'at' | 'muzzleOut'; armThrow?: boolean }

function burst(spoil: Spoil) {
  const s = seat(M4A1);
  const { room, p } = s;
  const target: V3 = [100, 12, 300];
  let look = { yaw: 0, pitch: 0 };
  let seq = p.sim.seq;
  const history: Command[] = [];
  const kit = new Accuracy(M4A1);
  const interval = cycleOf(M4A1) + 1;
  const warm = 120, total = 12;
  let fired = 0, nextFire = Infinity, round = 0, lastShot = -1;
  let base: { eye: V3; from: V3; look: V3 } | null = null;
  const corners = [[1, 1], [-1, -1], [1, -1], [-1, 1]] as const;
  const how = spoil.how ?? 'cone';
  const blooms: { seq: number; depth: number | null | undefined }[] = [];
  const bloom = p.cone.round.bind(p.cone);
  p.cone.round = (sq: number, depth?: number | null): void => { blooms.push({ seq: sq, depth }); bloom(sq, depth); };
  let spoiledClaim: Fire | null = null;
  for (let t = 0; t < warm + 600; t++) {
    if (t === 2) {
      const st = p.sim.walker.state;
      look = faceToward({ feet: [st.x, st.y, st.z], posture: p.sim.walker.posture }, target);
      p.sim.allowSnap();
    }
    if (t === warm - 4 && !base) {
      const f = p.cone.frame(p.sim.seq);
      if (f) { const c = cameraLook(f); base = { eye: c.eye, look: c.look, from: [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]] }; }
    }
    const shooting = t >= warm && fired < total;
    const triggerOn = t >= warm && (fired < total || t <= lastShot + 3);
    if (t === warm) { kit.trigger(); nextFire = t; }
    kit.update(1 / 60, STILL);
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, ...look, turn: 0, buttons: triggerOn ? Button.Trigger : 0, stance: 0, weapon: 0 };
    history.push(cmd);
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: history.slice(-3) }));
    if (shooting && t >= nextFire && base) {
      const spoiled = fired + 1 === spoil.spoiled;
      const c = kit.cone(0, 1), [kx, ky] = corners[fired % 4]!;
      // Outside: 3x the page's corner, and at least 0.1 off (the first round's cone is a point).
      const r = spoiled && (how === 'cone' || how === 'muzzleOut') ? Math.max(3 * c.radius, 0.1) : 0.95 * c.radius;
      const aim = unitV(perturb(base.look, { offsetX: c.offsetX + r * kx, offsetY: c.offsetY + r * ky, radius: 0 }));
      kit.round(0, 'stand');                                     // the page blooms every round it fires, the spoiled one too
      const eye: V3 = spoiled && how === 'eye' ? [base.eye[0] + 100, base.eye[1], base.eye[2]] : base.eye;
      const point: V3 = [base.eye[0] + aim[0] * 200, base.eye[1] + aim[1] * 200, base.eye[2] + aim[2] * 200];
      const from: V3 = spoiled && how === 'muzzleOut' ? [base.eye[0] + aim[0] * 80, base.eye[1] + aim[1] * 80, base.eye[2] + aim[2] * 80] : base.from;
      const dir = unitV([point[0] - from[0], point[1] - from[1], point[2] - from[2]]);
      const at: V3 | null = spoiled && how === 'at' ? [point[0], point[1] + 50, point[2]] : spoiled && spoil.withAt ? point : null;
      const ev = { type: 'fire', seq, from, dir, eye, aim, weapon: 0, ...(at ? { at } : {}) } as const;
      s.roundOf.set(seq, ++round);
      const junk = (): void => {
        for (let j = 0; j < (spoil.junk ?? 0); j++) {
          const jd: V3 = spoil.junkDir ? [dir[0] * 3, dir[1] * 3, dir[2] * 3] : dir;
          room.text(1, { ...ev, dir: jd, viewTick: room.tick } as Fire);
        }
      };
      if (spoiled && spoil.junkFirst) junk();
      if (spoiled && spoil.armThrow) (p as unknown as { throwStart: unknown }).throwStart = { seq, kind: 'frag', count: 0 };
      if (spoiled) spoiledClaim = { ...ev, viewTick: room.tick } as Fire;
      room.text(1, { ...ev, viewTick: room.tick } as Fire);
      if (spoiled && !spoil.junkFirst) junk();
      fired++;
      lastShot = t;
      nextFire = t + interval;
    }
    s.advance(TICK_MS);
    room.step();
    if (fired >= total && s.rows.filter((x) => x.round > 0).length >= total + (spoil.junk ?? 0) && t > lastShot + 3) break;
  }
  return { rows: s.rows, refusals: s.refusals, burst: Math.max(0, ...s.rows.map((x) => x.burstAfter)), page: kit.state().burst, blooms, spoiledClaim: spoiledClaim as Fire | null, p };
}

/**
 * The review's F1/F2 (a shotgun's pull): one pull of the Spas 12 at one command, its rays in order -- 'in' at the cone's
 * centre, 'out' 0.3 off the look (outside the room's cone, refused `cone: cone`) -- then `extra` more 'out' rays at the
 * same command (a forged spray past the shell's pellets). Returns each ray's outcome, the shells spent and the bloom.
 */
function pull(rays: readonly ('in' | 'out')[], extra = 0) {
  const { room, p, rows, advance } = seat(SPAS);
  const P = p as unknown as { mags: { rounds(): number }[] };
  let look = { yaw: 0, pitch: 0 }, seq = p.sim.seq, base: { eye: V3; look: V3; from: V3 } | null = null;
  const hist: Command[] = [];
  const warm = 120;
  let burst0 = -1, shells0 = -1;
  for (let t = 0; t < warm + 10; t++) {
    if (t === 2) { const st = p.sim.walker.state; look = faceToward({ feet: [st.x, st.y, st.z], posture: p.sim.walker.posture }, [100, 12, 300]); p.sim.allowSnap(); }
    if (t === warm - 4) {
      const f = p.cone.frame(p.sim.seq)!; const c = cameraLook(f);
      base = { eye: c.eye as V3, look: c.look as V3, from: [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]] };
    }
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, ...look, turn: 0, buttons: t >= warm ? Button.Trigger : 0, stance: 0, weapon: 0 };
    hist.push(cmd);
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: hist.slice(-3) }));
    if (t === warm) {
      burst0 = p.cone.state().burst; shells0 = P.mags[0]!.rounds();
      const mk = (kind: 'in' | 'out'): Fire => {
        const aim = unitV(perturb(base!.look, { offsetX: kind === 'out' ? 0.3 : 0, offsetY: 0, radius: 0 }));
        const point: V3 = [base!.eye[0] + aim[0] * 200, base!.eye[1] + aim[1] * 200, base!.eye[2] + aim[2] * 200];
        const from = base!.from;
        return { type: 'fire', seq, from, dir: unitV([point[0] - from[0], point[1] - from[1], point[2] - from[2]]), eye: base!.eye, aim, weapon: 0, viewTick: room.tick };
      };
      for (const r of rays) room.text(1, mk(r));
      for (let k = 0; k < extra; k++) room.text(1, mk('out'));
    }
    advance(TICK_MS); room.step();
  }
  return { outs: rows.map((r) => r.out), shells: shells0 - P.mags[0]!.rounds(), burst: p.cone.state().burst - burst0, rows };
}

const log = (name: string, got: ReturnType<typeof burst>): void => {
  console.log(`LATER 1652 ${name}: ${got.rows.map((x) => `${x.round}:${x.out}`).join(' ')}; room ${got.burst} page ${got.page}`);
};

describe('LATER 1652 W8: a cone-refused round blooms the room\'s cone, so the rounds after it are not refused (the refusal cascade)', () => {
  it('the adaptation is named', () => {
    expect(CONE_REFUSED_ROUND_BLOOM_ADAPTATION).toBe("a round refused at the cone, past the rate and every check before the cone, blooms the room's cone once (a pull: once a ray) and stands as the cadence's last round");
  });

  it('RED: a burst whose fifth round is refused at the cone, then honest rounds at the page\'s bloomed spread: every later round is taken', () => {
    const got = burst({ spoiled: 5 });
    log('cone', got);
    const mid = got.rows.find((x) => x.round === 5)!;
    const later = got.rows.filter((x) => x.round > 5);
    expect(mid.out).toBe('fire: cone: cone');
    expect(mid.burstAfter, 'the cone-refused round bloomed the room\'s cone').toBe(mid.burstBefore + 1);
    expect(mid.roundsAfter, 'the room spends nothing for it (S6: the page keeps its own spent)').toBe(mid.roundsBefore);
    expect(later.filter((x) => x.out !== 'fired'), 'no honest round after it is refused').toEqual([]);
    expect(later.length).toBe(7);
    expect(got.burst, 'the room\'s cone took every round the page bloomed').toBe(got.page);
  });

  it('a spray of cone-refused claims at the same command blooms once: the rest are refused rate, unbloomed', () => {
    const got = burst({ spoiled: 5, junk: 10 });
    log('cone spray', got);
    const at5 = got.rows.filter((x) => x.round === 5);
    expect(at5.length).toBe(11);
    expect(at5[0]!.out).toBe('fire: cone: cone');
    expect(at5.slice(1).map((x) => x.out), 'the spray past the first is refused at the rate').toEqual(Array(10).fill('fire: rate'));
    expect(at5.slice(1).every((x) => x.burstAfter === x.burstBefore), 'no junk round blooms').toBe(true);
    expect(at5[at5.length - 1]!.burstAfter - at5[0]!.burstBefore, 'one bloom for the command').toBe(1);
    expect(got.rows.filter((x) => x.round > 5 && x.out !== 'fired')).toEqual([]);
    expect(got.burst).toBe(got.page);
  });

  it("the review's F2: junk rays refused before the cone (a direction 3 long, refused dir) bloom nothing and take no cadence: the cone-refused round after them at the same command still blooms once", () => {
    const got = burst({ spoiled: 5, junk: 5, junkDir: true, junkFirst: true });
    log('dir then cone', got);
    const at5 = got.rows.filter((x) => x.round === 5);
    expect(at5.map((x) => x.out)).toEqual([...Array(5).fill('fire: dir'), 'fire: cone: cone']);
    expect(at5.slice(0, 5).every((x) => x.burstAfter === x.burstBefore), 'no pre-cone junk round blooms').toBe(true);
    expect(at5[5]!.burstAfter, 'the cone-refused round blooms once').toBe(at5[5]!.burstBefore + 1);
    expect(got.rows.filter((x) => x.round > 5 && x.out !== 'fired')).toEqual([]);
    expect(got.burst).toBe(got.page);
  });

  it("the plan's RED, the review's F2: the FIRST round of a burst refused at the cone, then honest rounds: every later round is taken", () => {
    const got = burst({ spoiled: 1 });
    log('first cone', got);
    const first = got.rows.find((x) => x.round === 1)!;
    expect(first.out).toBe('fire: cone: cone');
    expect(first.burstAfter).toBe(first.burstBefore + 1);
    expect(got.rows.filter((x) => x.round > 1 && x.out !== 'fired')).toEqual([]);
    expect(got.rows.filter((x) => x.round > 1).length).toBe(11);
    expect(got.burst).toBe(got.page);
  });

  for (const [how, word] of [['eye', 'fire: cone: eye'], ['at', 'fire: cone: at']] as const) {
    it(`the review's F2: a round refused '${word}' blooms once and the rounds after it are taken`, () => {
      const got = burst({ spoiled: 5, how });
      log(how, got);
      const mid = got.rows.find((x) => x.round === 5)!;
      expect(mid.out).toBe(word);
      expect(mid.burstAfter).toBe(mid.burstBefore + 1);
      expect(mid.roundsAfter).toBe(mid.roundsBefore);
      expect(got.rows.filter((x) => x.round > 5 && x.out !== 'fired')).toEqual([]);
      expect(got.burst).toBe(got.page);
      if (how === 'at') {
        // The review's F5: the bloom's depth is the room's, through `aimPoint`'s clamp (an `at` in open air 50 off the
        // look stands nowhere the room knows: the hull's point instead), not the claim's own.
        const c = got.spoiledClaim!;
        const b = got.blooms.find((x) => x.seq === c.seq)!;
        const claim = { eye: c.eye, aim: c.aim, from: c.from, dir: c.dir, at: c.at! };
        const roomAt = got.p.cone.aimPoint(claim.eye, claim.aim, claim.at);
        expect(Math.hypot(roomAt[0] - claim.at[0]!, roomAt[1] - claim.at[1]!, roomAt[2] - claim.at[2]!), 'the room clamps the aim point').toBeGreaterThan(1);
        expect(b.depth).toBe(claimDepth({ ...claim, at: roomAt }));
        expect(b.depth).not.toBe(claimDepth(claim));
      }
    });
  }

  it("the review's F3: a round refused at the muzzle (muzzle far) whose claim is outside the cone too blooms once, as the page did, and the rounds after it are taken", () => {
    const got = burst({ spoiled: 5, how: 'muzzleOut' });
    log('muzzle out', got);
    const mid = got.rows.find((x) => x.round === 5)!;
    expect(mid.out).toBe('fire: muzzle far');
    expect(mid.burstAfter).toBe(mid.burstBefore + 1);
    expect(mid.roundsAfter).toBe(mid.roundsBefore);
    expect(got.rows.filter((x) => x.round > 5 && x.out !== 'fired')).toEqual([]);
    expect(got.burst).toBe(got.page);
  });

  it("the review's F3: a spray of muzzle-and-cone refused claims at one command blooms once", () => {
    const got = burst({ spoiled: 5, how: 'muzzleOut', junk: 6 });
    const at5 = got.rows.filter((x) => x.round === 5);
    expect(at5[0]!.out).toBe('fire: muzzle far');
    expect(at5.slice(1).map((x) => x.out)).toEqual(Array(6).fill('fire: rate'));
    expect(at5[at5.length - 1]!.burstAfter - at5[0]!.burstBefore).toBe(1);
  });

  it("the review's F4: a cone-refused round ends the throw's request, as a taken or rate-refused round does", () => {
    const got = burst({ spoiled: 5, armThrow: true });
    const mid = got.rows.find((x) => x.round === 5)!;
    expect(mid.out).toBe('fire: cone: cone');
    expect(mid.throwBefore, 'the request stood when the round was judged').not.toBeNull();
    expect(mid.throwAfter).toBeNull();
  });

  describe("the review's F1/F2: a shotgun's pull", () => {
    const N = pelletsOf(SPAS);

    it('the Spas 12 fires more than one pellet a pull', () => { expect(N).toBeGreaterThan(1); });

    it('F1 RED: the first ray outside the cone, the rest inside: the first is refused cone and blooms, the rest are taken (N - 1 pellets, one shell)', () => {
      const got = pull(['out', ...Array<'in'>(N - 1).fill('in')]);
      console.log(`LATER 1652 F1 pull: ${got.outs.join(' ')}; shells ${got.shells} bloom ${got.burst}`);
      expect(got.outs).toEqual(['fire: cone: cone', ...Array(N - 1).fill('fired')]);
      expect(got.shells, 'one shell for the pull').toBe(1);
      expect(got.burst, 'each ray blooms once').toBe(N);
    });

    it("a later ray outside the cone of a taken pull (fireAt's ofVolley branch) is refused cone, blooms and counts in the rays: the rest are taken, forged rays past the pellets bloom nothing", () => {
      const got = pull(['in', 'out', ...Array<'in'>(N - 2).fill('in')], 5);
      expect(got.outs.slice(0, N)).toEqual(['fired', 'fire: cone: cone', ...Array(N - 2).fill('fired')]);
      expect(got.outs.slice(N), "past the pull's pellets: refused at the rate").toEqual(Array(5).fill('fire: rate'));
      expect(got.shells).toBe(1);
      expect(got.burst, 'at most the pellets bloom').toBe(N);
    });

    it("every ray outside the cone (the first ray's branch; each later ray judged as the pull's first): each refused cone and bloomed, no shell, forged rays past the pellets bloom nothing", () => {
      const got = pull(Array<'out'>(N).fill('out'), 5);
      expect(got.outs.slice(0, N)).toEqual(Array(N).fill('fire: cone: cone'));
      expect(got.outs.slice(N)).toEqual(Array(5).fill('fire: rate'));
      expect(got.shells).toBe(0);
      expect(got.burst).toBe(N);
    });

    it("two rays outside, then inside: the first inside is taken as the pull's first ray, the rest ride it", () => {
      const got = pull(['out', 'out', ...Array<'in'>(N - 2).fill('in')]);
      expect(got.outs).toEqual(['fire: cone: cone', 'fire: cone: cone', ...Array(N - 2).fill('fired')]);
      expect(got.shells).toBe(1);
      expect(got.burst).toBe(N);
    });
  });

  it('a junk ray before any cone refusal (the direction 3 long, inside the cycle) blooms nothing', () => {
    const { room, p, rows, advance } = seat(M4A1);
    let seq = p.sim.seq;
    const hist: Command[] = [];
    let base: { eye: V3; look: V3; from: V3 } | null = null;
    for (let t = 0; t < 130; t++) {
      if (t === 116) { const f = p.cone.frame(p.sim.seq)!; const c = cameraLook(f); base = { eye: c.eye as V3, look: c.look as V3, from: [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]] }; }
      const cmd: Command = { seq: ++seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: t >= 120 ? Button.Trigger : 0, stance: 0, weapon: 0 };
      hist.push(cmd);
      room.binary(1, encodeCommands({ viewTick: room.tick, commands: hist.slice(-3) }));
      if (t === 120) {
        const ev = { type: 'fire', seq, from: base!.from, dir: [0, 0, 3], eye: base!.eye, aim: base!.look, weapon: 0, viewTick: room.tick } as const;
        for (let j = 0; j < 4; j++) room.text(1, ev as unknown as Fire);
      }
      advance(TICK_MS); room.step();
    }
    expect(rows.map((x) => x.out)).toEqual(Array(4).fill('fire: dir'));
    expect(rows.every((x) => x.burstAfter === x.burstBefore)).toBe(true);
  });

  it('W8 (2): the refusal record carries the claim\'s direction, muzzle point and aim point, and the room\'s aim point', () => {
    const got = burst({ spoiled: 5, withAt: true });
    const r = got.refusals.find((x) => x.why.startsWith('fire: cone'))!;
    expect(r, 'a cone refusal was recorded').toBeDefined();
    expect(r.dir).toHaveLength(3);
    expect(Math.hypot(...r.dir!)).toBeCloseTo(1, 6);
    expect(r.from).toHaveLength(3);
    expect(r.at).toHaveLength(3);
    expect(r.roomAt).toHaveLength(3);
    // The claim's `at` is in open air, 200 along the look and far from any body: the room takes the hull's point instead.
    expect(Math.hypot(r.roomAt![0]! - r.at![0]!, r.roomAt![1]! - r.at![1]!, r.roomAt![2]! - r.at![2]!)).toBeGreaterThan(1);
  });

  it('W8 (2): a claim with no aim point records `at` and the room\'s aim point as null', () => {
    const got = burst({ spoiled: 5 });
    const r = got.refusals.find((x) => x.why.startsWith('fire: cone'))!;
    expect(r.dir).toHaveLength(3);
    expect(r.from).toHaveLength(3);
    expect(r.at).toBeNull();
    expect(r.roomAt).toBeNull();
  });
});
