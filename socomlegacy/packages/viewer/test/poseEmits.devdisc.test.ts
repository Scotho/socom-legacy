// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { groundGrid } from '../src/mover';
import { WorldState } from '../src/worldState';

/**
 * Product track (a browser performance adaptation): the world state finds a posed node's ancestors and the posed nodes
 * beneath it through an index, and tells the drawing what the scan over every posed node told. The digests in
 * `golden/poseEmits.json` were recorded with the scan, before `worldState.ts` changed (`POSE_EMITS_RECORD=1` writes them
 * again): on four maps every placed prop path, every node above it and every node the round's reset restores is posed once
 * in a mixed order, the round reset, and every third posed again. A digest covers each `WorldHooks.translate` in its order:
 * the path and the exact bytes of the move. Off the dev disc; skipped, and said so, without it.
 */
const MAPS = ['MP6', 'MP7', 'MP9', 'MP12'] as const;
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN/MP12.ZDB')) ? process.env['SOCOM_DISC'] : null;
const GOLDEN = resolve(import.meta.dirname, 'golden/poseEmits.json');
interface Row { paths: number; posing: number; reset: number; again: number; emits: string }
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

async function run(stem: string): Promise<Row> {
  const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`), meta = map.meta!;
  const paths = new Set<string>(meta.initial.filter((e) => e.saveTransform).map((e) => e.path));
  for (const p of map.props.flatMap((q) => q.paths ?? [])) {
    if (!p) continue;
    paths.add(p);
    for (let i = 0; i < p.length; i++) if (p[i] === '/' || p[i] === '=') paths.add(p.slice(0, i));
  }
  const list = [...paths].sort((a, b) => (sha(a) < sha(b) ? -1 : 1));              // mixed: children before and after their parents
  const emits = createHash('sha256');
  let n = 0;
  const world = new WorldState(meta, map.ground!, groundGrid(map.ground!), {
    translate: (path, delta) => { n++; emits.update(path); emits.update(new Uint8Array(Float64Array.from(delta).buffer)); },
  });
  // The one writer of a pose, a command 26's (`setPose`): a turn about y by 3-4-5's half angle and a place of its own.
  const poser = world as unknown as { setPose(path: string, pose: { translation?: number[]; rotation?: number[] }): void };
  const pose = (p: string, k: number): void => poser.setPose(p, { ...(k % 5 ? { translation: [1 + (k % 7), 2 + (k % 5), 3 + (k % 11)] } : {}), ...(k % 3 ? { rotation: [0, 0.6, 0, 0.8] } : {}) });
  const since = (): number => { const was = n; n = 0; return was; };
  list.forEach(pose);
  const posing = since();
  world.reset();
  const reset = since();
  list.forEach((p, k) => { if (k % 3 === 0) pose(p, k + 1); });
  return { paths: list.length, posing, reset, again: since(), emits: emits.digest('hex') };
}

describe.skipIf(!DISC)(`the posed nodes' moves are what the scan told${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  for (const stem of MAPS) {
    it(`${stem}: every placed prop path and every node above it posed, reset and posed again`, async () => {
      const row = await run(stem);
      expect(row.posing).toBeGreaterThan(row.paths);                              // nodes beneath are told again
      const golden = (existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {}) as Record<string, Row>;
      if (process.env['POSE_EMITS_RECORD'] === '1') { writeFileSync(GOLDEN, `${JSON.stringify({ ...golden, [stem]: row }, null, 1)}\n`); return; }
      expect(row).toEqual(golden[stem]);
    }, 300_000);
  }
});
