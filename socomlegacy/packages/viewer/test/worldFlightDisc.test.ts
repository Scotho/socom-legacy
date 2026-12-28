import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { Mesh, type Object3D } from 'three';
import { loadMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { buildWorld } from '../src/world';
import { quatOfMatrix } from '../src/worldState';
import { normalize, quatMul } from '../src/cameraEffects';

/**
 * LATER 1952 batch 5 (reading, pending review): a flown node that is WORLD GEOMETRY, not a prop placement, is drawn moving
 * -- `./mapMeta` lists it (`motion.flown`); its chunks are apart and movable by their switch path already (a destructible's
 * parts are switched; `./loadMap`'s `movePath` need not read it: no mesh more on seven MP maps). MP12's
 * `ant_base1` death: `spinner_hit` flies `worldmodel/spinner_ant` (world geometry). Off the dev disc; skipped without it.
 */
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN/MP12.ZDB')) ? process.env['SOCOM_DISC'] : null;

function moversUnder(group: Object3D, root: string): Mesh[] {
  const out: Mesh[] = [];
  group.traverse((o) => { const p = o.userData.nodePath as string | undefined; if (o instanceof Mesh && p && under(p, root)) out.push(o); });
  return out;
}

describe.skipIf(!DISC)(`a flown world-geometry node drawn moving (LATER 1952 batch 5)${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it("MP12: the antenna's death flies spinner_ant, world geometry -- listed flown, its meshes movable and moved", async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/MP12.ZDB');
    const SPIN = 'worldmodel/spinner_ant';
    expect(map.meta!.motion!.flown).toContain(SPIN);
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const noop = (): void => {};
    const hooks = { setNodeActive: (p: string, on: boolean) => { view.setNodeActive(p, on); }, moveNode: (p: string, d: ArrayLike<number>) => { view.moveNode(p, d); }, sound: noop, effect: noop, log: noop };
    const page = buildPageWorld(map, hooks as unknown as PageWorldHooks)!;
    const movers = moversUnder(view.group, SPIN);
    expect(movers.length, 'spinner_ant meshes').toBeGreaterThan(0);
    const before = movers.map((m) => m.matrix.clone());
    const ant = map.meta!.scene!.destructibles.find((d) => d.anim === 'ant_base1')!;
    expect(page.world.takeDeath(ant.id, false)).toBe(true);
    for (let i = 0; i < 30; i++) page.world.step(1 / 30);
    expect(page.world.nodePose(SPIN)?.translation ?? null).not.toBeNull();
    expect(movers.filter((m, k) => !m.matrix.equals(before[k]!)).length, 'spinner_ant meshes moved').toBe(movers.length);
  }, 240_000);

  // ant_part_fly1 (0x2d3) rolls with no 0x100: from its first tick the roll writes the node's 3x3 from the euler (the file's
  // 0, D4:L116813-116820), so the set-up's 3x3 (ant_base1's) is read only by that tick's height; the first tick moves by
  // so short a first tick rolls ~5e-5 rad: the part is drawn with the WORLD rotation identity -- not its own under its turned parent (before 5c).
  it("MP12 (batch 5c): ant_part_fly1's parts, world children of mp12, are drawn with the roll's euler as their WORLD rotation", async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/MP12.ZDB');
    const meta = map.meta!, frames = meta.motion!.frames;
    const pathsOf = (name: string) => meta.instances.filter((i) => i.node.toLowerCase() === name).map((i) => i.path);
    const base = pathsOf('ant_base1').filter((p) => frames.has(p));
    expect(base.length, 'ant_base1 framed (the rotate reference)').toBe(1);
    // The parts: the callers handed to ant_part_fly1 by the death's calls.
    const callers = new Set<string>();
    for (const { program } of meta.scene!.programs) for (const q of program.sequences) for (const op of q.ops) {
      if (op.op === 'call' && op.anim.toLowerCase() === 'ant_part_fly1' && op.caller !== undefined && op.caller > 0) callers.add(program.nodes[op.caller]!.toLowerCase());
    }
    const parts = [...callers].flatMap(pathsOf).filter((p) => frames.has(p));
    expect(parts.length, 'ant_part_fly1 parts').toBeGreaterThan(0);
    const noop = (): void => {};
    const page = buildPageWorld(map, { setNodeActive: noop, moveNode: noop, sound: noop, effect: noop, log: noop } as unknown as PageWorldHooks)!;
    const ant = meta.scene!.destructibles.find((d) => d.anim === 'ant_base1')!;
    expect(page.world.takeDeath(ant.id, false)).toBe(true);
    page.world.step(1e-5);                                           // a first tick too short to roll (0x10's v0 is not 0)
    const want = [0, 0, 0, 1];
    let checked = 0;
    for (const p of parts) {
      const q = page.world.nodePose(p)?.rotation;
      if (!q) continue;
      const f = frames.get(p)!;
      const qp = normalize(quatMul(quatOfMatrix(f.world), [-quatOfMatrix(f.own)[0], -quatOfMatrix(f.own)[1], -quatOfMatrix(f.own)[2], quatOfMatrix(f.own)[3]]));
      const w = normalize(quatMul(qp, q));
      expect(Math.abs(w[0] * want[0]! + w[1] * want[1]! + w[2] * want[2]! + w[3] * want[3]!), p).toBeCloseTo(1, 5);
      checked++;
    }
    expect(checked, 'parts drawn with a set-up rotation').toBeGreaterThan(0);
  }, 240_000);

  it("MP6 (batch 5c): every part-fly added to mp6, under a turned parent too, is drawn with the roll's euler as its WORLD rotation", async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/MP6.ZDB');
    const meta = map.meta!, frames = meta.motion!.frames;
    const adders = new Set(meta.scene!.programs.filter(({ program }) => program.sequences.some((q) => q.ops.some((o) => o.op === 'addChild'
      && program.nodes[o.parent]?.toLowerCase() === 'mp6'))).map(({ program }) => program.name.toLowerCase()));
    const callers = new Set<string>();
    for (const { program } of meta.scene!.programs) for (const q of program.sequences) for (const op of q.ops) {
      if (op.op === 'call' && adders.has(op.anim.toLowerCase()) && op.caller !== undefined && op.caller > 0) callers.add(program.nodes[op.caller]!.toLowerCase());
    }
    const parts = meta.instances.filter((i) => callers.has(i.node.toLowerCase()) && frames.has(i.path)).map((i) => i.path);
    const noop = (): void => {};
    const page = buildPageWorld(map, { setNodeActive: noop, moveNode: noop, sound: noop, effect: noop, log: noop } as unknown as PageWorldHooks)!;
    for (const d of meta.scene!.destructibles) page.world.takeDeath(d.id, false);
    page.world.step(1e-5);
    let checked = 0, turned = 0;
    for (const p of parts) {
      const q = page.world.nodePose(p)?.rotation;
      if (!q) continue;
      const f = frames.get(p)!, o = quatOfMatrix(f.own);
      const qp = normalize(quatMul(quatOfMatrix(f.world), [-o[0], -o[1], -o[2], o[3]]));
      if (Math.abs(qp[3]) < 0.9999) turned++;
      const w = normalize(quatMul(qp, q));
      expect(Math.abs(w[3]), p).toBeCloseTo(1, 5);
      checked++;
    }
    expect(checked, 'MP6 part-flies drawn').toBeGreaterThan(0);
    expect(turned, 'under a turned parent').toBeGreaterThan(0);
  }, 240_000);
});
