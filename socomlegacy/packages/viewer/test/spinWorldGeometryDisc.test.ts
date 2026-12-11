import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { Mesh, type Object3D } from 'three';
import { loadMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { buildWorld } from '../src/world';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets } from '@s2u/scene';

/**
 * STEP 1b (R370; LATER 1954, `WORLD_GEOMETRY_SPIN_PLACEHOLDER`; reading, pending review): a spun node whose geometry is in
 * the map's world chunks gets those chunks kept apart and movable -- as a sky held at the camera's are (LATER 951,
 * `LoadedMesh.movePath`) -- so the spin (`OBJECT_MOTION_SPIN_READING`) turns them on screen. MP73's radar `rad_top`, MP2's
 * fans `fan1/fanblade1` / `fanblade2`. Prints each map's movable meshes under its spun world nodes: the draws the split adds.
 */
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN/MP73.ZDB')) ? process.env['SOCOM_DISC'] : null;

/** Per map: the spun nodes the census marks as having no drawn part of their own (box spin21d-7697441cd), with the movable
 * meshes the split gives each -- read by box sw1b4-16634a6a7 and pinned here (the census's 'world' class means 'no placed
 * part', not 'has world chunks': MP73's gazelle `tail_rotor` has none at all, so nothing of it is drawn to turn). */
const CASES: [string, [string, number][]][] = [
  ['MP73', [['worldmodel/rad_top', 7], ['worldmodel/twr/towerparts/t1', 7], ['worldmodel/twr/towerparts/t1/t2', 5],
    ['worldmodel/twr/towerparts/t1/t2/t3', 3], ['worldmodel/twr/towerparts/t1/t2/t3/t4', 1], ['worldmodel/chopper1/gazelle=gazelle/tail_rotor', 0]]],
  ['MP2', [['worldmodel/fan1/fanblade1', 2], ['worldmodel/fan1/fanblade2', 2]]],
  ['MP81', [['worldmodel/fan1/fanblade1', 1], ['worldmodel/fan2/fanblade2', 1]]],
  ['M81', [['worldmodel/fan1/fanblade1', 2], ['worldmodel/fan2/fanblade2', 2]]],
  ['M83', [['worldmodel/radar_spin', 1]]],
];

function moversUnder(group: Object3D, root: string): Mesh[] {
  const out: Mesh[] = [];
  group.traverse((o) => { const p = o.userData.nodePath as string | undefined; if (o instanceof Mesh && p && under(p, root)) out.push(o); });
  return out;
}

describe.skipIf(!DISC)(`step 1b: a spun world-geometry node drawn movable and turned${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it.each(CASES)('%s: each spun world node has movable meshes of its own', async (stem, nodes) => {
    const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const counts = Object.fromEntries(nodes.map(([n]) => [n, moversUnder(view.group, n).length]));
    let meshes = 0;
    view.group.traverse((o) => { if (o instanceof Mesh) meshes++; });
    console.log(`SPIN-WORLD-DRAWS ${stem} ${JSON.stringify({ movers: counts, meshesTotal: meshes })}`);
    for (const [n, want] of nodes) expect(counts[n], `${stem} ${n}: movable meshes`).toBe(want);
  }, 240_000);

  it('MP2: the fan programs as decoded (WORLD_GEOMETRY_SPIN_PLACEHOLDER: fanblade1 read no pose in a rendered run) -- a record', () => {
    const bytes = new Uint8Array(readFileSync(resolve(DISC!, 'RUN/MP2.ZDB')));
    const anims = parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.flatMap((x) => x.anims);
    const fans = anims.map((a) => decodeEffectProgram(a)).filter((p) => /^fanblade\d_start$/.test(p.name));
    for (const p of fans) console.log(`MP2-FAN-PROGRAM ${JSON.stringify({ name: p.name, flags: p.flags, root: p.root, nodes: p.nodes, sequences: p.sequences.map((q) => ({ name: q.name, activation: q.activation, ops: q.ops.map((o) => o.op === 'motion' ? { op: 'motion', node: o.motion.node, flags: o.motion.flags, w: o.motion.angular?.w, lifetime: o.motion.lifetime } : o) })) })}`);
    expect(fans.length).toBe(2);
  });

  it('MP73: after a second of the page world, the radar\'s meshes have turned (its autostart the_radar_spinner)', async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/MP73.ZDB');
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const noop = (): void => {};
    const hooks = { setNodeActive: (p: string, on: boolean) => { view.setNodeActive(p, on); }, moveNode: (p: string, d: ArrayLike<number>) => { view.moveNode(p, d); }, sound: noop, effect: noop, log: noop };
    const page = buildPageWorld(map, hooks as unknown as PageWorldHooks)!;
    const radar = moversUnder(view.group, 'worldmodel/rad_top');
    expect(radar.length).toBeGreaterThan(0);
    const before = radar.map((m) => m.matrix.clone());
    for (let i = 0; i < 30; i++) page.world.step(1 / 30);
    const turned = radar.filter((m, k) => !m.matrix.equals(before[k]!)).length;
    expect(turned, 'radar meshes turned').toBe(radar.length);
  }, 240_000);
});
