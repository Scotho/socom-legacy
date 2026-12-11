import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import type { ClimbContact } from '../../src/climb';
import { BODY_RADIUS } from '../../src/mover';
import { loadSimClips, loadSimMap } from '../../src/simMap';
import { Traversal } from '../../src/traversal';
import { groundPolygons, Walker, type WalkInput } from '../../src/walk';

/**
 * [2026-11-27, LATER 1620: DG-CLIMB-r0004 and DG-CLIMB-SPOT-r0004 have landed. The class and the end are scored in
 * `dgClimbApproach.parity.test.ts`; this file's "never inside" red is retired (below), and the diagonal stay passes under
 * DG-GUARD. The paragraphs that follow are the red's record as written.]
 * LATER 278 / DG-CLIMB (the owner's report, 2026-11-25): on Desert Glory (MP6) a SEAL walked forward at the corner where
 * `worldmodel/firstwall_climber1` meets the boulder `g69` is offered a climb within a few ticks and, pressed, climbs with
 * its feet INSIDE the wall for ~20 ticks before popping onto its top. A RED, a test only: the port as built, not the
 * original measured. The offer's class and top are the port's (research 313 s8.8's census: "firstwall_climber1 high ->
 * med"; the top read on the split quad's diagonal, `climb.ts` column top, `FUN_002dd4d0` / `FUN_002dd690`
 * D:L180890-181050) and are NOT pinned here: they wait on PC 2's capture of the original at this spot
 * (pending DG-CLIMB-r0004). What the original does at the climb's end (`FUN_00589aa0` D:L446582-446648) decides the fix.
 *
 * The spot: `LATER_278_SPOT_PLACEHOLDER` -- a note-only name (no constant in code), listed in
 * `socomlegacy/docs/research/313-the-climb-check.md` (s8.13 (d) and its Readings table) and in `socomlegacy/docs/LATER.md`
 * row 278 ("the owner's spot owed"). This file is the case that note names; the spot is now the owner's (his still,
 * solved against the minimap's nav points: feet ~(1270, 0, 1935), yaw -151.9, standing, the stick ahead, Action at the
 * prompt). The ledger (`tools/test/placeholderLedger.test.ts`) needs no change: the name is in no source and stays
 * "note only". The note's row and LATER 278 would change (not here): the spot shown, its case this file, the capture of
 * s8.13 (e) still owed -- the row stays open until that capture settles the class, the top and the end.
 *
 * The wall's top, 29.64: the floor the climb ends on, read by the port's ground probe over the disc's MP6 (the finding's
 * run, re-measured here as the climb's last tick). The body: `BODY_RADIUS` (`mover.ts`, 3.5, the size class's radius,
 * `FUN_0054aa30` D:L415110-415133). The port's clips are loaded as the browser loads them (`loadSimClips`).
 *
 * Disc tier: the fixture `test-fixtures/RUN/MP6.ZDB` (with `MOTION_P.ZAR`, `READERC.ZAR`), else `SOCOM_PC_ROOT`'s disc;
 * without either the suite SKIPS (a skip, never a pass).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../../test-fixtures'));
const DISC = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game/disc') : null;
const has = (root: string | null): boolean => !!root && ['RUN/MP6.ZDB', 'RUN/MOTION_P.ZAR'].every((f) => existsSync(resolve(root, f)));
const ROOT = has(FIXTURES) ? FIXTURES : has(DISC) ? DISC : null;

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
/** The owner's spot (LATER_278_SPOT_PLACEHOLDER's fields), placed from 2 over the floor as the finding's run. */
const SPOT = { x: 1270, y: 2, z: 1935, yaw: -151.9 } as const;
const WALL = 'worldmodel/firstwall_climber1';
/** The floor on the wall's top the climb ends on (the port's probe over the disc; see the header). */
const WALL_TOP = 29.64;

interface Tick { n: number; kind: string; x: number; y: number; z: number; off: number }

describe.skipIf(!ROOT)(`LATER 278 / DG-CLIMB: the MP6 firstwall_climber1 corner (the owner's spot)${ROOT ? '' : ' (SKIPPED: no MP6 fixture and no SOCOM_PC_ROOT disc)'}`, () => {
  let promptAfter = -1, prompt: string | null = null, contact: ClimbContact | null = null;
  const ticks: Tick[] = [];

  beforeAll(async () => {
    const source = new FsAssetSource(ROOT!);
    const map = await loadSimMap(source, 'RUN/MP6.ZDB');
    const sim = await loadSimClips(source);
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t;
    t.setClips(sim.clips, sim.table);
    w.actionRoots = sim.roots;
    expect(w.place(SPOT.x, SPOT.y, SPOT.z)).toBe(true);
    w.state.yaw = SPOT.yaw;
    w.tick(STILL);
    for (let i = 0; i < 60; i++) {
      if (t.climbPrompt() !== null) { promptAfter = i; break; }
      w.tick(FORWARD);
    }
    prompt = t.climbPrompt()?.kind ?? null;
    contact = (t as unknown as { plan: { contact: ClimbContact } | null }).plan?.contact ?? null;
    if (!contact) return;
    t.action();
    w.tick(STILL);
    for (let n = 0; n < 400; n++) {
      const k = t.state().kind, s = w.state;
      // the feet's signed distance off the contact's plane: + in front (the normal faces the mover), - behind
      ticks.push({ n, kind: k, x: s.x, y: s.y, z: s.z, off: (s.x - contact.x) * contact.nx + (s.z - contact.z) * contact.nz });
      if (k === 'none' && n > 2) break;
      w.tick(k === 'hang' ? FORWARD : STILL);
    }
  }, 60000);

  it("offers a climb on firstwall_climber1 (appflags 4) at the owner's spot", () => {
    expect(promptAfter, 'a prompt within the walk').toBeGreaterThanOrEqual(0);
    expect(prompt).not.toBeNull();
    expect(contact!.poly.path).toBe(WALL);
    expect(contact!.app).toBe(4);
    expect(contact!.poly.appflags).toBe(4);
    // The class and the top (the port reads 14.60 on the split quad's diagonal, a LOW climb on a 30-tall wall) are
    // deliberately not pinned: pending DG-CLIMB-r0004 (PC 2's capture of the original here).
    expect(Number.isFinite(contact!.top)).toBe(true);
    // the climb ran and ended on the wall's top
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks.at(-1)!.kind).toBe('none');
    expect(ticks.at(-1)!.y).toBeCloseTo(WALL_TOP, 1);
  });

  // RETIRED (LATER 1620, DG-CLIMB-SPOT-r0004): "the body is never inside the wall during the climb" is not the original.
  // Teleported to this spot, the original runs the same right-quad climb from h ~14.5, crosses the face's plane at y ~12.6,
  // stands ~2.2 behind it at y ~13.8, then snaps the feet +16 up onto the top at the clip's phase ~0.95-0.97, x/z kept --
  // its spec is `dgClimbApproach.parity.test.ts`'s "the owner's spot" case.
});

/**
 * DG-CLIMB, the owner's stay (reproduced on PC 4, a rendered page at next, 5/5): at the owner's walk-in start, the
 * stick 20 deg RIGHT of the facing and NO Action, an automatic climb (the page: `seal_step_up`, 34 ticks)
 * starts ~6 from the face and ends with the feet standing 1.00 BEHIND firstwall_climber1's face, on no floor, held there.
 * The face's plane is the page's (through (1260, _, 1943.1) and (1275.45, _, 1934.85), n (-0.471, 0, -0.882), facing the
 * walker). The stick is fed as the command's axes (forward cos 20, right sin 20; magnitude 1) with the yaw held: the
 * port's left stick moves the body relative to its facing (`mover.ts`: forward (-sin, -cos), right (cos, -sin)) and does
 * not turn it, so the diagonal is the stick, not a turned body. The start is the existing case's, the spot itself (placed
 * from 2 over the floor): in this harness a start 6 back along the facing (+18 / +20 / +22, and -18 / -20 / -22) slides
 * along the wall or stops ~7 in front of it with no climb; from the spot, +18 / +20 / +22 all run `seal_step_up` and end
 * 1.00 behind the face at the page's (1273.27, _, 1937.15).
 */
const DIAG_DEG = 20;
const DIAG: WalkInput = { forward: Math.cos((DIAG_DEG * Math.PI) / 180), right: Math.sin((DIAG_DEG * Math.PI) / 180), boost: false };
const FACE = { x: 1260, z: 1943.1, nx: -0.471, nz: -0.882 } as const;
/** ~8 s of 60 Hz ticks (`TICK`, 1/60). */
const STAY_TICKS = 480;

interface StayTick { n: number; kind: string; clip: string | null; x: number; y: number; z: number; off: number }

describe.skipIf(!ROOT)(`DG-CLIMB: a diagonal walk-in 20 deg right on MP6${ROOT ? '' : ' (SKIPPED: no MP6 fixture and no SOCOM_PC_ROOT disc)'}`, () => {
  const ticks: StayTick[] = [];
  const clips = new Set<string>();

  beforeAll(async () => {
    const source = new FsAssetSource(ROOT!);
    const map = await loadSimMap(source, 'RUN/MP6.ZDB');
    const sim = await loadSimClips(source);
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t;
    t.setClips(sim.clips, sim.table);
    w.actionRoots = sim.roots;
    expect(w.place(SPOT.x, SPOT.y, SPOT.z)).toBe(true);
    w.state.yaw = SPOT.yaw;
    w.tick(STILL);
    for (let n = 0; n < STAY_TICKS; n++) {
      const st = t.state(), s = w.state;
      if (st.clip) clips.add(st.clip);
      ticks.push({ n, kind: st.kind, clip: st.clip, x: s.x, y: s.y, z: s.z, off: (s.x - FACE.x) * FACE.nx + (s.z - FACE.z) * FACE.nz });
      w.tick(DIAG);
    }
  }, 60000);

  it("a diagonal walk-in 20 deg right does not leave the body standing inside the wall (the owner's stay)", () => {
    expect(ticks.length).toBe(STAY_TICKS);
    const inside = ticks.filter((q) => q.n >= 60 && q.y < WALL_TOP && q.off < 0);
    const end = ticks.at(-1)!, first = inside[0];
    const ran = [...clips].join(', ') || 'none';
    expect(
      inside.length,
      `actions run: ${ran}; feet at the end (${end.x.toFixed(2)}, ${end.y.toFixed(2)}, ${end.z.toFixed(2)}) ` +
        `${end.off.toFixed(2)} off the face (kind ${end.kind}); ` +
        (first
          ? `first inside at tick ${first.n}: feet (${first.x.toFixed(2)}, ${first.y.toFixed(2)}, ${first.z.toFixed(2)}), ${(-first.off).toFixed(2)} behind; ${inside.length} ticks inside`
          : 'never inside'),
    ).toBe(0);
  });
});
