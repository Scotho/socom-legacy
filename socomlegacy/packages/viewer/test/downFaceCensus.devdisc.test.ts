// @vitest-environment node
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import {
  aiCellCentre, aiCellY, aiMapsFromZdb, isLiquidSurface, planeHeightAt, probeGround, PROBE_LIFT, surfaceWord, SURFACE_GROUND, SURFACE_SKIP,
  type AiMaps, type CollisionObject, type Grid, type WorldPoly,
} from '@s2u/scene';
import { probeLiftOf } from '../src/mover';
import { loadSimMap } from '../src/simMap';
import { factsOf, firstHitRule, footprintArea, lineCrosses, probeGroundRule, PROBE_RULE_NOW, samplesInside, selectFloorRule, type RuleHit, type Sides } from './helpers/downProbeRules';

/**
 * MP61-SLIDE-FALL: THE CENSUS of down-facing ground (research 281 s8; simulation track, guarded). A MEASUREMENT of the
 * port's hulls under two rules written out in `./helpers/downProbeRules` -- `'two'`, the port's down probe as it stood
 * at bd3d3baf17 (every normal turned up: the BEFORE), and `'one'`, the reading's (only a polygon whose OWN normal
 * points up: the port's rule since the fix). Its counts are the two rules' own, so they did not move when `probeGround`
 * was changed; it asserts each map's row as recorded below and prints the table. And it holds THE AFTER-STATE of the
 * fix on every map: `probeGround` is the one-sided rule at every column asked and returns no down-wound face as
 * ground; every spawn and respawn slot stands on the floor it stood on before; the AI cells whose pick moved are
 * counted by the way they moved. A dev-disc test: every `RUN/M*.ZDB` of `SOCOM_DISC` (the 22 online maps and the
 * 12 campaign ones) through `loadSimMap`, so r0004's collision patch is applied as in play; a map the disc does not hold
 * is skipped and said.
 *
 * Per map, over the ground-class polygons (`isGroundSurface`: bit 0, bit 18 clear) that are not vertical (|n_y| at or
 * over 1e-6, the probe's own floor):
 * - **down**: those whose OWN normal's y is under 0 -- what `'one'` never meets from above.
 * - **returned**: of them, those `'two'` returns as its model's first hit at one sample column or more (not hidden by
 *   an earlier polygon of their own model at every sample; `samplesInside`: the centroid, the vertices and the edges'
 *   middles pulled in). A switched-off owner's faces are asked too.
 * - **stood**: of them, those that are then the PICK (`selectFloor`) of a body with its feet at the face's own height,
 *   among the candidates of every model active as the map opens -- prone (the probe's lift 2.168, the least hidden)
 *   and standing (11.48).
 * Each is counted in three buckets by the turned-up n_y: (i) at or over cos `max_slope` 0.6428 -- a floor a body
 * STANDS on; (ii) 0.1 to 0.6428 -- slide ground; (iii) under 0.1 -- near-vertical (MP61's patch face 0x2e0b80 is one).
 * For bucket (i)'s stood faces:
 * - **after**: what `'one'` picks for the same body at the same columns -- `twin` (the same height within 0.01: a
 *   coincident face wound up), `near` (within 1), `rise` (higher), `drop` (lower by over 1) or `none` (no floor: the
 *   body falls out), the worst sample deciding;
 * - **kind**: whose face it is -- the map's own hull as the disc has it, a node r0004's patch adds (`r0004@` in its
 *   path), or a clutter instance's (`clutter/`).
 * - **seat** (the clutter ones): where the face sits in its own prop (the instance, every node of it) at that column --
 *   `under` (the prop has a face over it there: an underside or an inner face), `top` (none over it and one under it:
 *   the prop's highest face there, wound down) or `lone` (no other face of the prop at that column: a sheet seen from
 *   below).
 * And over all three buckets, how many RETURNED down faces are the disc's own hull's: none, on any map (asserted).
 * Beside them, the WATER line's polygons (`probeWater`'s own set: liquid, bit 0, bit 18 clear), which the fix does not
 * touch: how many there are and how many have an own normal pointing down -- none, on any map (asserted), so the water
 * line's taking either winding parts from the original's one-sided record nowhere on the disc.
 * And THE ADAPTATION's reach (`scene/src/probe.ts` `GRAPHLESS_OWNER_SIDES_ADAPTATION`: an owner the port made without a
 * node stays two-sided): every collider of the map, by whose it is, and how many carry no node's flag word -- none, on
 * any map (asserted), so the adaptation changes nothing the game's own hulls do.
 *
 * And the disc's own evidence of where bodies are: every stored cell of `AIMAPS.MPS` (the original's AI grid; its
 * height `aiCellY`), a standing body at its centre -- how many cells have a floor under `'two'`, how many of those
 * picks are down faces, how many picks MOVE under `'one'` (by over 0.01, or to none), and, of the moved, how many have
 * `'one'`'s pick within `AI_NEAR` (0.5) of the CELL's OWN HEIGHT and how many `'two'`'s: which rule the original's own
 * grid sits on where the two part. And every spawn and respawn slot (`SimMap.slots`, `respawns`) -- how many find
 * another floor under `'one'`, by the slot's own pick (`aimaps.ts` `slotFloor`: from the cell's height + 1, inside its
 * sub-map's range) or by a standing body's at the slot.
 *
 * And at every pick that MOVES between the two rules (a stood down face's sample columns, an AI cell's standing pick):
 * the region word of the polygon stood on before and after (`Words`; the fix's review, F2), which the walker's layer
 * mask and the page's region cull read -- counted per map against `RECORDED_WORDS`, each changed pair printed.
 *
 * Beside the census, at every column it asks (the samples, the AI cells, the slots): `probeGround` itself against each
 * rule. The rule the port follows now (`PROBE_RULE_NOW`, `'one'`) must agree at every one, and no candidate
 * `probeGround` returns there may be a face whose own normal points down. At bd3d3baf17 it agreed with `'two'` at all
 * 1,201,817 columns (the census's first record), which is what makes `'two'` the measured BEFORE and not only a copy.
 * The slots are held twice: under the two rules (none finds another polygon), and as the map loads them now -- each
 * slot's own floor (`SpawnSlot.position`'s y, picked by `aimaps.ts` `slotFloor` through `probeGround`) is the height
 * `'two'` picks for it.
 *
 * `DOWN_FACE_MAPS` (a comma list) limits the maps; `DOWN_FACE_OUT=<file>` writes every listed face as JSON;
 * `DOWN_FACE_MOVED=<n>` prints a map's first n moved AI cells (12); `DOWN_FACE_RECORD=1` prints the rows in
 * `RECORDED`'s form and does not compare them.
 * Run (from redotcom): `npx vitest run packages/viewer/test/downFaceCensus.devdisc.test.ts`.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const ON_DISC = RUN && existsSync(RUN) ? readdirSync(RUN).filter((f) => /^MP?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase()) : [];
const WANT = process.env.DOWN_FACE_MAPS ? process.env.DOWN_FACE_MAPS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) : null;
const RECORDING = process.env.DOWN_FACE_RECORD === '1';
const MOVED_SHOWN = Number(process.env.DOWN_FACE_MOVED) > 0 ? Number(process.env.DOWN_FACE_MOVED) : 12;
/** A pick this near an AI cell's own height (`aiCellY`, in 1024ths of its sub-map's range) is the floor the cell is on. */
const AI_NEAR = 0.5;

/** cos `max_slope` (50 degrees, `SEAL_TUNING.maxSlopeDeg`; the mover's `MAX_SLOPE_COS`): at or over it a body stands. */
const STAND_NY = 0.6428;
const NEAR_VERTICAL_NY = 0.1;
const LIFT_PRONE = probeLiftOf('prone'), LIFT_STAND = probeLiftOf('stand');
const bucketOf = (ny: number): 0 | 1 | 2 => ny >= STAND_NY ? 0 : ny >= NEAR_VERTICAL_NY ? 1 : 2;

type Three = [number, number, number];
type After = 'twin' | 'near' | 'rise' | 'drop' | 'none';
const AFTER_ORDER: After[] = ['twin', 'near', 'rise', 'drop', 'none'];
type Kind = 'hull' | 'patch' | 'clutter';
const KIND_ORDER: Kind[] = ['hull', 'patch', 'clutter'];
const kindOf = (path: string): Kind => path.startsWith('clutter/') ? 'clutter' : path.includes('r0004@') ? 'patch' : 'hull';
type Seat = 'under' | 'top' | 'lone';
const SEAT_ORDER: Seat[] = ['under', 'top', 'lone'];
/** A clutter instance's key, every node of it: `clutter/<model>#<n>`; any other owner is its own. */
const instanceOf = (path: string): string => path.startsWith('clutter/') ? path.split('/').slice(0, 2).join('/') : path;
/** Where `face` sits among the other faces of its prop at the column (x, z): how many lie over it and under it there. */
function seatOf(prop: readonly CollisionObject[], face: WorldPoly, x: number, y: number, z: number): { seat: Seat; over: number; under: number } {
  let over = 0, under = 0;
  for (const object of prop) {
    for (const poly of object.polys) {
      const own = factsOf(poly).own;
      if (poly === face || own === null || Math.abs(own[1]) < 1e-6 || !lineCrosses(poly.points, x, z)) continue;
      const at = planeHeightAt(poly.points, x, z);
      if (at === null) continue;
      if (at > y + 0.01) over++;
      else if (at < y - 0.01) under++;
    }
  }
  return { seat: over > 0 ? 'under' : under > 0 ? 'top' : 'lone', over, under };
}
interface Row {
  ground: number; down: Three; returned: Three; stoodProne: Three; stoodStand: Three;
  /** Bucket (i)'s stood faces by what `'one'` picks there: twin, near, rise, drop, none. */
  after: [number, number, number, number, number];
  /** Bucket (i)'s stood faces by whose they are: the disc's hull, r0004's patch, clutter. */
  kind: Three;
  /** Bucket (i)'s stood CLUTTER faces by their seat in the prop: under, top, lone. */
  seat: Three;
  /** Down faces in owners switched off as the map opens (counted in the columns above all the same). */
  off: number;
  /** Returned down faces, any bucket, that belong to the map's own hull as the disc has it. */
  hullReturned: number;
  /** The water line's polygons (`probeWater`'s set), and those of them whose own normal points down. */
  water: number; waterDown: number;
  /** The map's colliders (every collision object `probeGround` can meet) by whose they are: hull, patch, clutter. */
  colliders: Three;
  /** Of them, those whose owner carries no node's flag word (`GRAPHLESS_OWNER_SIDES_ADAPTATION`'s owners): none. */
  graphless: number;
  aiCells: number; aiFloor: number; aiOnDown: number; aiMoved: number;
  /** Of the moved cells: those whose own height is within `AI_NEAR` of `'one'`'s pick, and of `'two'`'s. */
  aiNearOne: number; aiNearTwo: number;
  /** Of the moved cells: those whose pick under `'one'` is lower than under `'two'` (or none), and those whose is higher. */
  aiLower: number; aiHigher: number;
  slots: number; slotsMoved: number;
}
const flat = (r: Row): number[] => [
  r.ground, ...r.down, ...r.returned, ...r.stoodProne, ...r.stoodStand, ...r.after, ...r.kind, ...r.seat, r.off, r.hullReturned, r.water, r.waterDown, ...r.colliders, r.graphless, r.aiCells, r.aiFloor, r.aiOnDown, r.aiMoved, r.aiNearOne, r.aiNearTwo, r.aiLower, r.aiHigher, r.slots, r.slotsMoved,
];

interface Listed {
  map: string; path: string; model: string; kind: Kind; at: [number, number, number]; ny: number; area: number; after: After; delta: number | null; aiCells: number; off: boolean;
  /** A clutter face's seat in its prop at `at`, and how many of the prop's other faces lie over and under it there. */
  seat: Seat | null; over: number; under: number;
}

/** What `'one'` picks for a body that `'two'` stands on a face at a column, its feet at `y`, the probe's lift `lift`. */
function afterOf(hitsOne: readonly RuleHit[], y: number, lift: number): { after: After; delta: number | null } {
  const pick = selectFloorRule(hitsOne, y + lift, y);
  if (pick === null) return { after: 'none', delta: null };
  const delta = pick.y - y;
  if (Math.abs(delta) <= 0.01) return { after: 'twin', delta };
  if (Math.abs(delta) <= 1) return { after: 'near', delta };
  return { after: delta > 0 ? 'rise' : 'drop', delta };
}

/** How many columns `probeGround` disagrees with each rule at: the same polygons at the same heights, or not. */
class Agreement {
  columns = 0;
  off: Record<Sides, number> = { two: 0, one: 0 };
  first: Record<Sides, string | null> = { two: null, one: null };
  /** The columns at which `probeGround` returns a face whose own normal points down, and the first of them. */
  down = 0;
  firstDown: string | null = null;
  /** The slots whose floor as the map loads it is not the height `'two'` picks for the slot, and each of them. */
  slotsOff: string[] = [];
  ask(stem: string, grid: Grid, x: number, z: number, two: readonly RuleHit[], one: readonly RuleHit[] | null): void {
    this.columns++;
    const lib = probeGround(grid, x, z);
    const back = lib.find((h) => (factsOf(h.poly).own?.[1] ?? 0) < 0);
    if (back) {
      this.down++;
      this.firstDown ??= `${stem} (${x.toFixed(2)}, ${z.toFixed(2)}): ${back.owner.path} at ${back.y.toFixed(2)}`;
    }
    for (const sides of ['two', 'one'] as const) {
      const rule = sides === 'two' ? two : one ?? two;     // `one` null: no down face among the candidates, the rules agree
      const same = lib.length === rule.length && lib.every((h) => rule.some((r) => r.poly === h.poly && r.y === h.y));
      if (same) continue;
      this.off[sides]++;
      this.first[sides] ??= `${stem} (${x.toFixed(2)}, ${z.toFixed(2)}): probeGround ${lib.map((h) => h.y.toFixed(2)).join(', ') || 'nothing'} against ${rule.map((h) => h.y.toFixed(2)).join(', ') || 'nothing'}`;
    }
  }
}

/**
 * The region words at the moved picks (the fix's review, F2: the controller's bar "the region gate's floor words unmoved",
 * R2558 (1), never measured until this). A region word is the first word of the stood-on polygon's params
 * (`WorldPoly.region`, `GetRegion`); the walker's next record masks its layers with it (`regionMask`, LATER 1005) and the
 * page's region cull writes it (`../src/regionCull.ts`: the shown body's floor `viewFloor`, each body's zone `step`). A
 * pick MOVES when the polygon a body stands on under `'one'` is not the one under `'two'` (or there is none): at each
 * stood down face's sample columns, prone and standing (every bucket), and at each AI cell's standing pick. Each pick
 * whose word changes is kept by its pair of owners and words.
 */
class Words {
  /** Picks that move to another polygon or to none; of them, those whose region word changes. */
  picks = 0;
  changed = 0;
  /** The changed ones by `<from> <owner> <word> -> <owner> <word>`: how many, and the first column. */
  groups = new Map<string, { n: number; at: [number, number, number] }>();
  add(from: 'face' | 'ai', at: [number, number, number], two: RuleHit, one: RuleHit | null): void {
    if (one !== null && one.poly === two.poly) return;
    this.picks++;
    const a = two.poly.region >>> 0, b = one === null ? null : one.poly.region >>> 0;
    if (a === b) return;
    this.changed++;
    const hex = (w: number | null): string => (w === null ? 'no floor' : `0x${w.toString(16)}`);
    const key = `${from} ${two.owner.path} ${hex(a)} -> ${one?.owner.path ?? 'none'} ${hex(b)}`;
    const g = this.groups.get(key);
    if (g) g.n++; else this.groups.set(key, { n: 1, at });
  }
}

async function census(stem: string): Promise<{ row: Row; listed: Listed[]; notes: string[]; agreement: Agreement; words: Words; mapWords: Set<number> }> {
  const source = new FsAssetSource(DISC), path = `RUN/${stem}.ZDB`;
  const map = await loadSimMap(source, path);
  const grid = map.grid, notes: string[] = [], agreement = new Agreement(), words = new Words(), mapWords = new Set<number>();
  const row: Row = {
    ground: 0, down: [0, 0, 0], returned: [0, 0, 0], stoodProne: [0, 0, 0], stoodStand: [0, 0, 0], after: [0, 0, 0, 0, 0], kind: [0, 0, 0], seat: [0, 0, 0], off: 0, hullReturned: 0, water: 0, waterDown: 0, colliders: [0, 0, 0], graphless: 0,
    aiCells: 0, aiFloor: 0, aiOnDown: 0, aiMoved: 0, aiNearOne: 0, aiNearTwo: 0, aiLower: 0, aiHigher: 0, slots: 0, slotsMoved: 0,
  };
  const listed = new Map<WorldPoly, Listed>();
  const steep = new Map<string, [number, number]>();     // buckets (ii) and (iii)'s returned faces, by whose they are
  const graphless: string[] = [];                         // the owners with no node's flag word: none on the disc
  const props = new Map<string, CollisionObject[]>();
  for (const object of grid.objects) {
    if (object.kind !== 'collision') continue;
    const key = instanceOf(object.owner.path);
    props.set(key, [...(props.get(key) ?? []), object]);
  }
  for (const object of grid.objects) {
    if (object.kind !== 'collision') continue;
    const off = object.owner.flags !== undefined && (object.owner.flags & 1) === 0;
    row.colliders[KIND_ORDER.indexOf(kindOf(object.owner.path))]!++;
    if (object.owner.flags === undefined) { row.graphless++; graphless.push(object.owner.path); }
    for (const poly of object.polys) {
      const f = factsOf(poly);
      if (f.own !== null && Math.abs(f.own[1]) >= 1e-6 && isLiquidSurface(poly) && (surfaceWord(poly) & (SURFACE_GROUND | SURFACE_SKIP)) === SURFACE_GROUND) {
        row.water++;
        if (f.own[1] < 0) row.waterDown++;
      }
      if (!f.ground || f.own === null || Math.abs(f.own[1]) < 1e-6) continue;
      row.ground++;
      mapWords.add(poly.region >>> 0);
      if (f.own[1] > 0) continue;
      const b = bucketOf(-f.own[1]);
      row.down[b]++;
      if (off) row.off++;
      let returned = false, prone = false, stand = false, worst: { after: After; delta: number | null } | null = null, at: [number, number, number] | null = null;
      for (const [x, z] of samplesInside(poly.points)) {
        agreement.ask(stem, grid, x, z, probeGroundRule(grid, x, z, 'two'), probeGroundRule(grid, x, z, 'one'));
        const own = firstHitRule(object, x, z, 'two');
        if (own === null || own.poly !== poly) continue;
        returned = true;
        const two = probeGroundRule(grid, x, z, 'two', undefined, object);
        const one = b === 0 ? probeGroundRule(grid, x, z, 'one', undefined, object) : [];
        const oneAll = b === 0 ? one : probeGroundRule(grid, x, z, 'one', undefined, object);
        for (const lift of [LIFT_PRONE, LIFT_STAND]) {
          const stood = selectFloorRule(two, own.y + lift, own.y);
          if (stood?.poly !== poly) continue;
          words.add('face', [x, own.y, z], stood, selectFloorRule(oneAll, own.y + lift, own.y));
          if (lift === LIFT_PRONE) prone = true; else stand = true;
          if (b !== 0) continue;
          const a = afterOf(one, own.y, lift);
          if (worst === null || AFTER_ORDER.indexOf(a.after) > AFTER_ORDER.indexOf(worst.after)
            || (a.after === worst.after && a.delta !== null && worst.delta !== null && Math.abs(a.delta) > Math.abs(worst.delta))) {
            worst = a; at = [x, own.y, z];
          }
        }
      }
      if (returned) row.returned[b]++;
      if (returned && kindOf(object.owner.path) === 'hull') row.hullReturned++;
      if (returned && b !== 0) {
        const kind = kindOf(object.owner.path), key = `${kind} ${kind === 'clutter' ? object.owner.modelName : object.owner.path}`;
        const n = steep.get(key) ?? [0, 0];
        n[b - 1]!++;
        steep.set(key, n);
      }
      if (prone) row.stoodProne[b]++;
      if (stand) row.stoodStand[b]++;
      if (b === 0 && worst !== null && at !== null) {
        const kind = kindOf(object.owner.path);
        row.after[AFTER_ORDER.indexOf(worst.after)]!++;
        row.kind[KIND_ORDER.indexOf(kind)]!++;
        const sat = kind === 'clutter' ? seatOf(props.get(instanceOf(object.owner.path)) ?? [], poly, at[0], at[1], at[2]) : null;
        if (sat) row.seat[SEAT_ORDER.indexOf(sat.seat)]!++;
        listed.set(poly, {
          map: stem, path: object.owner.path, model: object.owner.modelName, kind, at, ny: -f.own[1], area: footprintArea(poly.points), after: worst.after, delta: worst.delta, aiCells: 0, off,
          seat: sat?.seat ?? null, over: sat?.over ?? 0, under: sat?.under ?? 0,
        });
      }
    }
  }
  if (graphless.length) notes.push(`colliders whose owner carries no node's flags (first 8 of ${graphless.length}): ${graphless.slice(0, 8).join('; ')}`);
  if (steep.size) notes.push(`slide ground returned, (ii)/(iii) by whose: ${[...steep.entries()].sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]).map(([k, n]) => `${k} ${n[0]}/${n[1]}`).join('; ')}`);
  // The disc's AI grid: a standing body at every stored cell's centre and height.
  let ai: AiMaps | null = null;
  try {
    ai = aiMapsFromZdb(await source.read(path));
  } catch (e) {
    notes.push(`AIMAPS.MPS: ${e instanceof Error ? e.message : String(e)} -- no AI cells asked`);
  }
  const moved: string[] = [];
  for (const sub of ai?.maps ?? []) {
    for (let cz = 0; cz < sub.rows.length; cz++) {
      const r = sub.rows[cz]!;
      for (let cx = r.x0; cx < r.x1; cx++) {
        const y = aiCellY(sub, sub.cells[r.first + cx - r.x0]!), [x, z] = aiCellCentre(sub, cx, cz);
        row.aiCells++;
        const hits = probeGroundRule(grid, x, z, 'two');
        // With no down face among the candidates each model's first hit is the same under both rules: nothing moves.
        const hitsOne = hits.some((h) => h.own[1] < 0) ? probeGroundRule(grid, x, z, 'one') : null;
        agreement.ask(stem, grid, x, z, hits, hitsOne);
        const two = selectFloorRule(hits, y + LIFT_STAND, y);
        if (two === null) continue;
        row.aiFloor++;
        if (two.own[1] < 0) {
          row.aiOnDown++;
          const hit = listed.get(two.poly);
          if (hit) hit.aiCells++;
        }
        if (hitsOne === null) continue;
        const one = selectFloorRule(hitsOne, y + LIFT_STAND, y);
        words.add('ai', [x, y, z], two, one);
        if (one !== null && Math.abs(one.y - two.y) <= 0.01) continue;
        row.aiMoved++;
        if (one !== null && Math.abs(one.y - y) <= AI_NEAR) row.aiNearOne++;
        if (Math.abs(two.y - y) <= AI_NEAR) row.aiNearTwo++;
        if (one === null || one.y < two.y) row.aiLower++; else row.aiHigher++;
        if (moved.length < MOVED_SHOWN) moved.push(`${sub.name} cell y ${y.toFixed(2)} at (${x.toFixed(1)}, ${z.toFixed(1)}): ${two.y.toFixed(2)} ${two.owner.path} own n_y ${two.own[1].toFixed(3)} -> ${one === null ? 'none' : `${one.y.toFixed(2)} ${one.owner.path}`} (${one === null ? 'no floor' : one.y < two.y ? `${(two.y - one.y).toFixed(2)} LOWER` : `${(one.y - two.y).toFixed(2)} HIGHER`})`);
      }
    }
  }
  if (moved.length) notes.push(`AI cells whose pick moves (first ${moved.length} of ${row.aiMoved}): ${moved.join('; ')}`);
  // Every spawn and respawn slot: its own pick (`aimaps.ts` `slotFloor`) and a standing body's at the slot.
  const slotMoved: string[] = [];
  for (const [name, slots] of [['slot', map.slots], ['respawn', map.respawns]] as const) {
    for (const slot of slots) {
      row.slots++;
      const [x, y, z] = slot.position, sub = ai?.maps[slot.loc.map];
      const two = probeGroundRule(grid, x, z, 'two'), one = two.some((h) => h.own[1] < 0) ? probeGroundRule(grid, x, z, 'one') : null;
      agreement.ask(stem, grid, x, z, two, one);
      const own = (hits: readonly RuleHit[]): RuleHit | null => {
        if (!sub || slot.cellY === null || slot.cellY === undefined) return selectFloorRule(hits, y + PROBE_LIFT, Number.POSITIVE_INFINITY);
        const inside = hits.filter((h) => h.y >= sub.min[1] - 1 && h.y <= sub.max[1] + 1);
        return selectFloorRule(inside.length > 0 ? inside : hits, slot.cellY + 1 + PROBE_LIFT, Number.POSITIVE_INFINITY);
      };
      // As the map loads it now (`placeSpawnSlots` through `probeGround`): the floor `'two'` picked for it before.
      const before = own(two);
      if (slot.onFloor !== (before !== null) || (before !== null && Math.abs(before.y - y) > 1e-6)) {
        agreement.slotsOff.push(`${name} side ${slot.side} #${slot.index} at (${x.toFixed(1)}, ${z.toFixed(1)}): loaded at ${y.toFixed(3)}${slot.onFloor ? '' : ' (no floor)'}, before ${before?.y.toFixed(3) ?? 'none'}`);
      }
      if (one === null) continue;
      const differ = (a: RuleHit | null, b: RuleHit | null): boolean => (a === null) !== (b === null) || (a !== null && b !== null && a.poly !== b.poly);
      const ownTwo = own(two), ownOne = own(one), bodyTwo = selectFloorRule(two, y + LIFT_STAND, y), bodyOne = selectFloorRule(one, y + LIFT_STAND, y);
      if (!differ(ownTwo, ownOne) && !differ(bodyTwo, bodyOne)) continue;
      row.slotsMoved++;
      slotMoved.push(`${name} side ${slot.side} #${slot.index} at (${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}): its pick ${ownTwo?.y.toFixed(2) ?? 'none'} -> ${ownOne?.y.toFixed(2) ?? 'none'}, a standing body's ${bodyTwo?.y.toFixed(2) ?? 'none'} -> ${bodyOne?.y.toFixed(2) ?? 'none'}`);
    }
  }
  if (slotMoved.length) notes.push(`slots that find another floor: ${slotMoved.join('; ')}`);
  return { row, listed: [...listed.values()], notes, agreement, words, mapWords };
}

/**
 * The rows as recorded on the dev disc at bd3d3baf17 (2026-12-14), `flat(row)`: ground; down i, ii, iii; returned i, ii,
 * iii; stood prone i, ii, iii; stood standing i, ii, iii; bucket (i) after twin, near, rise, drop, none; bucket (i) kind
 * hull, patch, clutter; bucket (i) clutter seat under, top, lone; off; returned faces of the disc's own hull; the water
 * line's polygons, of them wound down; the colliders hull, patch, clutter, of them with no node's flags; AI cells, with a floor, on a down face, moved, of the
 * moved near `'one'`'s pick, near `'two'`'s, of the moved lower under `'one'`, higher; slots, moved.
 */
const RECORDED: Record<string, number[]> = {
  M51: [9254, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 34, 0, 420, 0, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M52: [3962, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 43, 0, 973, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M53: [6450, 94, 87, 32, 34, 61, 28, 31, 61, 28, 31, 60, 27, 0, 0, 0, 31, 0, 0, 0, 31, 26, 2, 3, 0, 0, 0, 0, 525, 0, 192, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M61: [3856, 0, 114, 38, 0, 76, 0, 0, 76, 0, 0, 76, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 601, 0, 19, 0, 39111, 23082, 1, 1, 1, 0, 1, 0, 0, 0],
  M62: [10602, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 744, 0, 666, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M63: [3991, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 928, 0, 0, 0, 75059, 38186, 0, 0, 0, 0, 0, 0, 0, 0],
  M71: [7786, 141, 201, 106, 67, 158, 56, 47, 157, 56, 35, 157, 56, 0, 7, 16, 23, 1, 0, 0, 47, 36, 1, 10, 0, 0, 5, 0, 620, 0, 118, 0, 34965, 22913, 56, 59, 51, 1, 1, 58, 0, 0],
  M72: [6841, 533, 346, 249, 391, 194, 80, 340, 194, 80, 210, 176, 79, 0, 0, 31, 300, 9, 0, 0, 340, 297, 6, 37, 0, 0, 1, 0, 360, 0, 216, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M73: [7491, 380, 267, 219, 285, 171, 125, 271, 170, 125, 233, 166, 124, 0, 38, 17, 216, 0, 0, 0, 271, 77, 1, 193, 0, 0, 0, 0, 489, 1, 213, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M81: [7439, 5, 2, 35, 0, 1, 11, 0, 1, 11, 0, 1, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 959, 0, 150, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  M82: [6207, 154, 34, 59, 69, 13, 53, 58, 13, 53, 58, 13, 53, 0, 0, 16, 42, 0, 0, 0, 58, 34, 0, 24, 0, 0, 0, 0, 912, 0, 863, 0, 71900, 63222, 24, 28, 6, 0, 2, 26, 0, 0],
  M83: [2087, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 904, 0, 44, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  MP1: [5097, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 276, 5, 145, 0, 30437, 28816, 12, 12, 12, 0, 12, 0, 96, 0],
  MP2: [939, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 338, 1, 0, 0, 15822, 9288, 0, 0, 0, 0, 0, 0, 572, 0],
  MP5: [4540, 0, 45, 93, 0, 35, 63, 0, 35, 63, 0, 35, 63, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 198, 1, 39, 0, 26374, 18346, 4, 4, 3, 0, 4, 0, 433, 0],
  MP6: [3409, 0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 507, 5, 0, 0, 13547, 12430, 0, 0, 0, 0, 0, 0, 96, 0],
  MP7: [6167, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 61, 0, 308, 0, 0, 0, 22420, 16913, 0, 0, 0, 0, 0, 0, 96, 0],
  MP8: [5812, 0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 295, 3, 0, 0, 122293, 15253, 0, 0, 0, 0, 0, 0, 722, 0],
  MP9: [10639, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 350, 4, 0, 0, 21814, 19302, 0, 0, 0, 0, 0, 0, 96, 0],
  MP10: [8654, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 255, 1, 3, 0, 33727, 30186, 0, 0, 0, 0, 0, 0, 96, 0],
  MP11: [2254, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 153, 7, 0, 0, 41732, 31622, 0, 0, 0, 0, 0, 0, 96, 0],
  // RUINS-TERRACE-WEDGE (the owner's departure, HUMAN_TASKS H543, `scene/src/ruinsTerraceWedge.ts`; research 462 s3-s4):
  // ground + 1, the one level ground-class face the room's hull adds on the terrace over the wedge. It is wound up, so
  // no down-face column moves, and no AI cell's or spawn slot's pick does (the rest of the row is the disc's as recorded).
  MP12: [3817 + 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 127, 0, 239, 3, 0, 0, 28801, 24937, 0, 0, 0, 0, 0, 0, 96, 0],
  MP51: [3764, 0, 0, 3, 0, 0, 3, 0, 0, 3, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 436, 9, 0, 0, 18607, 12648, 0, 0, 0, 0, 0, 0, 393, 0],
  MP52: [1398, 0, 0, 2, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30, 0, 510, 2, 0, 0, 99743, 41700, 0, 0, 0, 0, 0, 0, 96, 0],
  MP53: [4813, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 74, 0, 178, 0, 0, 0, 81189, 70456, 0, 0, 0, 0, 0, 0, 96, 0],
  MP61: [2973, 11, 141, 131, 8, 71, 20, 8, 71, 20, 8, 70, 20, 0, 0, 0, 8, 0, 0, 0, 8, 0, 0, 8, 0, 0, 11, 0, 228, 29, 82, 0, 16177, 13801, 0, 0, 0, 0, 0, 0, 96, 0],
  MP62: [4230, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 543, 0, 341, 4, 0, 0, 57917, 51163, 0, 0, 0, 0, 0, 0, 96, 0],
  MP64: [9557, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 663, 0, 493, 1, 0, 0, 40846, 21725, 0, 0, 0, 0, 0, 0, 476, 0],
  MP71: [4752, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 325, 1, 0, 0, 40384, 36062, 0, 0, 0, 0, 0, 0, 96, 0],
  MP72: [2576, 17, 0, 3, 4, 0, 3, 4, 0, 3, 4, 0, 1, 0, 0, 0, 3, 1, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 564, 12, 0, 0, 28674, 24426, 1, 1, 1, 0, 1, 0, 96, 0],
  MP73: [10312, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 588, 2, 0, 0, 47965, 39711, 0, 0, 0, 0, 0, 0, 96, 0],
  MP81: [1061, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 442, 1, 0, 0, 31910, 26641, 0, 0, 0, 0, 0, 0, 459, 0],
  MP82: [11626, 10, 3, 3, 10, 0, 2, 10, 0, 2, 10, 0, 2, 0, 0, 0, 10, 0, 0, 0, 10, 10, 0, 0, 0, 0, 0, 0, 365, 7, 149, 0, 74795, 59025, 1, 1, 1, 0, 0, 1, 96, 0],
  MP83: [8013, 7, 0, 1, 7, 0, 0, 6, 0, 0, 5, 0, 0, 0, 0, 0, 6, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 837, 3, 0, 0, 50981, 42559, 3, 3, 1, 0, 3, 0, 96, 0],
};

/**
 * The region words at the moved picks (`Words`; the fix's review, F2), as measured on the dev disc at eaa980b77e
 * (2026-12-14): [picks that move to another polygon or to none, of them those whose region word changes]. Online, a word
 * a body can stand on changes on two maps only: MP61 (813, every one from word 0 -- r0004's patch faces 0x2e0b80,
 * 0x2df210, 0x2e3680 and 0x2e2d20, the clutter lamps, palm trunks and barrels -- to the disc's floors under them, words
 * 0xe, 0x1e, 0x78, 0x7c, 0x7e and 0xf8) and MP52 (12, patch face 0x2ea910's 0 to `g1065_21`'s 0x4da). MP51's 12 and
 * MP72's 4 go from 0 to no floor, which the walker's mask and the region cull take as they take 0; every other online map
 * stands its bodies on word 0 alone. No online AI cell's pick changes its word; seven campaign cells' do. Where a word
 * changes, the page's region cull reads the new one for a body standing there (`../src/regionCull.ts`): the
 * original's, its one-sided pick standing the body on that floor (research 281 s8).
 */
const RECORDED_WORDS: Record<string, [number, number]> = {
  M51: [0, 0],
  M52: [18, 0],
  M53: [1667, 1102],
  M61: [769, 519],
  M62: [0, 0],
  M63: [0, 0],
  M71: [3974, 1430],
  M72: [6866, 3163],
  M73: [7501, 4589],
  M81: [201, 47],
  M82: [2038, 1080],
  M83: [0, 0],
  MP1: [21, 0],
  MP2: [0, 0],
  MP5: [563, 0],
  MP6: [29, 0],
  MP7: [0, 0],
  MP8: [32, 0],
  MP9: [0, 0],
  MP10: [0, 0],
  MP11: [0, 0],
  MP12: [0, 0],
  MP51: [46, 12],
  MP52: [18, 12],
  MP53: [0, 0],
  MP61: [1178, 813],
  MP62: [0, 0],
  MP64: [0, 0],
  MP71: [0, 0],
  MP72: [83, 4],
  MP73: [0, 0],
  MP81: [0, 0],
  MP82: [210, 0],
  MP83: [68, 0],
};

const three = (t: Three): string => t.join('/');
const order = (a: string, b: string): number => a.replace(/\d+/, '').localeCompare(b.replace(/\d+/, '')) || Number(a.replace(/\D+/, '')) - Number(b.replace(/\D+/, ''));
const stems = [...(WANT ?? ON_DISC)].sort(order);

describe.skipIf(ON_DISC.length === 0)(`the census of down-facing ground under the down probe's two rules${ON_DISC.length ? '' : ' (SOCOM_DISC absent)'}`, () => {
  const all: Listed[] = [];
  const total = { columns: 0, two: 0, one: 0, hull: 0, patch: 0, clutter: 0, maps: 0, moved: 0, nearOne: 0, nearTwo: 0, seat: [0, 0, 0] as Three, slots: 0, onlineSlots: 0, onlineMoved: [0, 0] as [number, number],
    words: [0, 0] as [number, number], onlineWords: [0, 0] as [number, number] };
  for (const stem of stems) {
    it.skipIf(!ON_DISC.includes(stem))(`${stem}: its row as recorded, and probeGround is the '${PROBE_RULE_NOW}' rule at every column${ON_DISC.includes(stem) ? '' : ' (not on the disc)'}`, async () => {
      const { row, listed, notes, agreement, words, mapWords } = await census(stem);
      all.push(...listed);
      total.columns += agreement.columns; total.two += agreement.off.two; total.one += agreement.off.one; total.maps++;
      total.hull += row.kind[0]; total.patch += row.kind[1]; total.clutter += row.kind[2];
      total.moved += row.aiMoved; total.nearOne += row.aiNearOne; total.nearTwo += row.aiNearTwo;
      total.seat = [total.seat[0] + row.seat[0], total.seat[1] + row.seat[1], total.seat[2] + row.seat[2]];
      total.slots += row.slots;
      total.words = [total.words[0] + words.picks, total.words[1] + words.changed];
      if (stem.startsWith('MP')) total.onlineWords = [total.onlineWords[0] + words.picks, total.onlineWords[1] + words.changed];
      if (stem.startsWith('MP')) { total.onlineSlots += row.slots; total.onlineMoved = [total.onlineMoved[0] + row.aiLower, total.onlineMoved[1] + row.aiHigher]; }
      console.log(`CENSUS ${stem}: ground ${row.ground} | down ${three(row.down)} | returned ${three(row.returned)} | stood prone ${three(row.stoodProne)} standing ${three(row.stoodStand)}`
        + ` | (i) after twin/near/rise/drop/none ${row.after.join('/')} kind hull/patch/clutter ${three(row.kind)} clutter seat under/top/lone ${three(row.seat)} | off ${row.off} | water ${row.water} wound down ${row.waterDown} | colliders hull/patch/clutter ${three(row.colliders)}, with no node's flags ${row.graphless}`
        + ` | AI cells ${row.aiCells} floor ${row.aiFloor} on-down ${row.aiOnDown} moved ${row.aiMoved} (lower ${row.aiLower}, higher ${row.aiHigher}; the cell's own height at 'one' ${row.aiNearOne}, at 'two' ${row.aiNearTwo}) | slots ${row.slots} moved ${row.slotsMoved}`
        + ` | probeGround off 'two' at ${agreement.off.two}, off 'one' at ${agreement.off.one} of ${agreement.columns} columns`);
      for (const n of notes) console.log(`CENSUS ${stem}: ${n}`);
      const hexes = [...mapWords].sort((a, b) => a - b).map((w) => `0x${w.toString(16)}`);
      console.log(`CENSUS ${stem}: region words at moved picks: ${words.picks} picks move, ${words.changed} change word;`
        + ` the ground's words on the map: ${hexes.length} (${hexes.slice(0, 24).join(' ')}${hexes.length > 24 ? ' ...' : ''})`);
      for (const [k, g] of [...words.groups].sort((a, b) => b[1].n - a[1].n)) console.log(`CENSUS ${stem}:   WORD ${k}: ${g.n} at (${g.at.map((v) => v.toFixed(1)).join(', ')})`);
      // The clutter faces by model and seat: which props' highest face is wound down, which are sheets.
      const seats = new Map<string, Three>();
      for (const l of listed) if (l.seat) { const t = seats.get(l.model) ?? [0, 0, 0]; t[SEAT_ORDER.indexOf(l.seat)]!++; seats.set(l.model, t); }
      if (seats.size) console.log(`CENSUS ${stem}: (i) clutter seat under/top/lone by model: ${[...seats.entries()].map(([m, t]) => `${m} ${three(t)}`).join('; ')}`);
      for (const l of listed) if (l.seat === 'top') console.log(`CENSUS ${stem}:   TOP ${l.path} at (${l.at.map((v) => v.toFixed(1)).join(', ')}) n_y ${l.ny.toFixed(2)} ${l.area.toFixed(0)} u2, ${l.under} of its prop's faces under it, after ${l.after}${l.delta === null ? '' : ` ${l.delta.toFixed(1)}`}`);
      // Bucket (i)'s stood faces that are not twins, by owner, the largest first.
      const groups = new Map<string, Listed[]>();
      for (const l of listed) if (l.after !== 'twin') groups.set(l.path, [...(groups.get(l.path) ?? []), l]);
      const lines = [...groups.entries()].map(([path, ls]) => {
        const area = ls.reduce((a, l) => a + l.area, 0), xs = ls.map((l) => l.at[0]), ys = ls.map((l) => l.at[1]), zs = ls.map((l) => l.at[2]);
        const kinds = AFTER_ORDER.map((k) => `${k} ${ls.filter((l) => l.after === k).length}`).filter((s) => !s.endsWith(' 0')).join(', ');
        const deltas = ls.filter((l) => l.delta !== null).map((l) => l.delta!);
        return { area, text: `  (i) ${ls[0]!.kind} ${path} [${ls[0]!.model}]${ls[0]!.off ? ' (switched off as the map opens)' : ''}: ${ls.length} faces, ${area.toFixed(0)} u2, x ${Math.min(...xs).toFixed(0)}..${Math.max(...xs).toFixed(0)} y ${Math.min(...ys).toFixed(1)}..${Math.max(...ys).toFixed(1)} z ${Math.min(...zs).toFixed(0)}..${Math.max(...zs).toFixed(0)}, n_y ${Math.min(...ls.map((l) => l.ny)).toFixed(2)}..${Math.max(...ls.map((l) => l.ny)).toFixed(2)}, after: ${kinds}${deltas.length ? `, delta ${Math.min(...deltas).toFixed(1)}..${Math.max(...deltas).toFixed(1)}` : ''}, AI cells on them ${ls.reduce((a, l) => a + l.aiCells, 0)}` };
      }).sort((a, b) => b.area - a.area);
      for (const l of lines.slice(0, 60)) console.log(`CENSUS ${stem}:${l.text}`);
      if (lines.length > 60) console.log(`CENSUS ${stem}:   ... and ${lines.length - 60} more owners (DOWN_FACE_OUT writes every face)`);
      // THE AFTER-STATE. The port's probe is the rule it is said to be, at every column the census asked;
      expect(agreement.off[PROBE_RULE_NOW], `${stem}: probeGround against the '${PROBE_RULE_NOW}' rule -- ${agreement.first[PROBE_RULE_NOW]}`).toBe(0);
      // it returns no face whose own normal points down as ground, anywhere;
      expect(agreement.down, `${stem}: columns at which probeGround returns a down-wound face -- ${agreement.firstDown}`).toBe(0);
      // and nothing a player spawns on has changed: no slot finds another polygon under the one-sided rule, and each
      // slot's floor as the map loads it is the floor the two-sided rule picked for it.
      expect(row.slotsMoved, `${stem}: slots that find another floor under the one-sided rule`).toBe(0);
      expect(agreement.slotsOff, `${stem}: slots whose loaded floor is not the floor before the fix`).toEqual([]);
      // No face of a map's own hull, as the disc has it, is wound face-down where the probe returns it: not a floor a
      // body stands on (bucket (i)), not slide ground. Every returned down face is a clutter instance's or r0004's patch's.
      expect(row.kind[0], `${stem}: bucket (i) stood faces of the disc's own hull`).toBe(0);
      expect(row.hullReturned, `${stem}: returned down faces of the disc's own hull`).toBe(0);
      expect(row.waterDown, `${stem}: the water line's polygons wound down (of ${row.water})`).toBe(0);
      // `GRAPHLESS_OWNER_SIDES_ADAPTATION` reaches nothing of the game's: every collider `probeGround` can meet on this
      // map -- each hull node, each node r0004's patch adds, each clutter instance -- carries its node's flag word.
      expect(row.graphless, `${stem}: colliders whose owner carries no node's flags (of ${row.colliders.join(' + ')} hull, patch, clutter)`).toBe(0);
      if (RECORDING) { console.log(`RECORD   ${stem}: [${flat(row).join(', ')}],`); console.log(`WORDS    ${stem}: [${words.picks}, ${words.changed}],`); return; }
      expect(flat(row), `${stem}: the census's row`).toEqual(RECORDED[stem]);
      expect([words.picks, words.changed], `${stem}: the moved picks and those whose region word changes`).toEqual(RECORDED_WORDS[stem]);
    }, 480_000);
  }
  it('the totals, and the listed faces written when asked (DOWN_FACE_OUT)', () => {
    console.log(`CENSUS TOTAL over ${total.maps} maps: bucket (i) stood faces -- the disc's own hull ${total.hull}, r0004's patch ${total.patch}, clutter ${total.clutter};`
      + ` AI cells whose pick moves ${total.moved}, the cell's own height at 'one''s pick ${total.nearOne}, at 'two''s ${total.nearTwo};`
      + ` the 22 online maps: ${total.onlineSlots} spawn and respawn slots, none moved; AI picks moved lower ${total.onlineMoved[0]}, higher ${total.onlineMoved[1]};`
      + ` probeGround off 'two' at ${total.two}, off 'one' at ${total.one} of ${total.columns} columns;`
      + ` moved picks ${total.words[0]}, their region word changed at ${total.words[1]} (online ${total.onlineWords.join(' / ')})`);
    if (process.env.DOWN_FACE_OUT) writeFileSync(resolve(process.env.DOWN_FACE_OUT), JSON.stringify(all, null, 1));
    expect(total.hull).toBe(0);
    if (!WANT && !RECORDING && ON_DISC.length === 34) expect([total.patch, total.clutter], 'bucket (i) stood faces over the 34 maps: r0004\'s patch, clutter').toEqual([11, 765]);
    // The clutter ones by seat: 480 with a face of their own prop over them, 275 sheets alone at their column, and 10
    // that are their prop's highest face there -- two cistern bottoms, two chair slivers under 1 u2 and six rim faces of
    // two palm canopies 59 over the ground (research 281 s8): no top a body is meant to stand on.
    if (!WANT && !RECORDING && ON_DISC.length === 34) expect(total.seat, 'bucket (i) clutter faces by seat: under, top, lone').toEqual([480, 10, 275]);
    // Every slot of the 22 online maps was asked (4,591: research 179 s9.14's count), and each test above held it unmoved;
    // of the 21 online AI cells whose pick moved, 20 moved to a LOWER floor (off a patch ceiling, a trunk's face) and one
    // to a higher (an MP82 telephone's top, where the cell's own height is).
    if (!WANT && !RECORDING && ON_DISC.length === 34) expect([total.onlineSlots, ...total.onlineMoved], 'the online maps: slots asked; AI picks moved lower, higher').toEqual([4591, 20, 1]);
    // The region words (F2): every map's moved picks, and of them those whose word changes; then the online maps alone.
    if (!WANT && !RECORDING && ON_DISC.length === 34) expect([...total.words, ...total.onlineWords], 'moved picks, word changed; online the same').toEqual([25282, 12771, 2248, 841]);
  });
});
