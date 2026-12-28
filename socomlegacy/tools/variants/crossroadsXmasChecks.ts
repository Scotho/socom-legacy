import { createHash } from 'node:crypto';
import type { AssetSource } from '@s2u/archive';
import {
  castRay, isWallSurface, polygonNormal, probeGround, segmentHits, surfaceMaterial, surfaceWord, upNormal, SURFACE_GROUND, SURFACE_SKIP,
  type Grid, type WorldPoly,
} from '@s2u/scene';
import { placementOwners, placementsOf } from '../../packages/viewer/src/forge/hide';
import { loadMap, type LoadedMap } from '../../packages/viewer/src/loadMap';
import { groundGrid, groundPolygons, Walker } from '../../packages/viewer/src/mover';
import { LookGate } from '../../packages/viewer/src/net/lookGate';
import { MoverSim } from '../../packages/viewer/src/net/moverSim';
import { Button, type Command } from '../../packages/viewer/src/net/protocol';
import { roundPath } from '../../packages/viewer/src/round';
import { loadSimClips, type SimClips } from '../../packages/viewer/src/simMap';
import { Traversal } from '../../packages/viewer/src/traversal';
import { loadCrossroadsXmasMap } from '../../packages/viewer/src/variants/crossroadsXmasMap';

/**
 * OT.R251's fan map, a release check (product track: a test instrument; nothing the game does is read or changed here).
 * Five questions asked of any layout and geometry pair, on the collision the page and the host build from it, with the
 * room's own mover and round:
 * - `wallFaceMisses`: every opaque upright drawn face of the world whose front stands over a room's floor, with room for a
 *   body in front of it, and whose top is a step or more over that floor, stops a body (the mover's wall test, one-sided)
 *   and a round (`roundPath`) from that front -- unless stock MP72 lets the same through at the same place and a player
 *   could stand in front of it there on stock too. The faces the release judged and accepted, each with its reason, its
 *   evidence and the pair it was judged on, are `ACCEPTED_WALL_FACES`; any other face met fails (`judgeWallMisses`).
 * - `doorMisses`: every opening in a room's plan is as wide in collision as it is drawn (within `DOOR_TOLERANCE`), and a
 *   body walks through it near both jambs as well as at its middle.
 * - `stuckSpots`: no place a body reaches from a room's floor, by walking, running and standing jumps and Action, leaves it with no way
 *   back that a fresh body, entering the same way, can find (walking, every kind of jump, Action, crouch, prone).
 * - `nonConvexFloors`: no floor polygon is non-convex in its own plane (the probe and the rays take every polygon as
 *   convex, so part of such a floor holds nothing) unless stock MP72 has the same polygon, point for point.
 * - `groundHoles`: no column where stock MP72 has a floor and the pair has none, but where every stock floor there belongs
 *   to a prop the layout hides (a deliberate change).
 * Rooms are found from the data: the floors that carry the indoor bit (`WorldPoly.inside`), joined where a body can step.
 * No place, object or coordinate of one pair is named here.
 */

export type V3 = [number, number, number];
export interface PairBytes { layout: Uint8Array; geometry: Uint8Array }
export interface LoadedPair {
  map: LoadedMap; grid: Grid; polys: WorldPoly[]; clips: SimClips | null; defaultMaterial: string;
  digests: { layout: string; geometry: string };
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** The pair loaded as the page loads it (`loadCrossroadsXmasMap`; the host's collision is the same, its test says so). */
export async function loadPair(source: AssetSource, pair: PairBytes): Promise<LoadedPair> {
  const read = async (name: string): Promise<Uint8Array> => (name.endsWith('.json') ? pair.layout : pair.geometry);
  const map = await loadCrossroadsXmasMap(source, 'RUN/MP72.ZDB', sha256(pair.layout), read);
  if (!map.ground) throw new Error('the pair loaded with no collision');
  let clips: SimClips | null = null;
  try { clips = await loadSimClips(source); } catch { clips = null; }
  const defaultMaterial = (map as LoadedMap & { defaultMaterial?: string }).defaultMaterial ?? '';
  return { map, grid: groundGrid(map.ground), polys: groundPolygons(map.ground), clips, defaultMaterial, digests: { layout: sha256(pair.layout), geometry: sha256(pair.geometry) } };
}

/** Stock MP72 as the page loads it, for the two comparisons with the original map. */
export interface Stock { map: LoadedMap; grid: Grid; polys: WorldPoly[]; pair: LoadedPair }
export async function loadStock(source: AssetSource, clips: SimClips | null): Promise<Stock> {
  const map = await loadMap(source, 'RUN/MP72.ZDB');
  if (!map.ground) throw new Error('stock MP72 loaded with no collision');
  const grid = groundGrid(map.ground), polys = groundPolygons(map.ground);
  const defaultMaterial = (map as LoadedMap & { defaultMaterial?: string }).defaultMaterial ?? '';
  return { map, grid, polys, pair: { map, grid, polys, clips, defaultMaterial, digests: { layout: 'stock', geometry: 'stock' } } };
}

/** Convex in its own plane: every corner turns the same way about the polygon's (Newell) normal. */
export function isConvex(points: Float32Array): boolean {
  const n = polygonNormal(points); if (!n) return true;
  const k = points.length / 3; let pos = 0, neg = 0;
  for (let i = 0; i < k; i++) {
    const a = i * 3, b = ((i + 1) % k) * 3, c = ((i + 2) % k) * 3;
    const e1 = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!, points[b + 2]! - points[a + 2]!], e2 = [points[c]! - points[b]!, points[c + 1]! - points[b + 1]!, points[c + 2]! - points[b + 2]!];
    const cr = (e1[1]! * e2[2]! - e1[2]! * e2[1]!) * n[0] + (e1[2]! * e2[0]! - e1[0]! * e2[2]!) * n[1] + (e1[0]! * e2[1]! - e1[1]! * e2[0]!) * n[2];
    if (cr > 1e-6) pos++; else if (cr < -1e-6) neg++;
  }
  return pos === 0 || neg === 0;
}
const isFloor = (q: WorldPoly): boolean => (surfaceWord(q) & (SURFACE_GROUND | SURFACE_SKIP)) === SURFACE_GROUND && (upNormal(q)?.[1] ?? 0) >= 0.5;
const cornersOf = (q: WorldPoly): string => Array.from({ length: q.points.length / 3 }, (_, k) => `${r2(q.points[3 * k]!)},${r2(q.points[3 * k + 1]!)},${r2(q.points[3 * k + 2]!)}`).join(' ');

export interface NonConvexFloor { owner: string; corners: string; inStock: boolean }
/** Every floor polygon of the pair that is not convex; `inStock` when stock MP72 holds the same polygon (owner and corners). */
export function nonConvexFloors(p: LoadedPair, stock: Stock): NonConvexFloor[] {
  const stockOnes = new Set(stock.polys.filter((q) => q.ptcount > 3 && isFloor(q) && !isConvex(q.points)).map((q) => `${q.path}|${cornersOf(q)}`));
  return p.polys.filter((q) => q.ptcount > 3 && isFloor(q) && !isConvex(q.points)).map((q) => ({ owner: q.path, corners: cornersOf(q), inStock: stockOnes.has(`${q.path}|${cornersOf(q)}`) }));
}

export interface GroundHole { box: [number, number, number, number]; columns: number; y: number; stockOwners: string[] }
/** The grid the hole search walks (world units). */
export const HOLE_CELL = 2;
/** Columns where stock has a floor and the pair none, clustered; a column whose stock floors all belong to hidden props is left out. */
export function groundHoles(p: LoadedPair, stock: Stock, hidden: readonly string[]): GroundHole[] {
  const dropped = new Set<string>();
  for (const key of placementsOf(stock.map, hidden)) for (const o of placementOwners(stock.map, stock.map.ground!, key)) dropped.add(o.path);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const q of stock.polys) for (let k = 0; k < q.points.length; k += 3) { x0 = Math.min(x0, q.points[k]!); x1 = Math.max(x1, q.points[k]!); z0 = Math.min(z0, q.points[k + 2]!); z1 = Math.max(z1, q.points[k + 2]!); }
  const holes = new Map<string, { x: number; z: number; y: number; owners: string[] }>();
  for (let x = x0 + HOLE_CELL / 2; x < x1; x += HOLE_CELL) for (let z = z0 + HOLE_CELL / 2; z < z1; z += HOLE_CELL) {
    const s = probeGround(stock.grid, x, z).filter((h) => h.normal[1] >= 0.5);
    if (!s.length || s.every((h) => dropped.has(h.owner.path))) continue;
    if (probeGround(p.grid, x, z).length) continue;
    holes.set(`${Math.round(x / HOLE_CELL)},${Math.round(z / HOLE_CELL)}`, { x, z, y: Math.max(...s.map((h) => h.y)), owners: [...new Set(s.map((h) => h.owner.path))] });
  }
  const out: GroundHole[] = [], seen = new Set<string>();
  for (const [k, h] of holes) {
    if (seen.has(k)) continue; seen.add(k); const stack = [k], mem = [h];
    while (stack.length) { const [i, j] = stack.pop()!.split(',').map(Number) as [number, number]; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const n = cellKey(i + a, j + b); const m = holes.get(n); if (m && !seen.has(n)) { seen.add(n); stack.push(n); mem.push(m); } } }
    out.push({ box: [r2(Math.min(...mem.map((m) => m.x)) - 1), r2(Math.min(...mem.map((m) => m.z)) - 1), r2(Math.max(...mem.map((m) => m.x)) + 1), r2(Math.max(...mem.map((m) => m.z)) + 1)], columns: mem.length, y: r2(h.y), stockOwners: [...new Set(mem.flatMap((m) => m.owners))] });
  }
  return out.sort((a, b) => b.columns - a.columns);
}

// ---- the rooms --------------------------------------------------------------------------------------------------------

/** The plan's cell, world units (a body is 7 across). */
export const ROOM_CELL = 2;
/** A connected set of indoor floor smaller than this (cells) is a piece's top, not a room. */
export const ROOM_MIN_CELLS = 40;
/** Floors closer than this in height belong to one room (a step). */
const STEP = 4;
export interface Room { cells: Map<string, number>; box: [number, number, number, number]; floorY: number }
const cellKey = (i: number, j: number): string => `${i},${j}`;
const upFloor = (h: { poly: WorldPoly; normal: readonly number[] }): boolean =>
  (h.poly.inside ?? 0) === 1 && (surfaceWord(h.poly) & (SURFACE_GROUND | SURFACE_SKIP)) === SURFACE_GROUND && h.normal[1]! >= 0.7;

/** The map's rooms: the indoor floors (lowest at each cell, so a piece's top over it is not taken), joined by steps. */
export function roomsOf(p: LoadedPair): Room[] {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const poly of p.polys) {
    if ((poly.inside ?? 0) !== 1) continue;
    for (let k = 0; k < poly.points.length; k += 3) { x0 = Math.min(x0, poly.points[k]!); x1 = Math.max(x1, poly.points[k]!); z0 = Math.min(z0, poly.points[k + 2]!); z1 = Math.max(z1, poly.points[k + 2]!); }
  }
  const floor = new Map<string, number>();
  for (let i = Math.floor(x0 / ROOM_CELL); i <= Math.ceil(x1 / ROOM_CELL); i++) for (let j = Math.floor(z0 / ROOM_CELL); j <= Math.ceil(z1 / ROOM_CELL); j++) {
    const hits = probeGround(p.grid, (i + 0.5) * ROOM_CELL, (j + 0.5) * ROOM_CELL).filter(upFloor);
    if (hits.length) floor.set(cellKey(i, j), Math.min(...hits.map((h) => h.y)));
  }
  const rooms: Room[] = [], seen = new Set<string>();
  for (const [k, y] of floor) {
    if (seen.has(k)) continue;
    const cells = new Map<string, number>(), stack: [string, number][] = [[k, y]]; seen.add(k);
    while (stack.length) {
      const [key, fy] = stack.pop()!; cells.set(key, fy); const [i, j] = key.split(',').map(Number) as [number, number];
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = cellKey(i + a!, j + b!); const ny = floor.get(n); if (ny !== undefined && !seen.has(n) && Math.abs(ny - fy) < STEP) { seen.add(n); stack.push([n, ny]); } }
    }
    if (cells.size < ROOM_MIN_CELLS) continue;
    const ij = [...cells.keys()].map((c) => c.split(',').map(Number) as [number, number]);
    const ys = [...cells.values()].sort((a, b) => a - b);
    rooms.push({ cells, floorY: ys[Math.floor(ys.length / 2)]!, box: [Math.min(...ij.map((c) => c[0])) * ROOM_CELL, (Math.max(...ij.map((c) => c[0])) + 1) * ROOM_CELL, Math.min(...ij.map((c) => c[1])) * ROOM_CELL, (Math.max(...ij.map((c) => c[1])) + 1) * ROOM_CELL] });
  }
  return rooms;
}
const roomFloorAt = (rooms: readonly Room[], x: number, z: number): number | null => {
  const k = cellKey(Math.floor(x / ROOM_CELL), Math.floor(z / ROOM_CELL));
  for (const r of rooms) { const y = r.cells.get(k); if (y !== undefined) return y; }
  return null;
};

// ---- the drawn world ---------------------------------------------------------------------------------------------------

interface Tri { a: V3; e1: V3; e2: V3; n: V3; tex: string }
/** The world's drawn triangles (not the placed pieces': their hulls are their own maps'), on a grid for rays. */
class DrawnWorld {
  readonly tris: Tri[] = []; private readonly cells = new Map<string, number[]>(); private static readonly C = 16;
  constructor(map: LoadedMap) {
    for (const d of map.world) {
      if (d.alternate) continue;
      const p = d.positions;
      for (let i = 0; i + 2 < d.indices.length; i += 3) {
        const v = (k: number): V3 => [p[3 * d.indices[k]!]!, p[3 * d.indices[k]! + 1]!, p[3 * d.indices[k]! + 2]!];
        const a = v(i), b = v(i + 1), c = v(i + 2); const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const l = Math.hypot(...n); if (l < 1e-6) continue;
        const id = this.tris.push({ a, e1, e2, n: [n[0] / l, n[1] / l, n[2] / l], tex: d.textureName ?? '' }) - 1;
        for (let x = Math.floor(Math.min(a[0], b[0], c[0]) / DrawnWorld.C); x <= Math.floor(Math.max(a[0], b[0], c[0]) / DrawnWorld.C); x++)
          for (let z = Math.floor(Math.min(a[2], b[2], c[2]) / DrawnWorld.C); z <= Math.floor(Math.max(a[2], b[2], c[2]) / DrawnWorld.C); z++) { const k = cellKey(x, z); const e = this.cells.get(k); if (e) e.push(id); else this.cells.set(k, [id]); }
      }
    }
  }
  /** The nearest drawn triangle along o + t d, 0 < t <= len (d a unit vector), either side. */
  first(o: V3, d: V3, len: number): number | null {
    let best: number | null = null; const seen = new Set<number>(); const steps = Math.max(1, Math.ceil(len / (DrawnWorld.C / 2)));
    for (let s = 0; s <= steps; s++) {
      const t = (len * s) / steps, ci = Math.floor((o[0] + d[0] * t) / DrawnWorld.C), cj = Math.floor((o[2] + d[2] * t) / DrawnWorld.C);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const id of this.cells.get(cellKey(ci + a, cj + b)) ?? []) {
        if (seen.has(id)) continue; seen.add(id); const q = this.tris[id]!;
        const px = d[1] * q.e2[2] - d[2] * q.e2[1], py = d[2] * q.e2[0] - d[0] * q.e2[2], pz = d[0] * q.e2[1] - d[1] * q.e2[0];
        const det = q.e1[0] * px + q.e1[1] * py + q.e1[2] * pz; if (Math.abs(det) < 1e-9) continue;
        const tx = o[0] - q.a[0], ty = o[1] - q.a[1], tz = o[2] - q.a[2]; const u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue;
        const qx = ty * q.e1[2] - tz * q.e1[1], qy = tz * q.e1[0] - tx * q.e1[2], qz = tx * q.e1[1] - ty * q.e1[0]; const w = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (w < 0 || u + w > 1) continue;
        const hit = (q.e2[0] * qx + q.e2[1] * qy + q.e2[2] * qz) / det; if (hit > 1e-4 && hit <= len && (best === null || hit < best)) best = hit;
      }
    }
    return best;
  }
}

// ---- walls -------------------------------------------------------------------------------------------------------------

export interface WallMiss { at: V3; facing: [number, number]; texture: string; overFloor: number; body: boolean; round: boolean; stockFloorInFront: boolean }
/** How far in front of a drawn face its test starts, and how far behind it a stop still counts (a hull set into the wall). */
const FRONT = 2, BEHIND = 4;
/** A body's radius: a face whose front has less room than this is a cavity's, not a place a player stands. */
const ROOM_FOR_A_BODY = 3.5;
/** How high over the floor a body's wall test reaches, and a round is tested. */
const BODY_REACH = 19, ROUND_REACH = 30;
/** A face whose top is less than this over the floor is a trim a body steps over, not a wall. */
const TRIM_TOP = 2.5;
const opaque = (map: LoadedMap, tex: string): boolean => { const f = map.textureFlags[tex]; return !f || (f.opaque && !f.transparent); };
const anyWall = (p: WorldPoly): boolean => (surfaceWord(p) & SURFACE_SKIP) === 0 && isWallSurface(p);

/**
 * A face counts when a body or a round passes it on the pair, unless stock MP72 does the same at the same place and a player
 * could stand in front of it there on stock too (the original's own thin walls and openings are not this check's business).
 * It reads the world's drawn faces only: a placed piece a body or a round passes through is not met here.
 */
export function wallFaceMisses(p: LoadedPair, rooms: readonly Room[], stock: Stock): { tested: number; misses: WallMiss[] } {
  const pen = (m: number | undefined): number => surfaceMaterial(m ?? 0, p.defaultMaterial).penetration;
  const misses = new Map<string, WallMiss>(); let tested = 0;
  for (const d of p.map.world) {
    if (d.alternate || !opaque(p.map, d.textureName ?? '')) continue;
    const q = d.positions;
    for (let i = 0; i + 2 < d.indices.length; i += 3) {
      const v = (k: number): V3 => [q[3 * d.indices[k]!]!, q[3 * d.indices[k]! + 1]!, q[3 * d.indices[k]! + 2]!];
      const a = v(i), b = v(i + 1), c = v(i + 2); const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!]; const area = Math.hypot(...n) / 2;
      if (area < 0.75) continue; const ny = n[1]! / (2 * area); if (Math.abs(ny) > 0.5) continue;
      const h = Math.hypot(n[0]!, n[2]!); const nx = n[0]! / h, nz = n[2]! / h;
      const ctr: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      const f: V3 = [ctr[0] + nx * FRONT, ctr[1], ctr[2] + nz * FRONT];
      const fy = roomFloorAt(rooms, f[0], f[2]); if (fy === null || ctr[1] - fy < 0.5 || ctr[1] - fy > ROUND_REACH) continue;
      if (Math.max(a[1], b[1], c[1]) - fy < TRIM_TOP) continue;
      if (castRay(p.grid, [f[0], fy + 6.5, f[2]], [nx, 0, nz], ROOM_FOR_A_BODY, anyWall)) continue;
      tested++;
      const end: V3 = [ctr[0] - nx * BEHIND, ctr[1], ctr[2] - nz * BEHIND];
      const stops = (grid: Grid): { body: boolean; round: boolean } => ({
        body: ctr[1] - fy > BODY_REACH || segmentHits(grid, f, end, isWallSurface, undefined, true).length > 0,
        round: roundPath(grid, f, [-nx, 0, -nz], FRONT + BEHIND, pen, 0).hit !== null,
      });
      const { body, round } = stops(p.grid);
      if (body && round) continue;
      const stockFloorInFront = probeGround(stock.grid, f[0], f[2]).some((g) => g.normal[1] >= 0.7 && Math.abs(g.y - fy) < 1.5);
      if (stockFloorInFront) { const s = stops(stock.grid); if ((body || !s.body) && (round || !s.round)) continue; }
      const key = `${Math.round(ctr[0] / 2)},${Math.round(ctr[1] / 2)},${Math.round(ctr[2] / 2)},${Math.round(nx)},${Math.round(nz)}`;
      if (!misses.has(key)) misses.set(key, { at: ctr.map(r2) as V3, facing: [r2(nx), r2(nz)], texture: d.textureName ?? '', overFloor: r2(ctr[1] - fy), body, round, stockFloorInFront });
    }
  }
  return { tested, misses: [...misses.values()] };
}

// ---- doors -------------------------------------------------------------------------------------------------------------

/** One group of wall faces the wall check meets and the release judged: harmless, or known and left for later. */
export interface AcceptedWallFaces {
  readonly name: string;
  readonly kind: 'harmless' | 'known, uncured' | 'harmless, added by the checking lane';
  /** The drawn textures of the faces judged. */
  readonly textures: readonly string[];
  /** The box the judged faces' centres lie in, [min, max] on x, y and z: the faces judged, padded by half a unit. */
  readonly box: readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
  /** How many faces were judged; more met in the same box fail, so a new face is judged anew. */
  readonly faces: number;
  readonly reason: string;
  readonly evidence: string;
}

/**
 * The pair the accepted wall faces were judged on: Frostroads, the fourth pair of 2026-12-22 (the map seat's 02:11Z
 * hand-over). Re-judged from the third (de0d804f6d / b8d726c0dc), whose drawn world is this pair's and whose collision is
 * this pair's but for five polygons, the cell table p2190 made solid: the same 379 faces are met, none gone and none new.
 * The entries' evidence is that of the earlier pairs, whose polygons at every entry are unchanged. (The third added eight
 * faces to the second pair's 371, f192aba72c / 4571d86fe9: the two entries marked 2026-12-21.)
 * The judging run was on e7aea29df6 / 9eb61580b9, this pair before its table was marked indoors as MP6's is: five flags
 * words differ, 0 to 8, and no point, order, owner or other word. Of the flags word these checks read the indoor bit alone,
 * in `roomsOf`, and the rooms of the two are the same.
 */
export const ACCEPTED_WALLS_JUDGED_ON = {
  layout: 'fcb7fba24b3ef404b46d3cc25ed0596ec45506478f393d53cb18725a7c514377',
  geometry: '199851d23c4f44228a0bd89c09af8859b68a235be13277d0299829801ebee677',
} as const;

/**
 * The wall faces `wallFaceMisses` meets on the judged pair that the release accepts, each with its reason and its evidence
 * (mover, round and walk runs of this repository on that pair, 2026-12-20; each a fresh body). A face met outside every entry,
 * or beyond an entry's count, still fails. Placed props are not tested by the wall check (it meets drawn world faces only):
 * the moved suitcase `M53:m53_suitcase2` at about (878, 91.4, 1250) and the books on the reception cabinet have no
 * collision, so rounds pass them (21 rounds fired at the suitcase from 12 out, 3 to 9 over the floor, none stopped); they
 * were judged with this list but are not entries of it.
 */
export const ACCEPTED_WALL_FACES: readonly AcceptedWallFaces[] = [
  { name: 'hotel reception: the drawn-only desk covers (2026-12-21)', kind: 'harmless', textures: ['wood_desktop.tif'],
    box: [[895.22, 896.42], [93.69, 97.49], [1212.55, 1242.25]], faces: 6,
    reason: 'the edges of the two drawn-only wood covers over the office desk (geodesktopslab, geodeskchairside: not solid by design, the fog fix on the owner word), standing at most 0.3 outside the desk prop own collision box (piece M81:office_desk at 901.1, 91.4, 1227.4: x 895.97 to 905.97, z 1213.4 to 1241.4, y 91.95 to 100.4); only a line along that sliver passes',
    evidence: 'rounds fired at the desk from 12 out on all four sides, 2 to 8.5 over the floor: 48 of 48 stopped on the desk collision within 0.4 of the drawn cover; bodies from all four sides stopped at the desk box; must stay ahead of the reception entry below, whose box holds these faces too' },
  { name: 'hotel reception: the cabinet and desk, inner faces', kind: 'harmless', textures: ['wood_desktop.tif'],
    box: [[879.98, 906.05], [93.98, 106.19], [1195.43, 1241.33]], faces: 62,
    reason: 'the inner faces of the hollow reception cabinet (x 880.5 to 894.9, z 1196 to 1210.5) and the inner panels of the office desk: a body meets them only from inside the furniture; and the cabinet top edge, 14.3 over the floor, where its collision ends half a unit below the drawn top',
    evidence: 'a body walked into each face: the 35 that pass start inside the cabinet or on the desk top; every outer face stops a body; 344 rounds fired at the reception from 12 out, 3 to 12 over the floor, all round it: none passes the cabinet or the desk; at 14.3 over the floor a round passes the top edge' },
  { name: 'hotel east bay windows: trims and shutters', kind: 'known, uncured', textures: ['metal_trim.tif', 'shutter_green.tif'],
    box: [[1011.45, 1018.22], [109.23, 117.9], [1032.39, 1302.97]], faces: 26,
    reason: 'thin metal trims of open windows (stock b3_wc1 faces) and drawn-only shutter leaves, 18 to 26 over the floor, met from behind: rounds pass; the cure (a copy of each trim wound the other way) is left for a later batch',
    evidence: 'a body walked into each face it may pass: none crosses from the hotel floor; 416 tries from the hotel floor (walk, running, standing and double jumps, 13 headings, 4 distances) at the two east bays: none leaves the hotel' },
  { name: 'hotel west bay windows: trims and shutters', kind: 'known, uncured', textures: ['metal_trim.tif', 'shutter_green.tif'],
    box: [[767.89, 774.72], [104.98, 118.87], [1157.95, 1347.89]], faces: 20,
    reason: 'the same trims and shutters on the west side, 14 to 27 over the floor: rounds pass, 19 of the 20 faces stop a body',
    evidence: 'a body walked into the one face the check says a body may pass: stopped' },
  { name: 'cellar cask rack: posts and frame', kind: 'known, uncured', textures: ['wood_furniture.tif', 'm53_crate.tif'],
    box: [[1852.09, 1864.19], [90.13, 117.43], [1516.38, 1596.46]], faces: 228,
    reason: 'the rack posts (1 by 1) and frame have no collision polygon (its hand-made collision object holds the casks only): rounds pass them, and a body clips the posts along the two long edges of the rack (x 1852.9 and 1863.4) at floor level; the casks stop a body; the cure (four sides a post in the casks collision object) is left for a later batch',
    evidence: 'a body walked into each face it may pass: 30 pass at floor level along the post lines, 18 are stopped, 52 start on the rack top; rounds pass every face listed' },
  { name: 'hotel east stair door: wood casings', kind: 'harmless', textures: ['wood15.tif'],
    box: [[970.64, 971.64], [72.9, 98.75], [1195.16, 1224.14]], faces: 10,
    reason: 'the casings framing the stair doorway at x 971.1: a body that passes goes through the doorway beside the casing, and the round test starts in the opening',
    evidence: 'a body walked into each face it may pass: those that cross go up the stair through the doorway; the doorway check passes' },
  { name: 'hotel new stair: drawn risers over its ramp collision (2026-12-21)', kind: 'harmless', textures: ['wood15.tif'],
    box: [[966.57, 967.57], [72.7, 74.37], [1202.95, 1217.41]], faces: 2,
    reason: 'two drawn risers of the new flight near its foot, now over one ramp through the treads front edges (the owner word: use a ramp collision instead of steps collision); a body walks up past them by design, and the ramp stops a round at or within 0.5 of the riser',
    evidence: 'a body walked into each: up the flight to the room floor at 91.37; rounds from 12 out at 1.6 to 4.3 over the landing: stopped on the ramp collision from 3.5 before to 0.5 past the riser; fresh-body runs over the flight, 7 lanes, stand, crouch and prone, both ways: 25 of 42 arrive against 21 of 42 on the second pair ten treads, the same edge-lane stops at the stairwell walls on both, and prone bodies now climb the middle lanes' },
  { name: 'hotel north door: wood casings', kind: 'harmless', textures: ['wood15.tif'],
    box: [[976.64, 999.95], [100.44, 111.71], [1021.03, 1022.15]], faces: 8,
    reason: 'the casings framing the north doorway (x 979.2 to 997.2): the same as the stair door',
    evidence: 'a body walked into each face it may pass: those that cross pass beside the casing through the doorway; the doorway check passes, and fresh-body crossings there are the packaged pair count (75 of 102)' },
  { name: 'cellar: the low concrete base', kind: 'harmless', textures: ['concrete2_base.tif'],
    box: [[1622.93, 1638.86], [90.51, 91.82], [1589.28, 1601.57]], faces: 12,
    reason: 'a base about 2.6 high a body steps over; met the same on the packaged pair',
    evidence: 'a body walked into each face: all 12 step over it' },
  { name: 'stair risers (stairs_blue)', kind: 'harmless', textures: ['stairs_blue.tif'],
    box: [[1591.77, 1602.1], [93.42, 95.08], [1293.4, 1294.4]], faces: 2,
    reason: 'two risers of a stair a body climbs',
    evidence: 'a body walked into each: both climb the stair' },
  { name: 'hotel west: a lintel over an opening', kind: 'harmless', textures: ['wall_dirty05.tif'],
    box: [[769.47, 770.47], [106.58, 107.58], [1317, 1318]], faces: 1,
    reason: 'a face 15.7 over the floor above an opening: a body walks under it, and a round at that height passes the face',
    evidence: 'a body walked into it: it passes under, through the opening' },
  { name: 'hotel east outside: a striped face over the street', kind: 'harmless, added by the checking lane', textures: ['stripes.tif'],
    box: [[1018.8, 1019.8], [97.25, 98.25], [1189.5, 1190.5]], faces: 1,
    reason: 'a face of the hotel outside, its front over the street 55 below with no floor within 4 units: nobody stands before it; the check meets it because a cell of the hotel floor reaches its front point at the wall edge',
    evidence: 'the floors 4 units out: none from 71 to 128; a body set before it stands on the street at 42.5; rounds from 12 out at 6.4 to 6.9 over the hotel floor pass it' },
  { name: 'cellar west wall: its top strip under the ceiling', kind: 'harmless, added by the checking lane', textures: ['wall_white.tif'],
    box: [[1535.34, 1536.34], [110.1, 111.1], [1573.31, 1574.31]], faces: 1,
    reason: 'the strip of the wall 19.9 to 22.9 over the floor, above where its collision ends: rounds pass it; below, rounds and bodies are stopped',
    evidence: 'rounds from 12 out: stopped at 18.4 over the floor, pass from 19.9 to 22.9; a body walked into it: stopped' },
];

const inAccepted = (m: WallMiss, a: AcceptedWallFaces): boolean =>
  a.textures.includes(m.texture) && a.box.every(([lo, hi], k) => m.at[k]! >= lo && m.at[k]! <= hi);
/** The wall faces met, split: those an accepted entry holds (by entry), those none holds, and entries met more than judged. */
export function judgeWallMisses(misses: readonly WallMiss[]): { accepted: Map<string, number>; failing: WallMiss[]; overflow: { name: string; met: number; judged: number }[] } {
  const accepted = new Map<string, number>(); const failing: WallMiss[] = [];
  for (const m of misses) { const a = ACCEPTED_WALL_FACES.find((e) => inAccepted(m, e)); if (a) accepted.set(a.name, (accepted.get(a.name) ?? 0) + 1); else failing.push(m); }
  const overflow = ACCEPTED_WALL_FACES.filter((a) => (accepted.get(a.name) ?? 0) > a.faces).map((a) => ({ name: a.name, met: accepted.get(a.name) ?? 0, judged: a.faces }));
  return { accepted, failing, overflow };
}

export interface Doorway { line: 'x' | 'z'; at: number; from: number; to: number; out: 1 | -1; floorY: number }
export interface DoorMiss { door: Doorway; drawn: number[]; collision: number[]; crossings: { offset: number; way: 'out' | 'in'; through: boolean }[]; why: string[] }
/** How far the collision opening may differ from the drawn one (world units). */
export const DOOR_TOLERANCE = 1;
const DOOR_HEIGHTS = [1, 3, 6, 9, 12, 15];
const shotSurface = (p: WorldPoly): boolean => (surfaceWord(p) & SURFACE_SKIP) === 0;

/** The openings of each room's plan: its edge where a line 3 and 7 over the floor leaves it with nothing in the way. */
export function doorwaysOf(p: LoadedPair, rooms: readonly Room[]): Doorway[] {
  const out: Doorway[] = [];
  for (const r of rooms) {
    const edges = new Map<string, { t: number; y: number }[]>();
    for (const [k, fy] of r.cells) {
      const [i, j] = k.split(',').map(Number) as [number, number];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (r.cells.has(cellKey(i + di, j + dj))) continue;
        const cx = (i + 0.5) * ROOM_CELL, cz = (j + 0.5) * ROOM_CELL;
        if ([3, 7].some((hgt) => castRay(p.grid, [cx, fy + hgt, cz], [di, 0, dj], ROOM_CELL / 2 + 3, shotSurface))) continue;
        const line = di !== 0 ? 'x' : 'z', at = line === 'x' ? (i + (di > 0 ? 1 : 0)) * ROOM_CELL : (j + (dj > 0 ? 1 : 0)) * ROOM_CELL;
        const g = `${line},${at},${di + dj}`; (edges.get(g) ?? edges.set(g, []).get(g)!).push({ t: line === 'x' ? cz : cx, y: fy });
      }
    }
    for (const [g, list] of edges) {
      const [line, at, out1] = g.split(','); list.sort((a, b) => a.t - b.t);
      let run: { t: number; y: number }[] = [];
      const flush = (): void => { if (run.length * ROOM_CELL >= 6) out.push({ line: line as 'x' | 'z', at: Number(at), from: run[0]!.t - ROOM_CELL / 2, to: run.at(-1)!.t + ROOM_CELL / 2, out: Number(out1) > 0 ? 1 : -1, floorY: run[Math.floor(run.length / 2)]!.y }); run = []; };
      for (const e of list) { if (run.length && e.t - run.at(-1)!.t > ROOM_CELL + 0.01) flush(); run.push(e); }
      flush();
    }
  }
  return out;
}

/** A doorway counts when its collision width differs from its drawn width or a body is stopped, unless stock MP72 is the same there. */
export function doorMisses(p: LoadedPair, rooms: readonly Room[], stock: Stock): { doors: number; misses: DoorMiss[] } {
  const drawnEvent = new DrawnWorld(p.map), drawnStock = new DrawnWorld(stock.map); const doors = doorwaysOf(p, rooms); const misses: DoorMiss[] = [];
  const measure = (q: LoadedPair, drawn: DrawnWorld, d: Doorway): { col: number[]; drw: number[]; crossings: DoorMiss['crossings']; why: string[] } => {
    const mid = (d.from + d.to) / 2; const pt = (t: number, s: number): [number, number] => (d.line === 'x' ? [d.at + d.out * s, t] : [t, d.at + d.out * s]);
    const along: V3 = d.line === 'x' ? [0, 0, 1] : [1, 0, 0], back: V3 = [-along[0], 0, -along[2]];
    const widths = (hit: (o: V3, dir: V3) => number | null): number[] => DOOR_HEIGHTS.map((h) => { const [x, z] = pt(mid, 0); const o: V3 = [x, d.floorY + h, z]; return r2((hit(o, along) ?? 40) + (hit(o, back) ?? 40)); });
    const col = widths((o, dir) => castRay(q.grid, o, dir, 40, shotSurface)?.t ?? null), drw = widths((o, dir) => drawn.first(o, dir, 40));
    const why: string[] = [];
    DOOR_HEIGHTS.forEach((h, k) => { if (drw[k]! < 40 && Math.abs(col[k]! - drw[k]!) > DOOR_TOLERANCE) why.push(`at ${h} over the floor the opening is ${col[k]} wide in collision and ${drw[k]} drawn`); });
    const crossings: DoorMiss['crossings'] = [];
    const clear = Math.min(...drw.slice(0, 4));
    if (clear >= 9 && clear < 40 && q.clips) for (const offset of [-(clear / 2 - 4.5), 0, clear / 2 - 4.5]) for (const way of ['out', 'in'] as const) {
      const b = body(q); const s0 = way === 'out' ? -12 : 12; const [sx, sz] = pt(mid + offset, s0);
      if (!b.w.place(sx, d.floorY + 11.48, sz)) continue; for (let i = 0; i < 30; i++) b.cmd();
      const dir = (way === 'out' ? 1 : -1) * d.out; const yaw = d.line === 'x' ? yawOf(dir, 0) : yawOf(0, dir);
      for (let i = 0; i < 200; i++) b.cmd({ forward: 1, yaw });
      const past = ((d.line === 'x' ? b.w.state.x : b.w.state.z) - d.at) * d.out; const through = way === 'out' ? past > 4 : past < -4;
      crossings.push({ offset: r2(offset), way, through }); if (!through) why.push(`a body ${way === 'out' ? 'leaving' : 'entering'} ${r2(offset)} off the middle stops ${r2(past)} from the line`);
    }
    return { col, drw, crossings, why };
  };
  for (const d of doors) {
    const e = measure(p, drawnEvent, d); if (!e.why.length) continue;
    const s = measure(stock.pair, drawnStock, d);
    const same = (a: number[], b: number[]): boolean => a.every((v, k) => Math.abs(v - b[k]!) <= DOOR_TOLERANCE);
    if (same(e.col, s.col) && same(e.drw, s.drw) && e.crossings.every((c, k) => c.through === (s.crossings[k]?.through ?? !c.through) || c.through)) continue;
    misses.push({ door: { ...d, from: r2(d.from), to: r2(d.to), floorY: r2(d.floorY) }, drawn: e.drw, collision: e.col, crossings: e.crossings, why: e.why });
  }
  return { doors: doors.length, misses };
}

// ---- the body ----------------------------------------------------------------------------------------------------------

export const yawOf = (dx: number, dz: number): number => (Math.atan2(-dx, -dz) * 180) / Math.PI;
interface Body { w: Walker; moves: Traversal; cmd(c?: Partial<Command>): void }
/** A player's body as the room builds a person's (`Room.newSim`), its look laid as given (a test's open gate). */
export function body(p: LoadedPair): Body {
  const w = new Walker(p.grid);
  if (p.clips) w.actionRoots = p.clips.roots;
  const moves = new Traversal(p.grid, p.polys);
  if (p.clips) moves.setClips(p.clips.clips, p.clips.table);
  const sim = new MoverSim(w, moves); sim.gate = new LookGate('free'); w.bodyPush = true;
  let seq = 0;
  return { w, moves, cmd: (c = {}) => { sim.apply({ seq: ++seq, forward: 0, right: 0, yaw: w.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...c }); } };
}
const at = (b: Body): V3 => [b.w.state.x, b.w.state.y, b.w.state.z];
const settle = (b: Body, n = 300): boolean => { for (let i = 0; i < n; i++) { b.cmd(); if (!b.w.airborne && i > 3) return true; } return !b.w.airborne; };
type Move = 'walk' | 'jump' | 'hop' | 'climb';
function act(b: Body, how: Move, yaw: number): void {
  b.w.state.yaw = yaw;
  if (how === 'walk') { for (let i = 0; i < 40; i++) b.cmd({ forward: 1, yaw }); }
  else if (how === 'jump') { for (let i = 0; i < 10; i++) b.cmd({ forward: 1, yaw }); b.cmd({ forward: 1, yaw, buttons: Button.Jump }); for (let i = 0; i < 45; i++) b.cmd({ forward: 1, yaw }); }
  else if (how === 'hop') { b.cmd({ yaw, buttons: Button.Jump }); for (let i = 0; i < 60; i++) b.cmd({ forward: 1, yaw }); }
  else { for (let i = 0; i < 25; i++) b.cmd({ forward: 1, yaw }); b.cmd({ yaw, buttons: Button.Action }); for (let i = 0; i < 400 && b.moves.busy(); i++) b.cmd({ forward: 1, yaw }); }
  settle(b);
}
const ESCAPES: [string, (b: Body) => void][] = [];
for (let k = 0; k < 16; k++) {
  const y = k * 22.5;
  ESCAPES.push([`walk ${y}`, (b) => { for (let i = 0; i < 150; i++) b.cmd({ forward: 1, yaw: y }); }], [`running jump ${y}`, (b) => act(b, 'jump', y)],
    [`standing jump ${y}`, (b) => { b.cmd({ yaw: y, buttons: Button.Jump }); for (let i = 0; i < 80; i++) b.cmd({ forward: 1, yaw: y }); }],
    [`jump and hold ${y}`, (b) => { b.cmd({ yaw: y, buttons: Button.Jump }); for (let i = 0; i < 12; i++) b.cmd({ yaw: y }); for (let i = 0; i < 80; i++) b.cmd({ forward: 1, yaw: y }); }],
    [`Action ${y}`, (b) => act(b, 'climb', y)]);
}
for (const st of ['crouch', 'prone'] as const) for (let k = 0; k < 8; k++) { const y = k * 45; ESCAPES.push([`${st} ${y}`, (b) => { b.w.changeStance(st); for (let i = 0; i < 120; i++) b.cmd(); for (let i = 0; i < 400; i++) b.cmd({ forward: 1, yaw: y }); b.w.changeStance('stand'); for (let i = 0; i < 90; i++) b.cmd(); }]); }

// ---- stuck spots -------------------------------------------------------------------------------------------------------

export interface StuckSpot { at: V3; from: V3; how: Move; heading: number; escapesTried: number; farthest: number }
/** The reach search's cell and the margin round the rooms it covers. */
const REACH_CELL = 6, REACH_MARGIN = 40, REACH_NODES = 20000;
/** Jumps are tried from a place within this of a placed piece's collision, or where a walk was stopped. */
const PIECE_NEAR = 18;

/** A spot counts when a fresh body entering it the way the search did finds no way out, unless stock MP72 holds it the same way. */
/** Let the event loop run (a test runner's heartbeat) during the long reach search; it changes no result. */
const breathe = (): Promise<void> => new Promise((done) => setImmediate(done));
export async function stuckSpots(p: LoadedPair, rooms: readonly Room[], stock: Stock): Promise<{ seeds: number; places: number; candidates: number; stuck: StuckSpot[] }> {
  if (!p.clips) throw new Error('the stuck-spot check needs the motion clips (MOTION_P.ZAR)');
  const box = (x: number, z: number): boolean => rooms.some((r) => x > r.box[0] - REACH_MARGIN && x < r.box[1] + REACH_MARGIN && z > r.box[2] - REACH_MARGIN && z < r.box[3] + REACH_MARGIN);
  const key = (q: V3): string => `${Math.round(q[0] / REACH_CELL)},${Math.round(q[2] / REACH_CELL)},${Math.round(q[1] / 5)}`;
  interface Node { q: V3; k: string; to: Set<string>; via: { from: string; how: Move; yaw: number } | null }
  const nodes = new Map<string, Node>(), queue: string[] = [], seeds = new Set<string>();
  const add = (q: V3, via: Node['via']): string => { const k = key(q); if (!nodes.has(k)) { nodes.set(k, { q, k, to: new Set(), via }); queue.push(k); } return k; };
  const b = body(p);
  for (const r of rooms) for (const [k, fy] of r.cells) {
    const [i, j] = k.split(',').map(Number) as [number, number]; if (i % 3 || j % 3) continue;
    const x = (i + 0.5) * ROOM_CELL, z = (j + 0.5) * ROOM_CELL; if (!b.w.place(x, fy + 11.48, z)) continue; for (let n = 0; n < 10; n++) b.cmd();
    const q = at(b); if (Math.hypot(q[0] - x, q[2] - z) > 1 || Math.abs(q[1] - fy) > 1) continue; seeds.add(add(q, null));
  }
  const pieces = new Set<string>();
  for (const o of p.map.ground!.owners) if (o.path.startsWith('forge/piece_') || o.path.includes('#piece_')) for (let i = o.first; i < o.first + o.count; i++) { const q = p.polys[i]!.points; for (let k = 0; k < q.length; k += 3) for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) pieces.add(cellKey(Math.floor(q[k]! / PIECE_NEAR) + a, Math.floor(q[k + 2]! / PIECE_NEAR) + c)); }
  let head = 0;
  while (head < queue.length && nodes.size < REACH_NODES) {
    if (head % 50 === 0) await breathe();
    const n = nodes.get(queue[head++]!)!; const near = pieces.has(cellKey(Math.floor(n.q[0] / PIECE_NEAR), Math.floor(n.q[2] / PIECE_NEAR)));
    for (let h = 0; h < 360; h += 45) {
      let blocked = false;
      for (const how of ['walk', 'jump', 'hop', 'climb'] as const) {
        if (how !== 'walk' && !near && !blocked) continue;
        if (how === 'hop' && !near) continue;
        if (how === 'climb' && !blocked) continue;
        b.w.place(n.q[0], n.q[1] + 1, n.q[2]); act(b, how, h); const q = at(b); const moved = Math.hypot(q[0] - n.q[0], q[2] - n.q[2]) + Math.abs(q[1] - n.q[1]);
        if (how === 'walk' && moved < REACH_CELL / 2) blocked = true;
        if (b.w.airborne || !box(q[0], q[2]) || moved < 2) continue;
        n.to.add(add(q, { from: n.k, how, yaw: h }));
      }
    }
  }
  const back = new Map<string, string[]>(); for (const n of nodes.values()) for (const t of n.to) (back.get(t) ?? back.set(t, []).get(t)!).push(n.k);
  const home = new Set(seeds), st = [...seeds]; while (st.length) for (const k of back.get(st.pop()!) ?? []) if (!home.has(k)) { home.add(k); st.push(k); }
  const expanded = new Set(queue.slice(0, head)); const candidates = [...nodes.values()].filter((n) => expanded.has(n.k) && !home.has(n.k) && n.via);
  const stuck: StuckSpot[] = [];
  const inSpot = (q: V3, s: V3): boolean => Math.hypot(q[0] - s[0], q[2] - s[2]) < 2 && Math.abs(q[1] - s[1]) < 1.5;
  /** Whether a fresh body on `q`, entering the way found, lands in the spot and then finds no way out. */
  const trapped = (q: LoadedPair, c: (typeof candidates)[number], from: V3): { stuck: boolean; farthest: number } => {
    let enter: ((x: Body) => void) | null = null;
    for (const dy of [0, -5, 5, -10, 10, -20, 20]) { const e = (x: Body): void => { x.w.place(from[0], from[1] + 1, from[2]); act(x, c.via!.how, c.via!.yaw + dy); }; const t = body(q); e(t); if (inSpot(at(t), c.q)) { enter = e; break; } }
    if (!enter) return { stuck: false, farthest: 0 };
    let farthest = 0;
    for (const [, run] of ESCAPES) { const t = body(q); enter(t); if (!inSpot(at(t), c.q)) continue; const s = at(t); run(t); settle(t); const e = at(t); const d = Math.hypot(e[0] - s[0], e[2] - s[2]) + Math.max(0, s[1] - e[1]); farthest = Math.max(farthest, d); if (d > 6) return { stuck: false, farthest }; }
    return { stuck: true, farthest };
  };
  for (const c of candidates) {
    await breathe();
    const from = nodes.get(c.via!.from)!.q; const here = trapped(p, c, from);
    if (!here.stuck || trapped(stock.pair, c, from).stuck) continue;
    stuck.push({ at: c.q.map(r2) as V3, from: from.map(r2) as V3, how: c.via!.how, heading: c.via!.yaw, escapesTried: ESCAPES.length, farthest: r2(here.farthest) });
  }
  return { seeds: seeds.size, places: nodes.size, candidates: candidates.length, stuck };
}
