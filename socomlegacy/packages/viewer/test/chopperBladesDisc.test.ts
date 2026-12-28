import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { buildWorld } from '../src/world';

/**
 * The rescue helicopter's rotors (MP52, MP53, MP82; research 237 s6): `chopper_blades` has `mainrotorstill` and
 * `tailrotorstill` off at the start and no command turns them back on, so the spinning pair alone is drawn while it flies.
 * The page flies it by a display run (`WorldState.runDisplay`), whose `chopper1` on draws all beneath it: the nodes still
 * off there must be hidden again, as a change of the world's own state hides them. On the joined graph the page draws
 * (LATER 1805), as `chopperBodyRidesDisc.test.ts`. The disc's maps (`SOCOM_DISC`); a skip without it is not a pass.
 */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/MP52.ZDB')) ? process.env.SOCOM_DISC : null;

describe.skipIf(!DISC)(`the rescue helicopter draws its spinning rotors alone${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it.each(['MP52', 'MP53', 'MP82'])('%s: neither still rotor is drawn while it flies in, the spinning ones are', async (stem) => {
    const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const paths = new Set<string>();
    view.group.traverse((o) => {
      for (const p of [o.userData.nodePath as string | undefined, ...((o.userData.nodePaths as (string | undefined)[] | undefined) ?? [])]) if (p && under(p, 'worldmodel/chopper1')) paths.add(p);
    });
    // Drawn as the view draws it (`WorldView.setNodeActive`): the word reaches the path and all beneath it.
    const drawn = new Map([...paths].map((p) => [p, true]));
    const noop = (): void => {};
    const hooks = {
      setNodeActive: (path: string, on: boolean) => { for (const p of drawn.keys()) if (under(p, path)) drawn.set(p, on); },
      moveNode: noop, sound: noop, effect: noop, log: noop,
    };
    const world = buildPageWorld(map, hooks as unknown as PageWorldHooks)!.world;
    const parts = (re: RegExp, all = false): string[] => [...drawn].filter(([p, on]) => (all || on) && re.test(p)).map(([p]) => p);
    for (const name of [/mainrotorstill/i, /tailrotorstill/i, /mainrotor(?!still)/i, /tailrotor(?!still)/i]) expect(parts(name, true).length, `the rig: ${name}`).toBeGreaterThan(0);
    expect(world.runDisplay('chopper_rescue1', 0)).toBe(true);
    for (let i = 0; i < 9 * 30; i++) {
      world.step(1 / 30);
      if (i % 30 !== 15) continue;
      expect(parts(/rotorstill/i), `step ${i}: still rotors drawn`).toEqual([]);
      expect(parts(/mainrotor(?!still)/i).length * parts(/tailrotor(?!still)/i).length, `step ${i}: spinning rotors drawn`).toBeGreaterThan(0);
    }
  }, 240_000);
});
