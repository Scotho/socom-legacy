// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseAnimSets, segmentHits, surfaceMaterial, type V3, type WorldPoly } from '@s2u/scene';
import { loadSimMap } from '../../viewer/src/simMap';
import {
  decodeSnapshot, DoorSet, encodeCommands, EYE_HEIGHT, groundGrid, pickDoor, PROTOCOL_VERSION, TICK_HZ,
  type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { blastLine } from '../../viewer/src/sceneHealth';
import { forkGround, ROOM_SKIP_EFFECTS_READING, WorldState } from '../../viewer/src/worldState';
import { doorFixture, swingToRest } from '../../viewer/test/helpers/doorFixture';
import { HOSTAGE_ID_BASE } from '../src/extraction';
import { forkSimMap } from '../src/server';
import { Room, type Conn } from '../src/room';

/**
 * DF-8 (research 387, Fish Hook as built): MP71's doors, planks and a joiner's snapshot through the room, read off the
 * disc (`RUN/MP71.ZDB`, `MZANIM.ZAR`'s set `mission`, `READERM.ZAR`'s `actions.rdr`). MP71 is not a committed fixture
 * (DF-2 adds it): this file reads `SOCOM_DISC` (or `SOCOM_PC_ROOT`'s `game/disc`) and SKIPS without it -- a skip is said,
 * never a pass. The access barriers are `viewer/test/accessBarriers.test.ts`'s MP71 block, the panes
 * `viewer/test/panes.parity.test.ts`'s.
 *
 * - The doors (387 §4): six `DOOR` records, range 30, elevation -1 -- so `FUN_005aa240`'s reach has no height term on
 *   any of them (D:L463895-463899: the height test runs only when the record's `+0x20` is not -1); what keeps
 *   `door_ft_2` (floor y 179) and `door_ft_5` (y 222) apart is the pick's ray (`FUN_0031e160`), not the reach.
 * - The planks (387 §2): `plankaccess1..3`, HP 0 / shield 0 on `wood_planks/good_parts/di_good` (four polygons), flags
 *   0x2b; any round reaches shield 0 (`FUN_003c7490` D:L318622) and the death runs at HP <= 0 after the hit
 *   (`FUN_00273a50` D:L120980-120990) -- `EXECUTE_ACTION set_plankN` -> `plank_actionN` (type 8, points 0) ->
 *   `destroy_plankN`; never a C4 target (`FUN_002739b0`: HP above 0). The round's reset restores them (`FUN_002ac0e0`
 *   D:L151976-151991).
 * - The joiner (387 §6; research 175 §5.4's last acceptance line): a door open, a pane broken and a barrier blown at
 *   once with the three hostages, in a late joiner's welcome and first snapshot.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP71.ZDB')));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP71.ZDB absent -- skipped (MP71 is no fixture until DF-2)';

class Client implements Conn {
  events: ServerEvent[] = [];
  frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); else this.frames.push(frame); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
  last() { return decodeSnapshot(this.frames[this.frames.length - 1]!); }
}

type Live = { alive: boolean; score: number; sim: { walker: { state: { x: number; y: number; z: number } } } };

const DOORS = ['door_ft_2', 'door_ft_3', 'door_ft_5', 'door_ft_6', 'door_rg_1', 'door_rg_2'];
const PLANK = (n: number) => `worldmodel/plankaccess${n}/wood_planks=wood_planks`;
/** A vertical segment through each plank's second polygon (its centre 4 u either side along its normal): 2 polygons. */
const PLANK_WITNESS: [V3, V3][] = [
  [[2359.927, 213.297, 889.917], [2360.599, 221.248, 890.489]],
  [[2074.389, 184.3, 1180.608], [2074.881, 192.122, 1179]],
  [[2375.95, 171.757, 1192.39], [2376.395, 179.734, 1192.791]],
];
const WGLASS = (house: string) => `worldmodel/${house}/window01=window01/wframe/wglass`;
const ACCESS2 = 'worldmodel/access2/access_point=access_point';

let cached: SimMap | null = null;
const load = async (): Promise<SimMap> => (cached ??= await loadSimMap(new FsAssetSource(DISC!), 'RUN/MP71.ZDB'));

/** A classic EXTRACTION room on MP71 (game type 4); seats join by `join`, one tick a `step`, a door packet by `door`. */
function roomOn(map: SimMap) {
  let now = 0;
  const room = new Room({ ...forkSimMap(map), gameType: 4 }, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, rules: 'classic', roundSeconds: 360 });
  const clients = new Map<number, Client>();
  const seqs = new Map<number, number>();
  const join = (id: number): Client => {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP71' }, `192.0.2.${id}`);
    return c;
  };
  const step = (doorOf?: { id: number; door: number }): void => {
    for (const id of clients.keys()) {
      if (!room.player(id)) continue;
      const seq = Math.max(seqs.get(id) ?? 0, room.player(id)!.sim.seq) + 1;
      seqs.set(id, seq);
      const c: Command = { seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      if (doorOf?.id === id) room.text(id, { type: 'door', seq, door: doorOf.door } as never);
    }
    now += 1000 / TICK_HZ;
    room.step();
  };
  const players = (room as unknown as { players: Map<number, Live> }).players;
  /** Seat `id` stands at `at` and presses door `i`; true when the room swung it (a `doorUse` to that seat). */
  const use = (id: number, i: number, at: readonly number[]): boolean => {
    for (let k = 0; k < 900 && room.doors.state(i).busy; k++) step();   // any earlier swing ended
    const p = players.get(id)!;
    Object.assign(p.sim.walker.state, { x: at[0], y: at[1], z: at[2] });
    const c = clients.get(id)!;
    const before = c.of('doorUse').filter((e) => e.door === i).length;
    step({ id, door: i });
    const took = c.of('doorUse').filter((e) => e.door === i).length > before;
    for (let k = 0; k < 900 && room.doors.state(i).busy; k++) step();
    return took;
  };
  return { room, join, step, use, player: (id: number) => players.get(id)! };
}

describe.skipIf(!DISC)(`DF-8: Fish Hook's doors, planks and a joiner's snapshot (dev disc${SKIP})`, () => {
  it('the six doors bind with their programs (range 30, elevation -1), swing open from one seat and shut from the other; door_ft_2 and door_ft_5 are picked only from their own floor; the round reset shuts them', async () => {
    const map = await load();
    const specs = map.doors!;
    expect(specs.map((d) => [d.node, d.valve, d.range, d.elevation, d.programs.map((p) => p.name)])).toEqual(
      DOORS.map((n) => [n, n, 30, -1, [n.startsWith('door_rg') ? 'singleDoor_right' : 'singleDoor_left']]),
    );
    // Each leaf is its `door_slab`'s five polygons; each door node's reference saves its transform (MapMeta.initial).
    for (const d of specs) {
      expect(d.owners.map((i) => map.ground.owners[i]!.count).reduce((a, b) => a + b, 0), d.node).toBe(5);
      expect(map.meta!.initial.find((e) => e.path === `worldmodel/${d.node}`)?.saveTransform, d.node).toBe(true);
    }
    const fx = specs.map((_, i) => doorFixture(map, i));

    // The pick (FUN_005aa240 through the ray query): from either side of door_ft_2 (feet y 179) the reticle on its own
    // leaf takes it and on door_ft_5's (one floor up, 23 u off on the ground) takes nothing -- the floor between meets
    // the ray first. From door_ft_5's floor its own leaf is taken, and door_ft_2's from the near side is not; from
    // the far side the view down meets door_ft_5's own leaf first.
    const doors = new DoorSet(specs, forkGround(map.ground));
    const grid = groundGrid(map.ground);
    const pick = (from: V3, at: V3): number | null => {
      const eye: V3 = [from[0], from[1] + EYE_HEIGHT, from[2]];
      return pickDoor(doors, grid, eye, [eye[0] + (at[0] - eye[0]) * 3, eye[1] + (at[1] - eye[1]) * 3, eye[2] + (at[2] - eye[2]) * 3], from);
    };
    const [ft2, ft5] = [fx[0]!, fx[2]!];
    expect(ft2.from[1]).toBe(179);
    expect(ft5.from[1]).toBe(222);
    for (const end of [ft2.from, ft2.to]) expect([pick(end, ft2.center), pick(end, ft5.center)]).toEqual([0, null]);
    expect([pick(ft5.from, ft5.center), pick(ft5.from, ft2.center)]).toEqual([2, null]);
    expect([pick(ft5.to, ft5.center), pick(ft5.to, ft2.center)]).toEqual([2, 2]);

    // In the room: seat 1 opens each door from its fixture's near side, seat 2 shuts it from the far side.
    const s = roomOn(map);
    s.join(1); s.join(2);
    for (let t = 0; t < 10; t++) s.step();
    expect(s.player(1).alive && s.player(2).alive).toBe(true);
    for (let i = 0; i < 6; i++) {
      expect(s.use(1, i, fx[i]!.from), `${DOORS[i]} opened by seat 1`).toBe(true);
      expect(s.room.doors.state(i).open, DOORS[i]).toBe(true);
      expect(s.use(2, i, fx[i]!.to), `${DOORS[i]} shut by seat 2`).toBe(true);
      expect(s.room.doors.state(i).open, DOORS[i]).toBe(false);
    }
    // All six open, then the round's reset (FUN_002ac0e0 D:L151976-151991; the room's `world.reset`, `doors.reset`):
    // every valve 0 and every leaf back where it stood.
    const leaves = specs.map((_, i) => s.room.doors.leaf(i).map((p) => Array.from(p)));
    for (let i = 0; i < 6; i++) expect(s.use(1, i, fx[i]!.from)).toBe(true);
    expect(specs.map((_, i) => s.room.doors.state(i).open)).toEqual([true, true, true, true, true, true]);
    s.room.world.reset();
    s.room.doors.reset();
    expect(specs.map((_, i) => [s.room.doors.state(i).open, s.room.doors.valve(i)])).toEqual(specs.map(() => [false, 0]));
    specs.forEach((_, i) => s.room.doors.leaf(i).forEach((p, k) => Array.from(p).forEach((v, j) => expect(v).toBeCloseTo(leaves[i]![k]![j]!, 3))));
    swingToRest(doors, 0);
  }, 180_000);

  it('the three planks bind HP 0 / shield 0 (flags 0x2b) and break on any round, even rating 0: four polygons out, whats_left on, never a C4 target, no points; the page plays .WOOD_DEBRIS and bad_parts; the reset restores them', async () => {
    const map = await load();
    const bytes = new Uint8Array(readFileSync(join(DISC!, 'RUN/MP71.ZDB')));
    const anims = parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims);
    const list = map.meta!.scene!.destructibles;
    for (const n of [1, 2, 3]) {
      const a = anims.find((x) => x.name === `plankaccess${n}`)!;
      expect(a.params.flags).toBe(0x2b);                               // bit 3 (the authority guard's; 387 §2.3) set
      const [d, ...rest] = list.filter((x) => x.anim === `plankaccess${n}`);
      expect(rest).toEqual([]);
      expect(d).toMatchObject({ health: 0, armor: 0, shield: 0, root: `worldmodel/plankaccess${n}`, targetPath: `${PLANK(n)}/good_parts/di_good` });
      expect(d!.program.sequences.flatMap((q) => q.ops)).toEqual([{ op: 'executeAction', anim: `set_plank${n}` }]);
      expect(map.ground.owners.filter((o) => o.path === d!.targetPath).reduce((s, o) => s + o.count, 0)).toBe(4);
      const act = map.meta!.actions.find((x) => x.node === `plank_action${n}`)!;
      expect([act.typeCode, act.valve, act.anims, act.points, act.range]).toEqual([8, `set_plank${n}`, [`destroy_plank${n}`], 0, 32]);
    }
    const world = (room: boolean) => {
      const ground = forkGround(map.ground);
      const grid = groundGrid(ground);
      const sounds: [string, string | null][] = [];
      const w = new WorldState(map.meta!, ground, grid, { sound: (name, path) => { sounds.push([name, path ?? null]); } });
      if (room) w.skipEffects = ROOM_SKIP_EFFECTS_READING;
      w.applyInitial();
      return { w, grid, sounds, hits: (k: number) => segmentHits(grid, PLANK_WITNESS[k]![0], PLANK_WITNESS[k]![1]).filter((h) => h.owner.path.startsWith(PLANK(k + 1))).length };
    };
    const r = world(true);
    const ids = [1, 2, 3].map((n) => list.find((x) => x.anim === `plankaccess${n}`)!.id);
    for (let k = 0; k < 3; k++) {
      const di = `${PLANK(k + 1)}/good_parts/di_good`;
      expect(r.hits(k), `plank ${k + 1} intact`).toBe(2);
      expect(r.w.health.c4TargetAt(di, 18), 'no C4 target at HP 0').toBeNull();
      expect(r.w.health.accepts(ids[k]!, 18)).toBe(false);
      expect(r.w.health.hitAt(di, { kind: 'impact', rating: 0, modifier: 0, point: [0, 0, 0] })).toEqual({ applied: true, died: true });
      expect(r.hits(k), `plank ${k + 1} broken`).toBe(0);
      expect([r.w.isActive(`${PLANK(k + 1)}/good_parts`), r.w.isActive(di), r.w.isActive(`${PLANK(k + 1)}/whats_left`), r.w.isActive(`${PLANK(k + 1)}/bad_parts`)])
        .toEqual([false, false, true, false]);                            // the room's run: skip_effects 1, no debris
      expect(r.w.health.hitAt(di, { kind: 'impact', rating: 20, modifier: 0, point: [0, 0, 0] })).toEqual({ applied: false, died: false });   // spent
    }
    expect(r.sounds).toEqual([]);
    // No points: plank_actionN's record holds 0 (actionPoints), so the room scores nothing (`actionDied`).
    const s = roomOn(map);
    s.join(1); s.join(2);
    for (let t = 0; t < 10; t++) s.step();
    const before = s.player(1).score;
    const died = [1, 2, 3].map((n) => s.room.world.health.list.find((x) => x.anim === `plankaccess${n}`)!)
      .filter((d) => s.room.world.health.hitAt(d.targetPath, { kind: 'impact', rating: 2.3, modifier: 0.3, point: [0, 0, 0] }).died).map((d) => d.id);
    expect(died).toHaveLength(3);
    (s.room as unknown as { actionDied(died: readonly number[], actor: Live): void }).actionDied(died, s.player(1));
    expect(s.player(1).score).toBe(before);
    // A page's own run (skip_effects 0): .WOOD_DEBRIS once at each plank's root, bad_parts on.
    const page = world(false);
    for (let k = 0; k < 3; k++) page.w.health.hitAt(`${PLANK(k + 1)}/good_parts/di_good`, { kind: 'impact', rating: 0, modifier: 0, point: [0, 0, 0] });
    expect(page.sounds).toEqual([1, 2, 3].map((n) => ['.WOOD_DEBRIS', `worldmodel/plankaccess${n}`]));
    for (let k = 0; k < 3; k++) expect(page.w.isActive(`${PLANK(k + 1)}/bad_parts`)).toBe(true);
    // The round's reset: every plank whole, HP 0 again, its two witness polygons back.
    r.w.reset();
    for (let k = 0; k < 3; k++) {
      expect(r.hits(k)).toBe(2);
      expect([r.w.isActive(`${PLANK(k + 1)}/good_parts/di_good`), r.w.isActive(`${PLANK(k + 1)}/whats_left`)]).toEqual([true, false]);
      expect(r.w.health.hp(ids[k]!)).toBe(0);
    }
    // r0004's MP71 edit (research 383 §4): `b1`'s two barrels stay off through the opening state and the reset.
    const b1 = map.ground.owners.filter((o) => o.path.startsWith('worldmodel/b1/'));
    expect(b1.length).toBe(4);
    expect(b1.every((o) => o.switchedOff === true)).toBe(true);
  }, 180_000);

  it("a joiner's welcome and first snapshot carry an open door, a broken pane, a blown barrier and the three hostages at once; the barrier's +2 is scored once", async () => {
    const map = await load();
    const s = roomOn(map);
    const a = s.join(1); s.join(2);
    for (let t = 0; t < 10; t++) s.step();
    expect(a.of('roundStart')).toHaveLength(1);
    const fx = doorFixture(map, 0);
    expect(s.use(1, 0, fx.from)).toBe(true);                             // door_ft_2 open
    const w = s.room.world;
    expect(w.health.hitAt(WGLASS('h8wc1'), { kind: 'impact', rating: 2.3, modifier: 0.3, point: [0, 0, 0] })).toEqual({ applied: true, died: true });
    // C4 (18, 50 u) at access_action2's node, a unit up (accessBarriers' AD-5 spot), seat 1's charge.
    const act = map.meta!.actions.find((x) => x.node === 'access_action2')!;
    const at: V3 = [act.at[0]!, act.at[1]! + 1, act.at[2]!];
    const pen = (p: WorldPoly): number => surfaceMaterial(p.material, map.defaultMaterial ?? '').penetration;
    const grid = w.grid;
    const died = w.health.blastAt(at, 18, 50, (to, target) => blastLine(grid, at, to, target, 50, pen));
    expect(died.map((id) => w.health.list[id]!.anim)).toEqual(['access2']);
    const score0 = s.player(1).score;
    const actionDied = (s.room as unknown as { actionDied(died: readonly number[], actor: Live): void }).actionDied.bind(s.room);
    actionDied(died, s.player(1));
    actionDied(died, s.player(1));                                       // once a round (FUN_00545530 beside markUsed)
    expect(s.player(1).score - score0).toBe(1);                         // LATER 1038: the record's 2 awarded 1 (was 2)
    for (let t = 0; t < 3; t++) s.step();

    const late = s.join(3);
    for (let t = 0; t < 3; t++) s.step();
    const welcome = late.of('welcome')[0]!;
    // The hostages (research 175 §5.4's starts; HOSTAGE_ID_BASE 240): alive, unled, where they stood.
    const want: [string, V3][] = [['Hostage', [2114.579, 179.776, 761.809]], ['Hostage2', [2124.579, 179.776, 791.809]], ['Hostage3', [2094.579, 179.776, 781.809]]];
    expect(welcome.hostages!.map((h) => [h.id, h.name, h.character, h.alive, h.leader])).toEqual(
      want.map(([name], i) => [HOSTAGE_ID_BASE + i, name, `mp_algerian_h${i + 1}`, true, null]),
    );
    welcome.hostages!.forEach((h, i) => h.at.forEach((v, k) => expect(v).toBeCloseTo(want[i]![1][k]!, 2)));
    // The world in the welcome's env, taken silently (a joiner: skip_effects): the pane off, access2 blown.
    const ground = forkGround(map.ground);
    const sounds: string[] = [];
    const joiner = new WorldState(map.meta!, ground, groundGrid(ground), { sound: (n) => { sounds.push(n); } });
    joiner.applyInitial();
    joiner.applyWire(welcome.env!, true);
    expect(joiner.isActive(WGLASS('h8wc1'))).toBe(false);
    expect(['h7wc4', 'h7wc3', 'h7wc2'].map((h) => joiner.isActive(WGLASS(h)))).toEqual([true, true, true]);
    expect([joiner.isActive(`${ACCESS2}/good_parts`), joiner.isActive(`${ACCESS2}/good_parts/di_good`), joiner.isActive(`${ACCESS2}/whats_left`), joiner.isActive(`${ACCESS2}/bad_parts`)])
      .toEqual([false, false, true, false]);
    expect(sounds).toEqual([]);
    // The first snapshot: door_ft_2 open at rest, the other five shut; the three hostage bodies.
    const snap = late.last();
    expect(snap.doors!.slice(0, 6).map((d) => d.valve)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(snap.bodies.filter((b) => b.id >= HOSTAGE_ID_BASE).map((b) => b.id)).toEqual([240, 241, 242]);
  }, 180_000);
});
