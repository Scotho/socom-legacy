import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THROW_ANIMS, type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { Button, encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { clipsFromPack, motionTableFromArchive } from '../../viewer/src/motionTable';
import type { AnimStats } from '../../viewer/src/animator';
import { CIV_ANIM_SET } from '../../viewer/src/locomotion';
import { bodyOf } from '../../viewer/src/net/body';
import { HitPoser } from '../../viewer/src/net/hitPose';
import type { BoneBox } from '../../viewer/src/net/hitVolumes';
import type { ThrowPose } from '../../viewer/src/throwPose';
import { simSkeletonsFromBytes, type SimSkeleton } from '../../viewer/src/simMap';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../src/room';
import { EXTRAS, hitPoseRoom, PAGE_CLIPS } from './helpers/hitPoseRoom';

/**
 * GUARD-ANIM-SET at the room (LATER 1024; simulation track, reading, pending review; `../../viewer/test/guardAnimSet.test.ts`
 * holds the sets): the room moves and poses each seat on its side's anim set -- the original binds a body's set from its
 * character type (`InitBodyAnimSet`, r0001 0x58C600), `mp_terror`'s the Guard set, `mp_seal`'s the Seal set. A seat's
 * mover dives on its set's `dive_to_prone` clip (the clip the wire carries, `./net/body` travCode), and its hit poser plays
 * its set's walk, jog, crouch idle and dive (the bodies a shot is judged against). A seat seated afresh on the other side
 * (SWITCH TEAMS, `Room.switchTeam`) takes that side's set. The flat-floor cases run without game data (the room tests'
 * convention, `./roomDiveAim.test.ts`'s floor and dive); the hit poser's needs the fixture's skeleton and clips.
 */

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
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
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [], doors: [] };
}

type Live = {
  team: string;
  sim: { seq: number; walker: { state: { vx: number; vz: number } }; moves: { diveClip: string; pose(): { clip: string } | null; state(): { kind: string } } };
};

function setup(rules?: 'classic', bodies?: ConstructorParameters<typeof Room>[3]) {
  let now = 0, seed = 1;
  const room = new Room(flatMap(), null, {
    now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0,
    ...(rules ? { rules } : {}),
  }, bodies);
  const clients = new Map<number, Client>();
  const join = (id: number): void => {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP99' }, `10.0.0.${id}`);
  };
  const live = (id: number): Live => (room as unknown as { players: Map<number, Live> }).players.get(id)!;
  /** One room step, every seat's command its own (`extra[id]`), each seat looking where it spawned. */
  const step = (extra: Record<number, Partial<Command>> = {}): void => {
    for (const [id, c] of clients) {
      const p = live(id);
      if (!p) continue;
      const yaw = c.of('spawn').filter((e) => e.id === id).at(-1)?.yaw ?? 0;
      const cmd: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...extra[id] };
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    }
    now += TICK_MS;
    room.step();
  };
  return { room, join, live, step };
}

describe('GUARD-ANIM-SET at the room: each seat moves and is posed on its side\'s anim set', () => {
  it("a Terrorist seat dives on guard_dive2prone and a SEAL seat on seal_dive2prone -- the clip the wire carries", () => {
    const s = setup();
    s.join(1);
    s.join(2);
    for (let t = 0; t < 10; t++) s.step();
    const terrorist = s.live(1), seal = s.live(2);
    expect([terrorist.team, seal.team]).toEqual(['terrorist', 'seal']);
    expect([terrorist.sim.moves.diveClip, seal.sim.moves.diveClip]).toEqual(['guard_dive2prone', 'seal_dive2prone']);
    for (let t = 0; t < 40; t++) s.step({ 1: { forward: 1 }, 2: { forward: 1 } });   // up to speed
    for (const p of [terrorist, seal]) expect(p.sim.walker.state.vx ** 2 + p.sim.walker.state.vz ** 2).toBeGreaterThanOrEqual(900);
    s.step({ 1: { buttons: Button.Stance, stance: 2, forward: 1 }, 2: { buttons: Button.Stance, stance: 2, forward: 1 } });
    expect([s.live(1).sim.moves.state().kind, s.live(2).sim.moves.state().kind]).toEqual(['dive', 'dive']);
    expect(s.live(1).sim.moves.pose()?.clip).toBe('guard_dive2prone');
    expect(s.live(2).sim.moves.pose()?.clip).toBe('seal_dive2prone');
  });

  it('SWITCH TEAMS seats the player afresh on the other side, on that side\'s set', () => {
    const s = setup('classic');
    s.join(1);                                                     // a classic room, one side seated: it waits, a switch is open
    for (let t = 0; t < 5; t++) s.step();
    expect(s.live(1).team).toBe('terrorist');
    expect(s.live(1).sim.moves.diveClip).toBe('guard_dive2prone');
    expect(s.room.switchTeam(1)).toBe('seal');
    expect(s.live(1).sim.moves.diveClip).toBe('seal_dive2prone');
    expect(s.room.switchTeam(1)).toBe('terrorist');
    expect(s.live(1).sim.moves.diveClip).toBe('guard_dive2prone');
  });
});

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');

describe.skipIf(!MP2 || !PACK || !READERC)(`GUARD-ANIM-SET at the room's hit poser${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const skeletons = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK) : { seal: [], terrorist: [], escortees: [] };
  const clips = PACK ? clipsFromPack(PACK, PAGE_CLIPS) : [];
  const table = READERC ? motionTableFromArchive(READERC) : null;
  const seal = (): SimSkeleton => skeletons.seal[0]!;

  it("the Terrorist seat's hit poser plays the Guard set, the SEAL seat's the Seal set", () => {
    const t = hitPoseRoom(seal(), clips, table);
    t.run(3);
    const setOf = (id: number): string | undefined =>
      (t.room.player(id) as unknown as { poser?: { pose: { animator: { anims: { name: string } } } } | null }).poser?.pose.animator.anims.name;
    expect([t.room.player(1)!.team, t.room.player(2)!.team]).toEqual(['terrorist', 'seal']);
    expect([setOf(1), setOf(2)]).toEqual(['Guard anim set', 'Seal anim set']);
  });

  it("the room's sim plays each side's clips on the disc's motion: at a stick of 0.376 the Terrorist's jog and the SEAL's walk (L1024-PC2), then each set's dive", () => {
    const s = setup(undefined, { seal: [seal()], terrorist: [seal()] });
    s.join(1);
    s.join(2);
    for (let t = 0; t < 10; t++) s.step();
    type Posed = { poser?: { pose: { animator: { stats(): AnimStats } } } | null };
    const played = (id: number): AnimStats => (s.room as unknown as { players: Map<number, Posed> }).players.get(id)!.poser!.pose.animator.stats();
    const top = (id: number): string => played(id).nodes.reduce((a, b) => (b.weight > a.weight ? b : a)).clip;
    for (let t = 0; t < 40; t++) s.step({ 1: { forward: 0.376 }, 2: { forward: 0.376 } });
    expect([top(1), top(2)], 'the walk/jog split by set').toEqual(['seal_jog', 'seal_walk_alert']);
    for (let t = 0; t < 30; t++) s.step({ 1: { forward: 1 }, 2: { forward: 1 } });   // up to the dive's speed
    s.step({ 1: { buttons: Button.Stance, stance: 2, forward: 1 }, 2: { buttons: Button.Stance, stance: 2, forward: 1 } });
    for (let t = 0; t < 3; t++) s.step({ 1: { stance: 2 }, 2: { stance: 2 } });
    expect([s.live(1).sim.moves.state().kind, s.live(2).sim.moves.state().kind]).toEqual(['dive', 'dive']);
    expect([played(1).clip, played(2).clip], "the hit poser's dive").toEqual(['guard_dive2prone', 'seal_dive2prone']);
  });

  /**
   * PRONE-THROW-HITBOX under GUARD-ANIM-SET (the reviews' finding on PR #1033): a seat of either side is posed with the
   * hands, as every page lays them on a remote copy of either side (`../../viewer/src/remotePlayers.ts`' body build:
   * `hands: new ThrowPose(...)`, `play.addPoseLayer(r.hands.layer)`, after `play.setAnimSet(animSetOf(team))`). The
   * posers are the room's own (`room.ts` `hitPose`'s construction), read off each seat; the Terrorist's on the Guard set.
   */
  type RoomPoser = Pick<HitPoser, 'stepBody' | 'boxes'> & { hands: ThrowPose | null; animator: { poseLayers: unknown[]; anims: { name: string } } };
  const roomPoser = (room: Room, id: number): RoomPoser =>
    (room.player(id) as unknown as { poser: { pose: RoomPoser } | null }).poser!.pose;

  it("each seat's room hit poser lays the hands (PRONE-THROW-HITBOX), the Terrorist's on the Guard set and the SEAL's on the Seal set", () => {
    const t = hitPoseRoom(seal(), clips, table);
    t.run(3);
    for (const [id, set] of [[1, 'Guard anim set'], [2, 'Seal anim set']] as const) {
      const pose = roomPoser(t.room, id);
      expect(pose.animator.anims.name, `seat ${id}'s set`).toBe(set);
      expect(pose.hands, `seat ${id}: the hands`).not.toBeNull();
      expect(pose.animator.poseLayers, `seat ${id}: the hands' layer on the animator`).toContain(pose.hands!.layer);
    }
  });

  /** The worst corner's distance between two sets of the same bones' boxes (`./hitPoseThrowLayer.test.ts`' `gap`). */
  const gap = (a: readonly BoneBox[], b: readonly BoneBox[]): number => {
    expect(a.length).toBe(b.length);
    const at = (x: BoneBox, f: readonly number[]): number[] => {
      const p = [0, 1, 2].map((k) => x.box[k]! + (x.box[3 + k]! - x.box[k]!) * f[k]!), w = x.w;
      return [0, 1, 2].map((r) => p[0]! * w[r]! + p[1]! * w[4 + r]! + p[2]! * w[8 + r]! + w[12 + r]!);
    };
    let worst = 0;
    a.forEach((c, i) => {
      expect(c.bone).toBe(b[i]!.bone);
      for (const f of [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])))) {
        const p = at(c, f), q = at(b[i]!, f);
        for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(p[k]! - q[k]!));
      }
    });
    return worst;
  };

  it("a standing throw's hold moves each seat's room-posed boxes against the same seat's pose without it, at the throw's release key", () => {
    for (const id of [1, 2] as const) {
      // two rooms, the same seeds and commands: the seat's room poser fed its body with the throw's hold, and its twin's without
      const held = hitPoseRoom(seal(), clips, table), bare = hitPoseRoom(seal(), clips, table);
      held.run(3); bare.run(3);
      const a = roomPoser(held.room, id), b = roomPoser(bare.room, id);
      expect(a.hands, `seat ${id}: the hands`).not.toBeNull();
      const p = held.room.player(id)!, s = p.sim.body(), tilt = p.sim.walker.rootTilt.q;
      const withHold = bodyOf(id, { ...s, hold: 'seal_throwgrenade', holdSerial: 0 }, EXTRAS), without = bodyOf(id, s, EXTRAS);
      let released = false;
      for (let i = 0; i < 240 && !released; i++) {
        a.stepBody(1 / TICK_HZ, withHold, tilt);
        b.stepBody(1 / TICK_HZ, without, tilt);
        const st = a.hands!.stats();
        expect(st.clip, `seat ${id}: the hands play the throw`).toBe('seal_throwgrenade');
        released = st.phase >= THROW_ANIMS.standThrow.release;
      }
      expect(released, `seat ${id}: the release key reached`).toBe(true);
      expect(gap(a.boxes(), b.boxes()), `seat ${id}: the throw moves the room's boxes`).toBeGreaterThan(1);
    }
  });

  it("a hostage's poser, made as the room makes it (CIV_ANIM_SET, HOSTAGE_HANDS_PLACEHOLDER), lays no hands; a poser made with no set (the tests') still does", () => {
    const hostage = new HitPoser(seal().skeleton, seal().motion!, 1, CIV_ANIM_SET) as unknown as RoomPoser;
    expect(hostage.hands).toBeNull();
    const plain = new HitPoser(seal().skeleton, seal().motion!) as unknown as RoomPoser;
    expect(plain.hands).not.toBeNull();
  });
});

/**
 * The room's two `HitPoser` constructions, by their text (no game data): a player's asks for the hands whatever its side's
 * set (`animSetOf(p.team)`, then `true`); a hostage's passes only `CIV_ANIM_SET` (the constructor's default: none).
 */
describe("GUARD-ANIM-SET's hands: the room's player poser asks for the hands, its hostage poser does not", () => {
  const src = readFileSync(resolve(import.meta.dirname, '../src/room.ts'), 'utf8');
  const body = (head: string): string => {
    const at = src.indexOf(head);
    expect(at, head).toBeGreaterThan(0);
    return src.slice(at, src.indexOf('\n  }\n', at));
  };
  it("hitPose: new HitPoser(..., animSetOf(p.team), true)", () => {
    expect(body('private hitPose(p: Player)')).toContain('new HitPoser(body.skeleton, body.motion, HISTORY + 1, animSetOf(p.team), true)');
  });
  it('hostagePose: new HitPoser(..., CIV_ANIM_SET) with no hands argument', () => {
    expect(body('private hostagePose(')).toContain('new HitPoser(hit.skeleton, hit.motion, HISTORY + 1, CIV_ANIM_SET)');
  });
});
