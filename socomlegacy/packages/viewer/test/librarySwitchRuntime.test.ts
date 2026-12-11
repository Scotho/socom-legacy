import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember, type ZdbEntry } from '@s2u/archive';
import { applyR0004MapPatch, hullModels, parseSceneGraph, type SceneNode } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadMap } from '../src/loadMap';
import { readMapMeta, under, type MapMeta } from '../src/mapMeta';
import { groundGrid } from '../src/mover';
import { SceneHealth } from '../src/sceneHealth';
import { simMapFromBytes } from '../src/simMap';
import { WorldState } from '../src/worldState';

/**
 * LATER 1805 (LIBRARY-SWITCH-RUNTIME; research 436 s4; reading, pending review): the original resolves an instance's model
 * through its registered libraries and copies it whole into the world (`FUN_00320f10` D:L221752-221773 via `FUN_0031fd10`
 * D:L221084-221088; `FUN_00317d90` D:L216395-216438; `LIBRARY_REGISTRY_READING`), so a program that names a node inside a
 * library model switches it at run time: a zAnim reference's bit 31 sets that node's own active flag and bit 28 saves it
 * (`FUN_0026b5e0` D:L115740-115750; r0004 `FUN_0026c1b0` D4:L122258), and the round's reset restores what was saved
 * (`FUN_002ac0e0` D:L151976-151991 -> `FUN_0026b430` D:L115690-115721; `WORLD_RESET_SAVED_READING`). The port gives the
 * library parts instance ids of their own, APPENDED past the own graph's (`MapMeta.libraryFrom`; PF.R15 as the owner
 * ruled, 2026-11-29T23:45:06Z: "Append + bump to 20"), so every own id holds and the world's state, its reset, its wire
 * and the room's hull reach them.
 */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/M71.ZDB')) ? process.env.SOCOM_DISC : null;

interface Read { bytes: Uint8Array; toc: ZdbEntry[]; models: SceneNode[]; joined: SceneNode[] }
function read(bytes: Uint8Array, stem: string): Read {
  const toc = parseZdb(bytes);
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
  applyR0004MapPatch(models, stem);
  return { bytes, toc, models, joined: hullModels(bytes, toc, stem, models) };
}
/** The meta over the own graph only (today's), and over the own graph with the joined graph's library parts appended. */
function both(r: Read, stem: string): { own: MapMeta; appended: MapMeta } {
  const own = readMapMeta(r.bytes, r.toc, stem, r.models);
  // The joined graph as `readMapMeta`'s trailing argument (LATER 1805); a call that does not take it is the red.
  const appended = (readMapMeta as (...a: unknown[]) => MapMeta)(r.bytes, r.toc, stem, r.models, undefined, r.joined);
  return { own, appended };
}
const libraryFromOf = (m: MapMeta): number => (m as MapMeta & { libraryFrom?: number }).libraryFrom ?? -1;
const shape = (m: MapMeta, n: number) => m.instances.slice(0, n).map((i) => [i.id, i.path, i.node, i.modelName, i.root].join('|'));

describe.each(['MP72', 'MP11'])('LATER 1805 on the committed fixture %s', (stem) => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  it.skipIf(!bytes)(`own ids unchanged, library parts appended past libraryFrom${bytes ? '' : ` (${FIXTURES_ABSENT}: skipped)`}`, () => {
    const { own, appended } = both(read(bytes!, stem), stem);
    const n = own.instances.length;
    expect(libraryFromOf(appended), 'libraryFrom: the own range\'s end').toBe(n);
    expect(libraryFromOf(own), 'libraryFrom with no join: every instance').toBe(n);
    expect(shape(appended, n)).toEqual(shape(own, n));
    expect(appended.instances.length, `${stem}: the library parts appended`).toBeGreaterThan(n);
    for (const i of appended.instances.slice(n)) {
      expect(i.id).toBeGreaterThanOrEqual(n);
      expect(own.instanceByPath.has(i.path), `${i.path}: an own path appended again`).toBe(false);
    }
    // MP72's sky (`ZM72 : mp72_sky`) and MP11's pavehawk (`PAVE`) are the library parts the join adds.
    const lib = stem === 'MP72' ? 'mp72_sky' : 'pavehawk';
    expect(appended.instances.slice(n).some((i) => i.modelName === lib), `${stem}: ${lib}'s nodes`).toBe(true);
    for (const [path, id] of own.instanceByPath) expect(appended.instanceByPath.get(path), path).toBe(id);
  });

  it.skipIf(!bytes)(`the own entries of initial and autostart are as before${bytes ? '' : ` (${FIXTURES_ABSENT}: skipped)`}`, () => {
    const { own, appended } = both(read(bytes!, stem), stem);
    const from = libraryFromOf(appended);
    expect(from).toBe(own.instances.length);
    const ownId = (path: string): boolean => (appended.instanceByPath.get(path) ?? Infinity) < from;
    expect(appended.initial.filter((e) => ownId(e.path))).toEqual(own.initial);
    expect((appended.autostart ?? []).filter((e) => ownId(e.path))).toEqual(own.autostart ?? []);
    // The destructibles on own instances keep their ids and keys (PF.R15: `destructiblesOf` order).
    const ownD = (appended.scene?.destructibles ?? []).filter((d) => d.instance < from);
    expect(ownD.map((d) => [d.id, d.key, d.root, d.targetPath])).toEqual((own.scene?.destructibles ?? []).map((d) => [d.id, d.key, d.root, d.targetPath]));
  });
});

const simOf = (stem: string) => simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`))), `RUN/${stem}.ZDB`);
const roomWorld = (stem: string): { sim: ReturnType<typeof simOf>; world: WorldState } => {
  const sim = simOf(stem);
  const world = new WorldState(sim.meta!, sim.ground, sim.grid);
  world.applyInitial();
  return { sim, world };
};
const lamp = (k: number, part: string): string => `worldmodel/break_lite0${k}/light_round=light_round/${part}`;
const NODE_ACTIVE = 1;
/** The five destructibles whose target moves into its library model (map, key, before, after). */
const TARGET_MOVES: [string, string, string, string][] = [
  ['M62', 'destroy_badhelo#0@worldmodel/badhelo', 'worldmodel/badhelo', 'worldmodel/badhelo/ah6=ah6/turret/gun/di_target'],
  ['M71', 'tank_exp1#0@worldmodel/tank1', 'worldmodel/tank1', 'worldmodel/tank1/t72_tankyellow=t72_tankyellow/healthy'],
  ['M72', 'tank_exp1#0@worldmodel/tank1', 'worldmodel/tank1', 'worldmodel/tank1/t72_tankyellow=t72_tankyellow/healthy'],
  ['M82', 'destroy_ka50#0@worldmodel/chopper1', 'worldmodel/chopper1', 'worldmodel/chopper1/ka50ig=ka50ig/rot/di_target'],
  ['M83', 'broken_bell430#0@worldmodel/broken_bell430', 'worldmodel/broken_bell430', 'worldmodel/broken_bell430/bell430_destroyed=bell430_destroyed/good_parts/hitme_node'],
];

describe.skipIf(!DISC)(`LATER 1805 on the disc${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it("M71: break_lite01's program switches the library bulb", () => {
    const { sim, world } = roomWorld('M71');
    const meta = sim.meta!;
    const from = libraryFromOf(meta);
    for (const part of ['bulb', 'bulboff']) {
      expect(meta.instanceByPath.has(lamp(1, part)), `${lamp(1, part)}: an instance`).toBe(true);
      expect(meta.instanceByPath.get(lamp(1, part))!, `${part}: past the own range`).toBeGreaterThanOrEqual(from);
    }
    expect(from).toBeGreaterThan(0);
    expect(world.isActive(lamp(1, 'bulb')), 'bulb on at the start').toBe(true);
    expect(world.isActive(lamp(1, 'bulboff')), 'bulboff off at the start').toBe(false);
    // The room's shot lamp: its destructible's lethal hit runs its death (`SceneHealth.hitAt`).
    const d = meta.scene!.destructibles.find((x) => x.root === 'worldmodel/break_lite01')!;
    expect(d, 'break_lite01 a destructible').toBeDefined();
    expect(world.health.hitAt(d.targetPath, { kind: 'impact', rating: 1e9, modifier: 0, point: [0, 0, 0] }).died).toBe(true);
    for (let k = 0; k < 30; k++) world.step(1 / 30);
    const states = world.states();
    const of = (path: string) => states.find((s) => s.path === path);
    expect(of(lamp(1, 'bulb')), `${JSON.stringify(states)}`).toMatchObject({ active: false, initial: true });
    expect(of(lamp(1, 'bulboff'))).toMatchObject({ active: true, initial: false });
    expect(states.filter((s) => s.id >= from).length).toBeGreaterThanOrEqual(2);
    // The wire's ids name the same paths back (`apply`).
    for (const s of states) expect(meta.instances[s.id]!.path).toBe(s.path);
  }, 120_000);

  it.each(['M83', 'M71', 'M72'])('%s: own destructible ids unchanged', (stem) => {
    const sim = simOf(stem);
    const meta = sim.meta!;
    const from = libraryFromOf(meta);
    expect(from, 'libraryFrom').toBeGreaterThan(0);
    const r = read(new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`))), stem);
    const own = readMapMeta(r.bytes, r.toc, stem, r.models);
    expect(from).toBe(own.instances.length);
    // The id, key and root hold; a target may move into the library model (TARGET_MOVES below).
    const ownD = meta.scene!.destructibles.filter((d) => d.instance < from);
    expect(ownD.map((d) => [d.id, d.key, d.root, d.instance])).toEqual(own.scene!.destructibles.map((d) => [d.id, d.key, d.root, d.instance]));
    const moved = TARGET_MOVES.filter(([m]) => m === stem).map(([, key]) => key);
    for (const d of ownD) {
      const o = own.scene!.destructibles[d.id]!;
      if (!moved.includes(d.key)) expect(d.targetPath, `${d.key}: target`).toBe(o.targetPath);
    }
    const added = meta.scene!.destructibles.filter((d) => d.instance >= from);
    for (const d of added) expect(d.id).toBeGreaterThanOrEqual(ownD.length);
  }, 120_000);

  // Decided for LATER 1805 (the controller's (a), 2026-11-30; reading, pending review): five campaign destructibles' damage
  // node resolves inside their library model, as the original's does over the world the model is copied into
  // (`FUN_00320f10`, `FUN_00317d90`); before, the own graph held no such node and the target fell back to the placed root.
  // Which polygons count as the prop's, and when (`SceneHealth.at`: the target active), changes on these five.
  it.each(TARGET_MOVES)('%s: %s targets %s -> %s', (stem, key, before, after) => {
    const meta = simOf(stem).meta!;
    const r = read(new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`))), stem);
    const own = readMapMeta(r.bytes, r.toc, stem, r.models);
    expect(own.scene!.destructibles.find((d) => d.key === key)?.targetPath, 'before (own graph)').toBe(before);
    expect(meta.scene!.destructibles.find((d) => d.key === key)?.targetPath, 'after (library parts appended)').toBe(after);
  }, 120_000);

  // The review's F3 (2026-11-30; reading, pending review): what the move changes -- the hull polygons the prop counts as its
  // own (`SceneHealth`'s constructor, `polys`: every owner at or under the target, sceneHealth.ts ~:564), over the room's
  // joined hull. Before: the same hull with the target at the placed root. On M83 a round on the wreck's other 139
  // polygons no longer reaches broken_bell430; only hitme_node's 23 do (research 436 s4).
  const POLYS_MOVED: Record<string, [number, number]> = { M62: [22, 22], M71: [83, 56], M72: [91, 56], M82: [22, 22], M83: [162, 23] };
  it.each(TARGET_MOVES)("%s: %s's hull polygons, root -> target", (stem, key, before, after) => {
    const { sim, world } = roomWorld(stem);
    const d = sim.meta!.scene!.destructibles.find((x) => x.key === key)!;
    expect(d.targetPath).toBe(after);
    const polysOf = (h: SceneHealth, id: number): number => (h as unknown as { polys: Float32Array[][] }).polys[id]!.length;
    const atRoot = new SceneHealth([{ ...d, targetPath: before }], world);
    expect([polysOf(atRoot, 0), polysOf(world.health, d.id)]).toEqual(POLYS_MOVED[stem]);
  }, 120_000);

  // The review's F1 (2026-11-30): over EVERY map on the disc, one pass each -- the appended read's own part is the own read,
  // and its opening, autostart and destructibles are a read over the whole joined graph. Its census pins `EnvWire`'s ids
  // (net/protocol.ts: the largest id and the most library parts).
  it('every map: the appended read = the own read + the joined read', () => {
    const run = resolve(DISC!, 'RUN');
    const stems = readdirSync(run).filter((f) => /^MP?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    expect(stems.length, 'the multiplayer and campaign maps').toBe(34);
    const moved = new Set(TARGET_MOVES.map(([m, key]) => `${m} ${key}`));
    const census: { stem: string; own: number; library: number }[] = [];
    const flags = (m: MapMeta) => m.initial.map((e) => JSON.stringify([e.path, e.deactivate, e.saveActive])).sort();
    const autos = (m: MapMeta) => (m.autostart ?? []).map((e) => JSON.stringify([e.path, e.on]));
    const dests = (m: MapMeta) => (m.scene?.destructibles ?? []).map((d) => JSON.stringify([d.key, d.root, d.targetPath, d.nodes])).sort();
    for (const stem of stems) {
      const r = read(new Uint8Array(readFileSync(resolve(run, `${stem}.ZDB`))), stem);
      const { own, appended } = both(r, stem);
      const whole = readMapMeta(r.bytes, r.toc, stem, r.joined);
      const n = own.instances.length;
      expect(libraryFromOf(appended), `${stem}: libraryFrom`).toBe(n);
      expect(appended.instances.slice(0, n), `${stem}: own instances`).toEqual(own.instances);
      expect(appended.instances.length, `${stem}: instances, appended vs joined`).toBe(whole.instances.length);
      const ownId = (path: string): boolean => (appended.instanceByPath.get(path) ?? Infinity) < n;
      expect(appended.initial.filter((e) => ownId(e.path)), `${stem}: own initial`).toEqual(own.initial);
      expect((appended.autostart ?? []).filter((e) => ownId(e.path)), `${stem}: own autostart`).toEqual(own.autostart ?? []);
      const ownD = (appended.scene?.destructibles ?? []).filter((d) => d.instance < n);
      expect(ownD.map((d) => [d.id, d.key, d.root]), `${stem}: own destructibles`).toEqual((own.scene?.destructibles ?? []).map((d) => [d.id, d.key, d.root]));
      for (const d of ownD) {
        const o = own.scene!.destructibles[d.id]!;
        if (!moved.has(`${stem} ${d.key}`)) expect(d.targetPath, `${stem} ${d.key}: target`).toBe(o.targetPath);
        // A reference the own read resolved holds; one it left unresolved may now reach a library part (M63's and M82's
        // cameras' `gun` and `lighton`, the tanks' parts: research 436 s4).
        expect(d.nodes.length, `${stem} ${d.key}: references`).toBe(o.nodes.length);
        o.nodes.forEach((p, k) => { if (p !== null) expect(d.nodes[k], `${stem} ${d.key}: reference ${k}`).toBe(p); });
      }
      expect(ownD.length, `${stem}: no destructible on a library instance`).toBe(appended.scene?.destructibles.length ?? 0);
      expect(flags(appended), `${stem}: initial vs joined`).toEqual(flags(whole));
      expect(autos(appended), `${stem}: autostart vs joined`).toEqual(autos(whole));
      expect(dests(appended), `${stem}: destructibles vs joined`).toEqual(dests(whole));
      census.push({ stem, own: n, library: appended.instances.length - n });
    }
    const byId = [...census].sort((a, b) => b.own + b.library - (a.own + a.library));
    expect(byId.slice(0, 4).map((c) => [c.stem, c.own + c.library - 1])).toEqual([['MP83', 1696], ['M63', 1639], ['M83', 1612], ['M82', 1542]]);
    expect(byId[0]).toMatchObject({ own: 1672, library: 25 });
    const byLibrary = [...census].sort((a, b) => b.library - a.library);
    expect(byLibrary[0]).toMatchObject({ stem: 'M71', own: 810, library: 237 });
  }, 600_000);

  it('M71: the reset restores a library flag', () => {
    const { sim, world } = roomWorld('M71');
    const meta = sim.meta!;
    const from = libraryFromOf(meta);
    expect(from, 'libraryFrom').toBeGreaterThan(0);
    const saved = meta.initial.filter((e) => e.saveActive && (meta.instanceByPath.get(e.path) ?? -1) >= from);
    expect(saved.length, 'a saved library path').toBeGreaterThan(0);
    for (const e of saved) {
      const start = !e.deactivate;
      world.setActive(e.path, !start);
      world.reset();
      expect(world.states().some((s) => s.path === e.path), `${e.path}: back after the reset`).toBe(false);
    }
  }, 120_000);

  // The owners under the opening-off library paths (M71 1 owner, M72 2, M83 3; LATER 1003): the room's hull and the page's.
  it.each([['M71', 1], ['M72', 2], ['M83', 3]] as const)("%s: the room's hull switches library owners (%i)", async (stem, count) => {
    const { sim } = roomWorld(stem);
    const page = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
    const off = page.libraryOff ?? [];
    expect(off.length, 'opening-off library paths').toBeGreaterThan(0);
    const offOwners = (owners: typeof sim.ground.owners) => owners.filter((o) => o.count > 0 && off.some((p) => under(o.path, p)));
    const roomOwners = offOwners(sim.ground.owners);
    expect(roomOwners.length, `${stem}: owners under an opening-off library path`).toBe(count);
    for (const o of roomOwners) expect((o.flags ?? NODE_ACTIVE) & NODE_ACTIVE, `room ${o.path}`).toBe(0);
    const pageWorld = new WorldState(page.meta!, page.ground!, groundGrid(page.ground!));
    pageWorld.applyInitial();
    const pageOwners = offOwners(page.ground!.owners);
    expect(pageOwners.map((o) => [o.path, o.first, o.count, (o.flags ?? NODE_ACTIVE) & NODE_ACTIVE]))
      .toEqual(roomOwners.map((o) => [o.path, o.first, o.count, 0]));
  }, 300_000);
});
