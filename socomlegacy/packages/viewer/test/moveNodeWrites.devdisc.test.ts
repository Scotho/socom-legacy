// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InstancedMesh, Object3D, PerspectiveCamera, type Object3D as Node } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { buildWorld, type WorldView } from '../src/world';

/**
 * Product track (a browser performance adaptation): `WorldView.moveNode` finds its draws through an index and writes what
 * the scan over every movable draw wrote. The digests in `golden/moveNodeWrites.json` were recorded with the scan, at
 * 096b7c5e49 before `world.ts` changed (`MOVE_NODE_RECORD=1` writes them again): for every placed prop path and every
 * node above it on four maps, a turned and shifted move, two marks hung along the way, one of them let go. A digest
 * covers the count returned and, for every object of the world, the exact bytes of its transform, each instance's
 * matrix, and the order the alpha pass then draws in. Off the dev disc; skipped, and said so, without it.
 */
const MAPS = ['MP6', 'MP7', 'MP9', 'MP12'] as const;
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN/MP12.ZDB')) ? process.env['SOCOM_DISC'] : null;
const GOLDEN = resolve(import.meta.dirname, 'golden/moveNodeWrites.json');
interface Row { paths: number; moved: number; counts: string; state: string; order: string }

/** A move no draw rests at: a turn about y by 3-4-5 (exact in binary division terms, no trigonometry) and a shift by `k`. */
const move = (k: number): number[] => [0.6, 0, -0.8, 0, 0, 1, 0, 0, 0.8, 0, 0.6, 0, 1 + (k % 7), 2 + (k % 5), 3 + (k % 11), 1];

function digest(view: WorldView, marks: readonly Object3D[]): string {
  const h = createHash('sha256');
  const take = (o: Node): void => {
    h.update(o.name);
    h.update(new Uint8Array(Float64Array.from([...o.position.toArray(), ...o.quaternion.toArray() as number[], ...o.scale.toArray(), ...o.matrix.elements]).buffer));
    if (o instanceof InstancedMesh) { const a = o.instanceMatrix.array as Float32Array; h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); }
  };
  view.group.traverse(take);
  for (const m of marks) take(m);
  return h.digest('hex');
}

async function run(stem: string): Promise<Row> {
  const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
  const view = buildWorld(map);
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const paths = new Set<string>();
  for (const p of map.props.flatMap((q) => q.paths ?? [])) {
    if (!p) continue;
    paths.add(p);
    for (let i = 0; i < p.length; i++) if (p[i] === '/' || p[i] === '=') paths.add(p.slice(0, i));
  }
  const list = [...paths].sort();
  const placed = list.filter((p) => map.props.some((q) => q.paths?.includes(p)));
  const marks = [new Object3D(), new Object3D()], counts: number[] = [], states = createHash('sha256');
  let letGo: (() => void) | null = null;
  for (const [k, p] of list.entries()) {
    if (k === (list.length >> 2)) for (const [i, at] of [placed[0]!, placed[placed.length >> 1]!].entries()) letGo = view.attachToNode(at, marks[i]!);
    if (k === (list.length * 3) >> 2) letGo?.();
    counts.push(view.moveNode(p, move(k)));
    if (k % 64 === 0) states.update(digest(view, marks));
  }
  states.update(digest(view, marks));
  counts.push(view.moveNode('worldmodel/no_such_node', move(1)), view.moveNode('', move(2)));
  const camera = new PerspectiveCamera(50, 4 / 3, 1, 20000);
  camera.position.set(100, 200, 100); camera.updateMatrixWorld();
  view.frame(camera, 0);
  const order: number[] = []; view.group.traverse((o) => { order.push(o.renderOrder); });
  const hex = (v: readonly number[]): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');
  return { paths: list.length, moved: counts.reduce((a, c) => a + c, 0), counts: hex(counts), state: states.digest('hex'), order: hex(order) };
}

describe.skipIf(!DISC)(`moveNode writes what the scan wrote${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  for (const stem of MAPS) {
    it(`${stem}: every placed prop path and every node above it`, async () => {
      const row = await run(stem);
      expect(row.moved).toBeGreaterThan(row.paths / 2);
      const golden = (existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {}) as Record<string, Row>;
      if (process.env['MOVE_NODE_RECORD'] === '1') { writeFileSync(GOLDEN, `${JSON.stringify({ ...golden, [stem]: row }, null, 1)}\n`); return; }
      expect(row).toEqual(golden[stem]);
    }, 300_000);
  }
});
