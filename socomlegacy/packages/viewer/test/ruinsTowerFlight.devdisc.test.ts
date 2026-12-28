import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { mul16, siPoseDelta } from '../src/siScriptPose';
import { segmentHit } from '@s2u/scene';

/**
 * r0004 parity A18 (research 376 s4, 386 s3.5; reading, pending review): The Ruins' comms tower. Its death calls
 * `tower_part_fly` on part1..3; r0004's `CZAnim::Load` renames that animation's `m17` to `mp12` (`FUN_0026e120`
 * D4:L123538-123559), so its command 53 hangs each piece on the world and the pieces are thrown, land and stay
 * (`FUN_00263200`, `FUN_00261ee0`; no off, no fade in the program). Off the dev disc; skipped, and said so, without it.
 */
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN/MP12.ZDB')) ? process.env['SOCOM_DISC'] : null;
const noop = (): void => {};
const load = () => loadMap(new FsAssetSource(DISC!), 'RUN/MP12.ZDB');
type Loaded = Awaited<ReturnType<typeof load>>;

/** The page's world over MP12 with every opacity the drawing is given kept (`fades`), every draw 0.5. */
function page(map: Loaded) {
  const fades: [string, number][] = [];
  const hooks = { setNodeActive: noop, moveNode: noop, sound: noop, effect: noop, log: noop, setNodeOpacity: (p: string, o: number) => { fades.push([p, o]); } };
  const world = buildPageWorld(map, hooks as unknown as PageWorldHooks)!.world;
  Object.assign(world, { flightRandom: () => 0.5 });
  return { world, fades };
}
const towerOf = (map: Loaded) => map.meta!.scene!.destructibles.find((d) => d.anim === 'tower_hitme')!;
/** The pieces: the callers its three calls hand on, placed under its own root. */
const partsOf = (map: Loaded): string[] => {
  const d = towerOf(map);
  return d.program.sequences.flatMap((s) => s.ops).flatMap((o) => (o.op === 'call' && o.anim.toLowerCase() === 'tower_part_fly' && o.caller !== undefined ? [d.nodes[o.caller]!] : []));
};

describe.skipIf(!DISC)(`The Ruins' comms tower blown apart (r0004 parity A18)${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it("tower_part_fly names mp12 where the disc names m17, and command 53 adds to it", async () => {
    const map = await load();
    const programs = map.meta!.scene!.programs.map((p) => p.program);
    const fly = programs.find((p) => p.name.toLowerCase() === 'tower_part_fly')!;
    expect(fly.nodes.filter((n) => n === 'mp12'), 'one reference reads the renamed slot').toHaveLength(1);
    expect(fly.nodes).not.toContain('m17');
    const add = fly.sequences.flatMap((s) => s.ops).find((o) => (o.op as string) === 'addChild') as unknown as { parent: number } | undefined;
    expect(add === undefined ? null : fly.nodes[add.parent], 'command 53 adds to the world').toBe('mp12');
    expect(map.meta!.diagnostics.filter((d) => d.includes('tower_part_fly') && /m17|mp12/.test(d)), 'no "not placed" line for the map itself').toEqual([]);
  }, 240_000);

  it("the death's three calls hand part1..3 on as caller and as place", async () => {
    const map = await load(), d = towerOf(map);
    const calls = d.program.sequences.flatMap((s) => s.ops).flatMap((o) => (o.op === 'call' && o.anim.toLowerCase() === 'tower_part_fly' ? [[o.caller, o.place]] : []));
    expect(calls).toHaveLength(3);
    for (const [caller, place] of calls) expect(place).toBe(caller);
    expect(partsOf(map).map((p) => p.split('/').at(-1))).toEqual(['part1', 'part2', 'part3']);
  }, 240_000);

  it('thrown: a second after the death each piece is away from its rest, and none fades', async () => {
    const map = await load(), { world, fades } = page(map), parts = partsOf(map);
    expect(world.takeDeath(towerOf(map).id, false)).toBe(true);
    for (let i = 0; i < 30; i++) world.step(1 / 30);
    for (const p of parts) {
      expect(fades.filter(([q]) => q === p), `${p} faded`).toEqual([]);
      const t = world.nodePose(p)?.translation ?? null, rest = map.meta!.motion?.frames.get(p)?.own ?? null;
      expect(t, `${p} posed`).not.toBeNull();
      expect(Math.hypot(t![0] - rest![12]!, t![1] - rest![13]!, t![2] - rest![14]!), `${p} moved`).toBeGreaterThan(1);
    }
  }, 240_000);

  // r0004's query meets another piece where it is now (`FUN_002ef7a0` D4:L195280-195292); the page's hull keeps one where it
  // stood. No odds here: none of the three has a collider for another to meet.
  it('the three pieces have no polygon of the hull', async () => {
    const map = await load(), { world } = page(map), parts = partsOf(map);
    const owners = world.grid.objects.flatMap((o) => (o.kind === 'collision' && o.polys.length > 0 ? [o.owner.path] : []));
    expect(owners.length).toBeGreaterThan(0);
    for (const p of parts) expect(owners.filter((q) => q === p || q.startsWith(`${p}/`) || q.startsWith(`${p}=`)), p).toEqual([]);
  }, 240_000);

  /** The match server's own states laid on the page, as its snapshot lays them: the tower's whole body off, its ruin on. */
  const layRoomStates = (map: Loaded, world: ReturnType<typeof page>['world']): void => {
    const room = page(map).world;
    const d = towerOf(map);
    room.runProgram(d.program, { root: d.root, nodes: d.nodes, caller: d.targetPath, valve: null, silent: true });
    for (let i = 0; i < 60; i++) room.step(1 / 30);
    let laid = 0;
    for (const s of room.states()) if (world.isActive(s.path) !== s.active) { world.setActive(s.path, s.active); laid++; }
    expect(laid, 'the death switches something').toBeGreaterThan(0);
  };

  it.each([[0.2, 30], [0.5, 30], [0.8, 30], [0.5, 144], [0.5, 240]])('with the room\'s states laid, every draw %f, %i frames a second: each piece comes to rest on a surface, not in the air', async (draw, rate) => {
    const map = await load(), { world } = page(map), parts = partsOf(map);
    Object.assign(world, { flightRandom: () => draw });
    layRoomStates(map, world);
    world.takeDeath(towerOf(map).id, false);
    for (let i = 0; i < 11 * rate; i++) world.step(1 / rate);
    /** The piece's drawn move from its rest, and its place in the world now. */
    const moved = (p: string) => {
      const f = map.meta!.motion!.frames.get(p)!, pose = world.nodePose(p)!;
      const delta = siPoseDelta(f.own, f.world, pose.translation!, pose.rotation);
      return { delta, now: mul16(delta, f.world) };
    };
    for (const p of parts) {
      const { now } = moved(p), box = map.meta!.motion!.frames.get(p)!.box!;
      const from: [number, number, number] = [now[12]!, now[13]!, now[14]!];
      // It rests its tolerance over a surface: less than its own size above the first one under it.
      const ground = segmentHit(world.grid, from, [from[0], from[1] - 500, from[2]], (poly) => !parts.some((q) => poly.path.startsWith(q)));
      const size = Math.max(box[3]! - box[0]!, box[4]! - box[1]!, box[5]! - box[2]!);
      expect(ground, `${p} over ground`).not.toBeNull();
      expect(from[1] - ground!.point[1], `${p}: draw ${draw}, over the ground by`).toBeLessThan(size);
    }
  }, 240_000);

  it('each piece lies still long before its ten seconds are over', async () => {
    const map = await load(), { world } = page(map), parts = partsOf(map);
    layRoomStates(map, world);
    world.takeDeath(towerOf(map).id, false);
    const at = () => parts.map((p) => world.nodePose(p)?.translation ?? null);
    for (let i = 0; i < 180; i++) world.step(1 / 30);
    const six = at();
    for (let i = 0; i < 30; i++) { world.step(1 / 30); expect(at(), `${i + 1} ticks after the sixth second`).toEqual(six); }
  }, 240_000);

  it('eleven seconds on each piece is still drawn, and lies still', async () => {
    const map = await load(), { world } = page(map), parts = partsOf(map);
    layRoomStates(map, world);
    world.takeDeath(towerOf(map).id, false);
    for (let i = 0; i < 330; i++) world.step(1 / 30);
    const at = parts.map((p) => world.nodePose(p)?.translation ?? null);
    for (const [k, p] of parts.entries()) { expect(world.drawn(p), `${p} drawn`).toBe(true); expect(at[k], `${p} posed`).not.toBeNull(); }
    for (let i = 0; i < 30; i++) world.step(1 / 30);
    expect(parts.map((p) => world.nodePose(p)?.translation ?? null)).toEqual(at);
  }, 240_000);

  it("a room's run poses nothing: the match server's world never moves a piece (green before too: a pin)", async () => {
    const map = await load(), { world, fades } = page(map), parts = partsOf(map);
    world.takeDeath(towerOf(map).id, true);
    for (let i = 0; i < 60; i++) world.step(1 / 30);
    expect(parts.map((p) => world.nodePose(p))).toEqual(parts.map(() => null));
    expect(fades).toEqual([]);
  }, 240_000);
});
