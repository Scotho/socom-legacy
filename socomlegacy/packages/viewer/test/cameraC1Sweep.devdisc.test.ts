// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapRow } from '@s2u/archive/mapNames';
import { polygonNormal, segmentHit, segmentHits, type Grid, type WorldPoly } from '@s2u/scene';
import { groundGrid, groundPolygons, isCameraClassSurface, probeLiftOf, rootY, Walker, type Stance } from '../src/mover';
import { CAMERA_CLIP_NEAR_SHARE_READING } from '../src/camera';
import { GAME_ASPECT, isPeekCameraSurface, nearRectCorners, pitchLimits, PlayerCamera, type Vec3 } from '../src/playerCamera';
import { simMapFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';

/**
 * CAMERA C1's step 4 (the camera deep dive for v0.4.41, section 5; LATER 2248): a MEASUREMENT, test only, no behaviour
 * change. With the drawn camera the game's eye (C1: `PlayerCamera.view` hands the pass's eye and target), how many
 * REACHABLE poses put the near rectangle into a camera face? The predicate is the one the removed near clearance
 * (`clearNearRect`, research 90 §10.2) used to decide it had to move the eye: a corner of the near rectangle
 * (`nearRectCorners`, the map's near plane 4 at `MAP_FOV`'s vertical angle and the frame's aspect) lies past the first
 * camera face (`isCameraClassSurface`, a peek's `isPeekCameraSurface`; a cameratype-1 face within 2.75 of the target
 * passed over, `FUN_0029cd20`) that the line from the eye to it meets -- the depth is how far past, along the face's
 * normal. A pose that meets is a POSSIBLE see-through, not a picture: the renderer, the face's winding and what lies
 * behind decide what shows. The look line (target to eye) crossing a face is counted apart.
 *
 * Reachable stands only: the port's own Walker (with its Traversal) is walked into each sampled camera wall from 12 u
 * off its face, straight in at full stick, and stands where the mover stops it (the read 5.39 band:
 * `arcadeStandoffDisc.devdisc.test.ts`); at that stand it takes each stance by the stance press (`changeStance`,
 * refused where the game refuses it), turns in place to each yaw, and leans left and right where its Traversal allows
 * (the side ray refuses a lean into a wall, `FUN_00594cf0`); an unleaned pose is sampled only once the last lean's release
 * has come to rest (its peek 0, C110-2: before, 56 ticks after a held lean left 0.0037). Pitches level, up 30 and down 30 (clamped to the stance's
 * aim limits, `pitchLimits`), aspects the game's frame (`GAME_ASPECT`), 16:9 and 21:9.
 *
 * Since CAM-LEAN-WALL-PC1 (research 90 s10.6): the leaned poses place a lean the original would have moved (its lean moves
 * the actor 1.1-2.6 u, holds the root lower and ramps the peek slower: LEAN-POSE), so a leaned pose here is not the
 * original's picture at that spot, and the leaned share of these counts is no parity evidence until the lean is built.
 *
 * Opt-in (heavy): runs only with SOCOM_DISC and S2U_C1_SWEEP=1. S2U_C1_SWEEP_MAPS lists the maps (default MP72),
 * S2U_C1_SWEEP_STANDS caps the stands per map (default 60), S2U_C1_SWEEP_OUT names a JSON file for the table,
 * S2U_C1_SWEEP_SHIPPED=1 drops the C1 check so the same sweep can be run against the shipped drawn camera. Skipped
 * otherwise (a skip is not a pass).
 */
const DISC = process.env.SOCOM_DISC;
const ON = !!DISC && process.env.S2U_C1_SWEEP === '1';
const MAPS = (process.env.S2U_C1_SWEEP_MAPS ?? 'MP72').split(',').map((m) => m.trim()).filter(Boolean);
const STANDS = Number(process.env.S2U_C1_SWEEP_STANDS ?? 60);
const ASPECTS: [string, number][] = [['game', GAME_ASPECT], ['16:9', 16 / 9], ['21:9', 21 / 9]];
const YAWS = Array.from({ length: 12 }, (_, i) => i * 30);
const TYPE_ONE_CLEAR = 2.75;
/** Depth bands, units past the face: 1.2 is the deepest seen on the original's own camera with no see-through shown. */
const BANDS = [0.5, 1.2, 2];
const STILL = { forward: 0, right: 0, boost: false };
/** C110-2: the most walker ticks a released lean is given to come to rest (its peek 0) before an unleaned pose is sampled. */
const RELEASE_TICKS_MAX = 240;

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const len = (a: readonly number[]): number => Math.hypot(a[0]!, a[1]!, a[2]!);
const fmt = (v: readonly number[]): string => v.map((n) => n.toFixed(2)).join(', ');

/** `FUN_0029cd20`'s filter: a cameratype-1 face within 2.75 of the target is passed over. */
const stops = (h: { point: Vec3; poly: WorldPoly }, target: Vec3): boolean => h.poly.cameratype !== 1 || len(sub(h.point, target)) > TYPE_ONE_CLEAR;

/** The removed near clearance's predicate: the deepest a near corner lies past the first camera face toward it (0: none). */
function nearDepth(grid: Grid, eye: Vec3, target: Vec3, aspect: number, accept: (p: WorldPoly) => boolean, near = 4): { depth: number; face: string; wall: boolean } {
  let depth = 0, face = '', wall = false;
  const k = near / 4;                                                    // the map's 4-unit rectangle scaled toward the eye
  for (const c4 of nearRectCorners(eye, target, aspect) ?? []) {
    const corner: Vec3 = [eye[0] + (c4[0] - eye[0]) * k, eye[1] + (c4[1] - eye[1]) * k, eye[2] + (c4[2] - eye[2]) * k];
    const h = segmentHit(grid, eye, corner, accept);
    if (!h || h.t <= 0.001 || !stops(h, target)) continue;
    const sign = dot(sub(eye, h.point), h.normal) >= 0 ? 1 : -1;
    const pen = dot(sub(corner, h.point), h.normal) * sign;
    if (pen < 0 && -pen > depth) { depth = -pen; face = h.poly.path; wall = extentY(h.poly) >= 20 && Math.abs(h.normal[1]!) < 0.3; }
  }
  return { depth, face, wall };
}

/**
 * How much of the picture is past a face: the share of an 11 x 11 grid over the near rectangle whose line from the eye
 * meets a camera face before the near plane (the point drawn is behind that face: the room beyond shows there). A
 * measure of the near plane's cut, not of what lies behind it.
 */
function nearShare(grid: Grid, eye: Vec3, target: Vec3, aspect: number, accept: (p: WorldPoly) => boolean): number {
  const c = nearRectCorners(eye, target, aspect);
  if (!c) return 0;
  const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  let past = 0, n = 0;
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
    const q = mix(mix(c[0]!, c[1]!, j / 10), mix(c[2]!, c[3]!, j / 10), i / 10);
    n++;
    const h = segmentHit(grid, eye, q, accept);
    if (h && h.t > 0.001 && stops(h, target)) past++;
  }
  return past / n;
}

/** A face's height: a wall-sized face (20 u or more, near vertical) is told apart from a prop's (a trunk, a table leg, a crate). */
function extentY(poly: WorldPoly): number {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < poly.points.length; i += 3) { lo = Math.min(lo, poly.points[i]!); hi = Math.max(hi, poly.points[i]!); }
  return hi - lo;
}

/** The look line (target to eye) crossing a camera face, both sides (the removed guard's crossing test). */
function lookCrosses(grid: Grid, eye: Vec3, target: Vec3, accept: (p: WorldPoly) => boolean): boolean {
  return segmentHits(grid, target, eye, accept).some((h) => h.t > 0.001 && h.t < 0.999 && stops(h, target));
}

interface Face { c: Vec3; n: Vec3; minY: number; path: string }
interface Pose { stance: Stance; peek: -1 | 0 | 1; feet: Vec3; yaw: number; pitch: number; face: string }
interface Row { pose: Pose; depth: number; hit: string; wall: boolean; share?: number; root?: number; peekValue?: number }

/** Camera walls the walker can be walked into: camera-class, near vertical, on the walk grid, in a fixed order. */
function wallFaces(grid: Grid): Face[] {
  const out: Face[] = [];
  const seen = new Set<WorldPoly>();
  for (const cell of grid.cells) {
    for (const atom of cell.atoms) {
      if (atom.object.kind !== 'collision') continue;
      for (const poly of atom.object.polys) {
        if (seen.has(poly) || !isCameraClassSurface(poly)) continue;
        seen.add(poly);
        const n = polygonNormal(poly.points);
        if (!n || Math.abs(n[1]) >= 0.3) continue;
        const h = Math.hypot(n[0], n[2]);
        let x = 0, y = 0, z = 0, minY = Infinity, maxY = -Infinity, k = 0;
        for (let i = 0; i < poly.points.length; i += 3) {
          x += poly.points[i]!; y += poly.points[i + 1]!; z += poly.points[i + 2]!; k++;
          minY = Math.min(minY, poly.points[i + 1]!); maxY = Math.max(maxY, poly.points[i + 1]!);
        }
        if (maxY - minY < 20) continue;                                     // a wall a standing camera meets, not a kerb
        out.push({ c: [x / k, y / k, z / k], n: [n[0] / h, 0, n[2] / h], minY, path: poly.path });
      }
    }
  }
  return out;
}

/** Walks a standing Walker into `f` from 12 u off its face; the stand where the mover stops it, or null. */
function walkIn(grid: Grid, polys: WorldPoly[], f: Face): Vec3 | null {
  const w = new Walker(grid);
  w.driver = new Traversal(grid, polys);
  const sx = f.c[0] + f.n[0] * 12, sz = f.c[2] + f.n[2] * 12;
  if (!w.place(sx, f.minY + probeLiftOf('stand') + 1, sz)) return null;
  if (Math.abs(w.state.y - f.minY) > 3) return null;                     // the start's floor is not the wall's foot
  w.state.yaw = (Math.atan2(f.n[0], f.n[2]) * 180) / Math.PI;           // forward = -(sin yaw, cos yaw) = -n
  for (let i = 0; i < 150; i++) w.tick({ forward: 1, right: 0, boost: false });
  const d = (w.state.x - f.c[0]) * f.n[0] + (w.state.z - f.c[2]) * f.n[2];
  if (!(d > 3 && d < 11) || w.airborne) return null;                     // it did not come to rest against this wall
  return [w.state.x, w.state.y, w.state.z];
}

/** Every pose the game allows at `stand`: each stance by its press, each yaw turned in place, each lean the side ray allows. */
function posesAt(grid: Grid, polys: WorldPoly[], stand: Vec3, face: string, refused: { stance: number; lean: number; releasing: number }): { pose: Pose; root: number; peekValue: number }[] {
  const out: { pose: Pose; root: number; peekValue: number }[] = [];
  for (const stance of ['stand', 'crouch', 'prone'] as const) {
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    if (!w.place(stand[0], stand[1] + probeLiftOf('stand'), stand[2])) continue;
    w.state.yaw = YAWS[0]!;
    if (stance !== 'stand') {
      w.changeStance(stance);
      for (let i = 0; i < 120; i++) w.tick(STILL);
      if (w.stance !== stance) { refused.stance++; continue; }
    }
    for (const yaw of YAWS) {
      t.lean(0);
      for (let i = 0; i < 20; i++) w.tick(STILL);
      // C110-2: the last lean released to rest before the unleaned pose (`easePeek` snaps to 0 within 1e-4: about 93
      // ticks from a full lean; 56 left about 0.0037, which chose the peek's collision filter for an "unleaned" pose)
      for (let i = 0; i < RELEASE_TICKS_MAX && t.peek() !== 0; i++) w.tick(STILL);
      w.state.yaw = yaw;
      for (let i = 0; i < 6; i++) w.tick(STILL);
      if (w.stance !== stance || w.airborne) continue;
      const [lo, hi] = pitchLimits(stance);
      const at = (peek: -1 | 0 | 1): void => {
        // C110-2: an unleaned pose is one whose lean has come to rest (`t.peek()` 0); one still releasing is counted apart
        if (peek === 0 && t.peek() !== 0) refused.releasing++;
        for (const pitch of [0, 30, -30].map((p) => Math.max(lo, Math.min(hi, p)))) {
          out.push({ pose: { stance, peek, feet: [w.state.x, w.state.y, w.state.z], yaw, pitch, face }, root: t.rootY() ?? rootY(w.posture), peekValue: t.peek() });
        }
      };
      at(0);
      if (stance === 'prone') continue;
      for (const side of [-1, 1] as const) {
        t.lean(side);
        for (let i = 0; i < 45; i++) w.tick(STILL);
        if (t.peeking() === side) at(side); else refused.lean++;
        t.lean(0);
        for (let i = 0; i < 30; i++) w.tick(STILL);
      }
    }
  }
  return out;
}

describe.skipIf(!ON)(`CAMERA C1 step 4: reachable poses whose near rectangle meets a camera face (${ON ? MAPS.join(', ') : 'S2U_C1_SWEEP=1 and SOCOM_DISC absent'})`, () => {
  for (const map of MAPS) {
    const file = `RUN/${map}.ZDB`;
    it.skipIf(!ON || !existsSync(resolve(DISC ?? '', file)))(`${map}: the table`, { timeout: 1_500_000 }, () => {
      const sim = simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC!, file))), file);
      const grid = groundGrid(sim.ground!), polys = groundPolygons(sim.ground!);
      const faces = wallFaces(grid);
      const stands: { at: Vec3; face: string }[] = [];
      const step = Math.max(1, Math.floor(faces.length / (STANDS * 4)));
      for (let i = 0; i < faces.length && stands.length < STANDS; i += step) {
        const at = walkIn(grid, polys, faces[i]!);
        if (!at || stands.some((s) => len(sub(s.at, at)) < 6)) continue;
        stands.push({ at, face: faces[i]!.path });
      }
      const refused = { stance: 0, lean: 0, releasing: 0 };
      const rows: Record<string, Row[]> = Object.fromEntries(ASPECTS.map(([k]) => [k, []]));
      let tried = 0, crossed = 0, notGame = 0;
      /** The poses whose near rectangle at the drawn camera's clip near (0.05 x m_near_plane, research 90 §10.4) meets a face. */
      const clipNear = 4 * CAMERA_CLIP_NEAR_SHARE_READING;
      const metAtClip: Record<string, number> = Object.fromEntries(ASPECTS.map(([k]) => [k, 0]));
      const crossedBy: Record<string, number> = Object.fromEntries(ASPECTS.map(([k]) => [k, 0]));
      const byStance: Record<string, { tried: number; met: Record<string, number>; shares: Record<string, number[]>; crossed: Record<string, number> }> = {};
      for (const s of stands) {
        for (const { pose, root, peekValue } of posesAt(grid, polys, s.at, s.face, refused)) {
          const accept = peekValue !== 0 ? isPeekCameraSurface : isCameraClassSurface;
          tried++;
          const key = `${pose.stance}${pose.peek ? (pose.peek > 0 ? ' peek R' : ' peek L') : ''}`;
          byStance[key] ??= { tried: 0, met: Object.fromEntries(ASPECTS.map(([k]) => [k, 0])), shares: Object.fromEntries(ASPECTS.map(([k]) => [k, [] as number[]])), crossed: Object.fromEntries(ASPECTS.map(([k]) => [k, 0])) };
          byStance[key]!.tried++;
          // the camera at each window aspect (it reads none since C1; a build whose drawn camera does, the shipped one, is
          // measured by the same code)
          for (const [k, aspect] of ASPECTS) {
            const cam = new PlayerCamera(grid);
            cam.peek = peekValue;
            cam.nearAspect = aspect;
            for (let i = 0; i < 3; i++) cam.tick(pose.feet, pose.yaw, pose.pitch, root);
            const v = cam.view(1);
            if (v.slid || v.eye.some((n, j) => n !== v.aim.eye[j]) || v.target.some((n, j) => n !== v.aim.target[j])) notGame++;
            // the look line through a face: the eye itself past a face from the target (per aspect: the shipped camera's
            // drawn eye depends on the window; C1's does not)
            if (lookCrosses(grid, v.eye, v.target, accept)) { crossedBy[k]!++; byStance[key]!.crossed[k]!++; if (k === 'game') crossed++; }
            const m = nearDepth(grid, v.eye, v.target, aspect, accept);
            if (nearDepth(grid, v.eye, v.target, aspect, accept, clipNear).depth > 0) metAtClip[k]!++;
            if (m.depth > 0) {
              const share = nearShare(grid, v.eye, v.target, aspect, accept);
              rows[k]!.push({ pose, depth: m.depth, hit: m.face, wall: m.wall, root, peekValue, share });
              byStance[key]!.met[k]!++;
              byStance[key]!.shares[k]!.push(share);
            }
          }
        }
      }
      const lines = [`C1-SWEEP ${map} (${mapRow(map)?.title ?? '?'}): ${faces.length} camera walls, ${stands.length} reachable stands (walked in), ${tried} poses tried`
        + ` (stance presses refused ${refused.stance}, leans refused ${refused.lean}); look line through a face (the eye past a face) ${ASPECTS.map(([k]) => `${k} ${crossedBy[k]}`).join(' / ')}; drawn camera not the game's: ${notGame}`];
      lines.push(`  at the drawn camera's clip near ${clipNear}: ${ASPECTS.map(([k]) => `${k} ${metAtClip[k]} (${((100 * metAtClip[k]!) / Math.max(1, tried)).toFixed(2)} %)`).join(' / ')} meet a face`);
      const table: Record<string, unknown> = { map, walls: faces.length, stands: stands.length, tried, crossed, crossedBy, refused, clipNear, metAtClip,
        byStance: Object.fromEntries(Object.entries(byStance).map(([key, b]) => [key, {
          tried: b.tried, met: b.met, crossed: b.crossed,
          // the shares of the near plane past the face where the check fires, in whole per cent: a histogram (101 bins) per aspect
          shareHist: Object.fromEntries(ASPECTS.map(([k]) => { const h = new Array<number>(101).fill(0); for (const x of b.shares[k]!) h[Math.round(100 * x)]!++; return [k, h]; })),
        }])), aspects: {} };
      for (const [k] of ASPECTS) {
        const r = rows[k]!.sort((a, b) => b.depth - a.depth);
        const worst = r.slice(0, 10);
        const walls = r.filter((w) => w.wall);
        // the share of the picture past a face, for the listed poses (and the worst prone one)
        const proneWorst = r.find((w) => w.pose.stance === 'prone');
        for (const w of [...r.slice(0, 10), ...walls.slice(0, 10), ...(proneWorst ? [proneWorst] : [])]) {
          if (w.share !== undefined) continue;
          const cam = new PlayerCamera(grid);
          cam.peek = w.peekValue ?? 0;
          for (let i = 0; i < 3; i++) cam.tick(w.pose.feet, w.pose.yaw, w.pose.pitch, w.root ?? rootY(w.pose.stance));
          const v = cam.view(1);
          w.share = nearShare(grid, v.eye, v.target, ASPECTS.find(([key]) => key === k)![1], (w.peekValue ?? 0) !== 0 ? isPeekCameraSurface : isCameraClassSurface);
        }
        const shareOf = (w: Row): string => (w.share !== undefined ? `, ${(100 * w.share).toFixed(0)} % of the near plane past it` : '');
        // depth bands: 1.2 u is the deepest the predicate reached on the original's own camera at Crossroads' arcade in
        // frames the capture shows no see-through (`cameraC1Calibration.devdisc.test.ts`, CAM-SEETHROUGH-r0004)
        const band = (rs: Row[]): string => BANDS.map((b) => `>${b} ${rs.filter((w) => w.depth > b).length}`).join(', ');
        lines.push(`  ${k} depth bands: any face ${band(r)}; wall-sized ${band(walls)}`);
        lines.push(`  ${k}: ${r.length} of ${tried} meet a face (${((100 * r.length) / Math.max(1, tried)).toFixed(1)} %), worst depth ${(r[0]?.depth ?? 0).toFixed(2)} u;`
          + ` a wall-sized face (20 u or more, near vertical) ${walls.length} (${((100 * walls.length) / Math.max(1, tried)).toFixed(1)} %), worst ${(walls[0]?.depth ?? 0).toFixed(2)} u`);
        for (const w of worst) lines.push(`    ${w.depth.toFixed(2)} u  ${w.pose.stance}${w.pose.peek ? ` peek ${w.pose.peek}` : ''} feet (${fmt(w.pose.feet)}) yaw ${w.pose.yaw} pitch ${w.pose.pitch.toFixed(1)}  face ${w.hit}${w.wall ? ' [wall]' : ''}${shareOf(w)}`);
        lines.push('    the ten worst on a wall-sized face:');
        for (const w of walls.slice(0, 10)) lines.push(`    ${w.depth.toFixed(2)} u  ${w.pose.stance}${w.pose.peek ? ` peek ${w.pose.peek}` : ''} feet (${fmt(w.pose.feet)}) yaw ${w.pose.yaw} pitch ${w.pose.pitch.toFixed(1)}  face ${w.hit}${shareOf(w)}`);
        if (proneWorst) lines.push(`    the worst prone: ${proneWorst.depth.toFixed(2)} u feet (${fmt(proneWorst.pose.feet)}) yaw ${proneWorst.pose.yaw} pitch ${proneWorst.pose.pitch.toFixed(1)}  face ${proneWorst.hit}${shareOf(proneWorst)}`);
        (table.aspects as Record<string, unknown>)[k] = {
          met: r.length, metWall: walls.length,
          bands: Object.fromEntries(BANDS.map((b) => [b, { any: r.filter((w) => w.depth > b).length, wall: walls.filter((w) => w.depth > b).length }])),
          worst: worst.map((w) => ({ ...w.pose, depth: +w.depth.toFixed(3), hit: w.hit, wall: w.wall, share: w.share })),
          worstWall: walls.slice(0, 10).map((w) => ({ ...w.pose, depth: +w.depth.toFixed(3), hit: w.hit, share: w.share })),
          worstProne: proneWorst ? { ...proneWorst.pose, depth: +proneWorst.depth.toFixed(3), hit: proneWorst.hit, share: proneWorst.share } : null,
        };
      }
      lines.push(`  by stance: ${Object.entries(byStance).map(([key, b]) => `${key} ${b.tried} tried, met ${ASPECTS.map(([k]) => `${k} ${b.met[k]}`).join(' / ')}`).join('; ')}`);
      // how much of the picture is past the face where it meets one: the median share of the near plane, and the poses
      // past a quarter and past a half of it, per stance and aspect
      const med = (xs: number[]): number => { const a = [...xs].sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)]! : 0; };
      for (const [key, b] of Object.entries(byStance)) {
        lines.push(`  share past the face, ${key}: ${ASPECTS.map(([k]) => `${k} median ${(100 * med(b.shares[k]!)).toFixed(0)} %, >25 % ${b.shares[k]!.filter((x) => x > 0.25).length}, >50 % ${b.shares[k]!.filter((x) => x > 0.5).length}`).join(' / ')}`);
      }
      table.shares = Object.fromEntries(Object.entries(byStance).map(([key, b]) => [key, Object.fromEntries(ASPECTS.map(([k]) => [k, {
        median: +med(b.shares[k]!).toFixed(3), over25: b.shares[k]!.filter((x) => x > 0.25).length, over50: b.shares[k]!.filter((x) => x > 0.5).length,
      }]))]));
      console.log(lines.join('\n'));
      const out = process.env.S2U_C1_SWEEP_OUT;
      if (out) {
        const prev = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) as unknown[] : [];
        writeFileSync(out, JSON.stringify([...prev.filter((p) => (p as { map?: string }).map !== map), table], null, 1));
      }
      expect(stands.length, 'reachable stands found').toBeGreaterThan(0);
      expect(refused.releasing, 'C110-2: every unleaned pose sampled with its lean at rest (peek 0), none still releasing').toBe(0);
      if (process.env.S2U_C1_SWEEP_SHIPPED !== '1') expect(notGame, 'C1: the drawn camera is the game\'s at every pose').toBe(0);
    });
  }
});
