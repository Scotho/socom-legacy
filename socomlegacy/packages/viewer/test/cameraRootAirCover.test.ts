// @vitest-environment jsdom
/**
 * CAMERA-ROOT, PAR-65 in the camera root (an unpublished note, "A flinch pushed in the air"; the owner's choice
 * "A: parity cure", 2026-12-21; reading, pending review): a flinch pushed while the body is in the air is covered by the
 * fall from the next command -- `FUN_005af930`'s airborne branch pushes the fall over the action on top (D:L466956-466970),
 * after `FUN_005a2690` popped the stack to its base and pushed the flinch (`FUN_0058a4d0`, `FUN_00588bc0`
 * D:L460018-460019) -- and at the landing it is handed back whole by a landing with no clip (`FUN_00589aa0`
 * D:L466900-466901) or popped by one that plays a clip (`FUN_0058a5e0` D:L466897). The room's root lays the flinch at
 * its hit, the page's when it hears it, a few commands later and still in the fall, as covered: neither plays the
 * flinch over the fall, so neither replays its cross-fade on its own clock after the landing, and the two agree.
 *
 * Unit-test evidence only (the fixture disc's clips, a `MoverSim` on a flat floor): no room, no browser.
 */
import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Walker } from '../src/mover';
import { CameraRoot } from '../src/net/cameraRoot';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, type GroundData } from '../src/walk';

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');

function flat(): GroundData {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  return packGround(params, [floor], owners);
}

const CLIP = 'seal_flinch_rarm';
/** The jump's press, the command the room's hit falls after (7 commands into the jump) and the page's hearing, 6 later. */
const JUMP = 60, HIT = 67, HEARD = 73;

describe.skipIf(!MP2 || !PACK || !READERC)(`CAMERA-ROOT: a flinch pushed in the air is covered by the fall in both roots (PAR-65)${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, motion!.clips, motion!.table);

  type Step = { body: ReturnType<MoverSim['body']>; seq: number; set: ReturnType<Walker['animSetInUse']>; airborne: boolean; action: string | null };
  /**
   * 3 s of commands: a running jump at `JUMP` (a standing jump's feet never leave the floor, `../src/mover`: no fall
   * covers anything there), the stick held through its landing (`bare`: no clip, the walker's `landing.clip` null) or
   * let go in the air (a still landing plays `land`).
   */
  function steps(bare: boolean): Step[] {
    const ground = flat(), grid = groundGrid(ground);
    const w = new Walker(grid), sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(-300, PROBE_LIFT, 0);
    const out: Step[] = [];
    for (let seq = 1; seq <= 180; seq++) {
      const cmd = {
        seq, forward: seq >= 20 && seq < (bare ? 110 : 80) ? 1 : 0, right: 0, yaw: 0, pitch: 0, turn: 0, weapon: 0,
        buttons: seq === JUMP ? Button.Jump : 0, stance: 0,
      } as Command;
      sim.apply(cmd);
      const body = structuredClone(sim.body());
      out.push({ body, seq, set: { ...w.animSetInUse() }, airborne: w.airborne, action: w.action?.name ?? null });
    }
    return out;
  }

  /** Each command's root height: `lay` (the command after whose step the flinch is laid) and the cover it is laid with. */
  function roots(all: Step[], lay: number | null, cover?: 'whole'): number[] {
    const cam = make(), out: number[] = [];
    for (const s of all) {
      cam.step(s.body, s.seq, s.set);
      out.push(cam.rootY()!);
      if (s.seq === lay) cam.startFlinch(CLIP, 0, cover);
    }
    return out;
  }

  const landingOf = (all: Step[]): Step => all.find((s) => s.seq > JUMP && !s.airborne && all[s.seq - 2]!.airborne)!;

  it('the rig: the hit and the hearing fall in the air, before the landing', () => {
    for (const bare of [false, true]) {
      const all = steps(bare), land = landingOf(all);
      console.log(`  Tests (camera-root air cover) ${bare ? 'stick held' : 'stick let go'}: in the air ${JUMP}..${land.seq - 1}, landed at ${land.seq} (${land.action ?? 'no clip'})`);
      expect(all[HIT - 1]!.airborne, 'the hit in the air').toBe(true);
      expect(all[HEARD - 1]!.airborne, 'the hearing in the air').toBe(true);
      expect(land.seq).toBeGreaterThan(HEARD + 1);
    }
  });

  it('in the fall neither root plays the flinch: both stand on the bare fall\'s root until the landing', () => {
    for (const held of [false, true]) {
      const all = steps(held), land = landingOf(all);
      const bare = roots(all, null), room = roots(all, HIT), page = roots(all, HEARD, 'whole');
      let worstRoom = 0, worstPage = 0;
      for (let i = 0; i < land.seq - 1; i++) {
        worstRoom = Math.max(worstRoom, Math.abs(room[i]! - bare[i]!));
        worstPage = Math.max(worstPage, Math.abs(page[i]! - bare[i]!));
      }
      console.log(`  Tests (camera-root air cover) ${held ? 'stick held' : 'stick let go'}: the fall's root off the bare fall's by ${worstRoom.toExponential(2)} u (room), ${worstPage.toExponential(2)} u (page)`);
      expect(worstRoom, 'the room\'s root in the fall').toBeLessThan(1e-9);
      expect(worstPage, 'the page\'s root in the fall').toBeLessThan(1e-9);
    }
  });

  it('a landing that plays a clip (`land`, the stick let go) pops the covered flinch: both roots are the bare body\'s throughout', () => {
    const all = steps(false), land = landingOf(all);
    expect(land.action, 'the still landing plays its clip').toBe('land');
    const bare = roots(all, null), room = roots(all, HIT), page = roots(all, HEARD, 'whole');
    const worst = Math.max(...all.map((_, i) => Math.max(Math.abs(room[i]! - bare[i]!), Math.abs(page[i]! - bare[i]!))));
    console.log(`  Tests (camera-root air cover) stick let go, popped at the landing: off the bare body's by ${worst.toExponential(2)} u at most`);
    expect(worst).toBeLessThan(1e-9);
  });

  it('a landing with no clip (the stick held) hands the flinch back whole on both roots, from the same command: they agree', () => {
    const all = steps(true), land = landingOf(all);
    expect(land.action, 'the landing plays no clip').toBeNull();
    const bare = roots(all, null), room = roots(all, HIT), page = roots(all, HEARD, 'whole');
    let apart = 0, played = 0;
    for (let i = 0; i < all.length; i++) {
      apart = Math.max(apart, Math.abs(room[i]! - page[i]!));
      if (i >= land.seq - 1) played = Math.max(played, Math.abs(room[i]! - bare[i]!));
    }
    console.log(`  Tests (camera-root air cover) stick held, handed back at ${land.seq}: the two roots apart by ${apart.toExponential(2)} u at most; the flinch played after the landing, ${played.toFixed(3)} u off the bare body's`);
    expect(apart, 'the room\'s root and the page\'s').toBeLessThan(1e-9);
    // Played from the landing, and cut by the held stick a few commands on (`stepFlinch`'s `remoteCut`, past
    // `FLINCH_CUT_COMMANDS`): a small move of the root, but not none.
    expect(played, 'handed back: the flinch plays from the landing').toBeGreaterThan(0.01);
  });

  it('a flinch laid in the air whose body lands on its first command is popped there (`flinchLanded`: the push\'s own first command)', () => {
    const all = steps(true), land = landingOf(all);
    const bare = roots(all, null), late = roots(all, land.seq - 1);
    const worst = Math.max(...all.map((_, i) => Math.abs(late[i]! - bare[i]!)));
    expect(worst).toBeLessThan(1e-9);
  });

  it('the cover is kept in the saved state: a root laid back mid-fall and stepped on poses what the run did', () => {
    const all = steps(true), land = landingOf(all);
    const cam = make(), out: number[] = [];
    let saved: ReturnType<CameraRoot['save']> | null = null;
    for (const s of all) {
      cam.step(s.body, s.seq, s.set);
      if (s.seq === HIT) cam.startFlinch(CLIP, 0);
      if (s.seq === land.seq - 3) saved = cam.save();
    }
    expect(cam.restore(saved!)).toBe(true);
    for (const s of all.slice(land.seq - 3)) { cam.step(s.body, s.seq, s.set); out.push(cam.rootY()!); }
    const room = roots(all, HIT).slice(land.seq - 3);
    expect(Math.max(...out.map((v, i) => Math.abs(v - room[i]!)))).toBeLessThan(1e-9);
  });

  it('laid back on the last command of the fall, after the run went on past the landing: the landing\'s clip pops the covered flinch again', () => {
    const all = steps(false), land = landingOf(all), bare = roots(all, null);
    expect(land.action, 'the still landing plays its clip').toBe('land');
    const cam = make();
    let saved: ReturnType<CameraRoot['save']> | null = null;
    for (const s of all) {
      cam.step(s.body, s.seq, s.set);
      if (s.seq === HEARD) cam.startFlinch(CLIP, 0, 'whole');
      if (s.seq === land.seq - 1) saved = cam.save();
    }
    expect(cam.restore(saved!)).toBe(true);
    let worst = 0;
    for (const s of all.slice(land.seq - 1)) { cam.step(s.body, s.seq, s.set); worst = Math.max(worst, Math.abs(cam.rootY()! - bare[s.seq - 1]!)); }
    expect(worst).toBeLessThan(1e-9);
  });
});
