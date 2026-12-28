// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_LADDER, modelGate, type Grid, type Ladder } from '@s2u/scene';
import { groundPolygons, Walker, type WalkInput } from '../src/mover';
import { Traversal, type TraversalEvent } from '../src/traversal';
import { simMapFromBytes } from '../src/simMap';
import { WorldState } from '../src/worldState';
import { under } from '../src/mapMeta';
import { placeRefs } from '../src/sceneHealth';

/**
 * MAPS: Sujo and Guidance's authored ladder removal against a contact acquired on their actual collision geometry.
 * RUN/MP61.ZDB destroy_strike_2 (research 174 s4) / RUN/MP82.ZDB destroy_ladderhit (research 175 s5.7), decoded through
 * the normal map reader and run by WorldState. The program's inactive operation determines the target: no geometry
 * or timings of our own. No damage hooks: this isolates a new mount from the separately implemented blast knock.
 *
 * A port regression and a disc transcription check, not a console capture or a claim about occupied ladders.
 * SOCOM_DISC, else SOCOM_PC_ROOT/game/disc. Absent maps are skipped and said. Run from packages/viewer:
 * npx vitest run test/ladderActivity.devdisc.test.ts --maxWorkers=1 --minWorkers=1
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => d && existsSync(join(d, 'RUN')));
const CASES = [{ stem: 'MP61', program: 'destroy_strike_2' }, { stem: 'MP82', program: 'destroy_ladderhit' }];
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
type Actor = { w: Walker; t: Traversal; events: TraversalEvent[] };

function actor(grid: Grid, polys: ReturnType<typeof groundPolygons>): Actor {
  const w = new Walker(grid), t = new Traversal(grid, polys), events: TraversalEvent[] = [];
  w.driver = t;
  t.on((e) => events.push(e));
  return { w, t, events };
}

/** ladderFoot.devdisc.test.ts's two approaches, foot first. A missed approach fails, never counts as held. */
function approach(grid: Grid, polys: ReturnType<typeof groundPolygons>, ladder: Ladder, target: string): Actor {
  const yaw = Math.atan2(ladder.nx, ladder.nz) * 180 / Math.PI;
  for (const top of [false, true]) {
    const a = actor(grid, polys), sign = top ? -1 : 1;
    if (!a.w.place(ladder.x + sign * ladder.nx * 15, (top ? ladder.top : ladder.bottom) + 1, ladder.z + sign * ladder.nz * 15)) continue;
    a.w.state.yaw = yaw + (top ? 180 : 0);
    for (let i = 0; i < 600 && a.t.climbPrompt()?.kind !== 'ladder'; i++) a.w.tick(FORWARD);
    const contact = a.w.storedContact();
    if (a.t.climbPrompt()?.kind === 'ladder' && contact && under(contact.poly.path, target)) return a;
  }
  throw new Error(`No native CLIMB offer at ${target} (${ladder.x}, ${ladder.bottom}, ${ladder.z})`);
}

for (const { stem, program } of CASES) {
  const path = DISC ? join(DISC, `RUN/${stem}.ZDB`) : '';
  describe.skipIf(!path || !existsSync(path))(`MAPS ${stem}: cached ladder contact follows the authored removal${path && existsSync(path) ? '' : ' (dev disc absent: SKIPPED)'}`, () => {
    it(`${program}: no new offer or mount after removal, the same traversal mounts after reset`, () => {
      const map = simMapFromBytes(readFileSync(path), `RUN/${stem}.ZDB`);
      const world = new WorldState(map.meta!, map.ground, map.grid);
      world.applyInitial();
      const polys = groundPolygons(map.ground), lib = world.program(program);
      expect(lib, `${stem} ${program} decoded`).toBeDefined();
      const p = lib!.program, nodes = placeRefs(map.meta!, p.nodes, lib!.search, p.root, null, lib!.parents);
      const ladderOwners = map.grid.objects.filter((o) => o.kind === 'collision' && o.polys.some((poly) => poly.appflags === APP_LADDER));
      const targets = [...new Set(p.sequences.flatMap((s) => s.ops.flatMap((op) => {
        if (op.op !== 'active' || op.on) return [];
        const target = nodes[op.node];
        return target && ladderOwners.some((o) => o.kind === 'collision' && under(o.owner.path, target)) ? [target] : [];
      })))];
      expect(targets, 'the decoded inactive operation removes exactly one ladder subtree').toHaveLength(1);
      const target = targets[0]!;
      const ladders = new Traversal(map.grid, polys).ladders.filter((l) => under(l.path, target));
      expect(ladders, 'one merged span under that subtree').toHaveLength(1);
      const ladder = ladders[0]!;
      const control = approach(map.grid, polys, ladder, target);
      control.t.action(); control.w.tick(STILL);
      expect(control.t.state().kind).toMatch(/^ladderMount/);
      expect(control.t.state().ladder).toBe(ladder.path);

      const immediate = approach(map.grid, polys, ladder, target), delayed = approach(map.grid, polys, ladder, target);
      expect(world.isActive(target)).toBe(true);
      // The original program, starting before its WAIT. No actors are advanced while it reaches the removal, so
      // both retain a valid pre-removal contact for the first command after the world changes.
      expect(world.runProgram(p, { root: nodes[p.root] ?? null, nodes, caller: null, valve: null, silent: true })).not.toBeNull();
      let frames = 0;
      while (world.isActive(target) && frames++ < 1800) world.step(1 / 60);
      expect(world.isActive(target), `${program} reaches its inactive operation`).toBe(false);
      const removed = ladderOwners.filter((o) => o.kind === 'collision' && under(o.owner.path, target));
      expect(removed.every((o) => o.kind === 'collision' && !modelGate(o.owner))).toBe(true);

      immediate.t.action(); immediate.w.tick(STILL);
      delayed.w.tick(STILL);
      const prompt = delayed.t.climbPrompt();
      delayed.t.action(); delayed.w.tick(STILL);
      expect({
        prompt, kinds: [immediate, delayed].map((a) => a.t.state().kind),
        mounts: [immediate, delayed].map((a) => a.events.filter((e) => e.type === 'ladderMount').length),
      }, `${stem}: retained contacts neither offer CLIMB nor mount after ${program}`)
        .toEqual({ prompt: null, kinds: ['none', 'none'], mounts: [0, 0] });

      world.reset();
      expect(world.isActive(target), 'saved node restored by round reset').toBe(true);
      delayed.w.tick(STILL);
      expect(delayed.t.climbPrompt()?.kind).toBe('ladder');
      delayed.t.action(); delayed.w.tick(STILL);
      expect(delayed.t.state().kind).toMatch(/^ladderMount/);
      expect(delayed.t.state().ladder).toBe(ladder.path);
      console.log(`[ladderActivity] ${stem} ${program} ${target}: removed at step ${frames}; stale offer and mount refused; reset mounted ${ladder.path}`);
    }, 120_000);
  });
}
