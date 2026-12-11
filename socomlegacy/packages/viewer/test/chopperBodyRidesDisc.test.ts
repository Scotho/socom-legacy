import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { InstancedMesh, Matrix4, Vector3, type Object3D } from 'three';
import { loadMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { buildWorld } from '../src/world';

/**
 * CHOPPER-BODY-RIDES (seat-maps, 2026-12-01; R365 step 0; reading, pending review): on the JOINED graph the page draws
 * (LATER 1805), the pavehawk's `rot` is a node of the page's world, so `chopper_rescueN` (command 26) poses both
 * `chopper1` (the flight) and `rot` (the body's pitch and bank, decode CMD26-chopper-decode.md, research 237 s6). The
 * drawn move of a posed node under a posed node must compose with its ancestor's (`./worldState` `poseDelta`): the trap
 * `SI_SCRIPT_MOTION_PLACEHOLDER` names, where `moveNode` SETS each placement's delta and a rest-relative `rot` would pin
 * the whole body at its rest while `chopper1` flies away. `siScriptMotionDisc.test.ts` pins `rot` unresolved on the
 * OWN-graph meta only; this reads the page's meta and the page's drawing.
 */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/MP52.ZDB')) ? process.env.SOCOM_DISC : null;

/** Every drawn placement under `root`, its world position (a Mesh's matrix, an InstancedMesh's instance). */
function placed(group: Object3D, root: string): Map<string, Vector3> {
  const out = new Map<string, Vector3>();
  const m = new Matrix4();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (o instanceof InstancedMesh) {
      const paths = o.userData.nodePaths as (string | undefined)[] | undefined;
      paths?.forEach((p, i) => {
        if (!p || !under(p, root) || out.has(`${p}#${o.id}`)) return;
        o.getMatrixAt(i, m);
        out.set(`${p}#${o.id}`, new Vector3().setFromMatrixPosition(m.premultiply(o.matrixWorld)));
      });
      return;
    }
    const p = o.userData.nodePath as string | undefined;
    if (p && under(p, root)) out.set(`${p}#${o.id}`, new Vector3().setFromMatrixPosition(o.matrixWorld));
  });
  return out;
}

describe.skipIf(!DISC)(`the escort chopper's body rides chopper1 on the joined graph${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it.each(['MP52', 'MP53', 'MP82'])('%s: after chopper_rescue1 flies, every drawn part under rot has moved with chopper1', async (stem) => {
    const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const noop = (): void => {};
    const chopperMoves: number[][] = [];
    const hooks = {
      setNodeActive: (path: string, on: boolean) => { view.setNodeActive(path, on); },
      moveNode: (path: string, delta: ArrayLike<number>) => { if (path === 'worldmodel/chopper1') chopperMoves.push(Array.from(delta)); view.moveNode(path, delta); },
      sound: noop, effect: noop, log: noop,
    };
    const world = buildPageWorld(map, hooks as unknown as PageWorldHooks)!.world;
    const rot = 'worldmodel/chopper1/pavehawk=pavehawk/rot';
    const before = placed(view.group, rot);
    expect(before.size, `${stem}: drawn parts under rot`).toBeGreaterThan(0);
    expect(world.runDisplay('chopper_rescue1', 0)).toBe(true);
    for (let i = 0; i < 31 * 30; i++) world.step(1 / 30);
    expect(chopperMoves.length, `${stem}: chopper1 flew`).toBeGreaterThan(0);
    const d = chopperMoves.at(-1)!;
    const flown = Math.hypot(d[12]!, d[13]!, d[14]!);
    expect(flown, `${stem}: chopper1's drawn move's translation column (a gate, not its displacement once it yaws)`).toBeGreaterThan(200);
    const after = placed(view.group, rot);
    // Where chopper1's drawn move puts each part (its whole delta: chopper1 turns along its path as well as flying), with
    // rot's own pitch / bank about its place on top: a part a few dozen units from rot's place moves that much beside it.
    // Pinned at rest (the regression) a part does not move at all.
    const move = new Matrix4().fromArray(d);
    for (const [key, p0] of before) {
      const p1 = after.get(key)!;
      const want = p0.clone().applyMatrix4(move);
      // The red proves itself: a part left at its rest would miss by more than the tolerance.
      expect(want.distanceTo(p0), `${stem} ${key}: chopper1's move carries it`).toBeGreaterThan(200);
      expect(p1.distanceTo(want), `${stem} ${key}: at ${p1.toArray().map((v) => v.toFixed(1))}, chopper1's move puts it at ${want.toArray().map((v) => v.toFixed(1))}`)
        .toBeLessThan(150);
    }
  }, 240_000);
});
