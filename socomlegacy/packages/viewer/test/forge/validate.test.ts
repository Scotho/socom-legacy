import { describe, expect, it } from 'vitest';
import { BUILTIN_MATERIALS, SOILS, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { FORGE_PIECE_POLYS_MAX, FORGE_SPREAD_HEIGHTS, FORGE_SPREAD_PACE, FORGE_SPREAD_RISE, forgeSideStarts } from '../../../match/src/forgeSimMap';
import { groundGrid, packGround, type GroundData } from '../../src/mover';
import { floorGround, layoutGround, type PieceHull } from '../../src/forge/ground';
import type { Layout, SpawnMarker } from '../../src/forge/layout';
import { slotsOfSpawns, spawnOnFloor } from '../../src/forge/matchMap';
import {
  INVISIBLE_DI_BYTE, PIECE_POLY_BUDGET, REACH_HEIGHTS, REACH_PACE, REACH_RISE, checkMap, sideSeats,
  type CheckedPiece, type DiscSpawn,
} from '../../src/forge/validate';

/**
 * The forge's map check, on synthetic hulls (no disc). A spawn the disc's slots cannot walk to, or one in a wall, is
 * flagged; a spawn standing on the open floor passes. A cap that is not a floor is not a disc roof: disc roofs are
 * ordinary floors. The numbers shared with the server's composition are held equal to its exports.
 */

const poly = (points: Float32Array, ditype: number): WorldPoly =>
  ({ modelName: 't', path: 't', region: 0, ditype, material: 0, ptcount: points.length / 3, cameratype: 0, points });
const quad = (y: number, x0: number, z0: number, x1: number, z1: number): Float32Array =>
  new Float32Array([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1]);
/** A vertical wall in the plane z = `z`, x from -40 to 40, y from 0 to 50. ditype 2: a wall, not a floor. */
const wallAt = (z: number): WorldPoly => poly(new Float32Array([-40, 0, z, 40, 0, z, 40, 50, z, -40, 50, z]), 2);
const I = (x = 0, y = 0, z = 0): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const spawn = (team: 'A' | 'B', x: number, y: number, z: number, yaw = 0): SpawnMarker => ({ team, p: [x, y, z], yaw });
const layout = (spawns: SpawnMarker[], players = 2): Layout =>
  ({ forge: 1, base: { kind: 'blank', library: 'MP2' }, pieces: [], spawns, settings: { players } });
const piece = (index: number, m: number[], polys: WorldPoly[] | null, owner = ''): CheckedPiece =>
  ({ index, asset: 'MP2:crate', m, polys, owner });
/** A box with a floor, thicker than `PIECE_THIN`, so a flat quad is not what the thin-piece note is about. */
const box = (y0: number, y1: number, x0: number, z0: number, x1: number, z1: number): WorldPoly[] => {
  const face = (pts: number[]): WorldPoly => poly(new Float32Array(pts), 3);
  return [
    face([x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1]),
    face([x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1]),
    face([x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0]),
  ];
};
/** A hull with only the given polygons: the blank floor would cover a hole the corner probe has to find. */
const bareGround = (polys: WorldPoly[]): GroundData => {
  const cell = 640;
  const grid: GridParams = { atomCount: 8192, posts: 16, cellDim: cell, cellsX: 4, cellsZ: 4, originX: -2 * cell, originZ: -2 * cell };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: p.path, first: i, count: 1 }));
  return packGround(grid, polys, owners);
};
const discAt = (side: 0 | 1, x: number, y: number, z: number): DiscSpawn => ({ side, at: [x, y, z] });
const kinds = (spawns: SpawnMarker[], hull: PieceHull[] = [], players = 2, pieces: CheckedPiece[] = [], polyCount?: number) => {
  const ground = layoutGround(floorGround(2000), hull);
  return checkMap(layout(spawns, players), ground, pieces, polyCount);
};

describe('the check uses the server\'s own numbers', () => {
  it('the reach walk and the piece budget are the server\'s spread and cap', () => {
    expect(REACH_PACE).toBe(FORGE_SPREAD_PACE);
    expect(REACH_RISE).toBe(FORGE_SPREAD_RISE);
    expect(REACH_HEIGHTS).toEqual([...FORGE_SPREAD_HEIGHTS]);
    expect(PIECE_POLY_BUDGET).toBe(FORGE_PIECE_POLYS_MAX);
    expect(sideSeats(16)).toBe(8);
    expect(forgeSideStarts(16)).toBeNull();
    expect(sideSeats(32)).toBe(forgeSideStarts(32));
  });
});

describe('a spawn off the floor or in a wall is flagged; a good spawn passes', () => {
  const open = [spawn('A', 0, 0, 0), spawn('B', 0, 0, 40)];

  it('a spawn on the open floor, with one a side for two players, has nothing to say', () => {
    const found = kinds(open);
    expect(found.issues).toEqual([]);
    expect(found.notes).toEqual([]);
  });

  it('a cap that is not a floor, high above the hull, is not on a floor', () => {
    const roof = poly(quad(40, -20, -20, 20, 20), 2);
    const found = kinds([spawn('A', 0, 40, 0), spawn('B', 0, 0, 80)], [{ owner: 'roof', polys: [roof], m: I() }]);
    expect(found.issues.map((i) => i.kind)).toEqual(['spawn-floor']);
    expect(found.issues[0]!.text).toContain('Team A spawn 1 is not on a floor');
    expect(found.issues[0]!.at).toEqual([0, 40, 0]);
    const ground = layoutGround(floorGround(2000), [{ owner: 'roof', polys: [roof], m: I() }]);
    const grid = groundGrid(ground);
    expect(spawnOnFloor(grid, ground, [0, 40, 0])).toBe(false);
    expect(spawnOnFloor(grid, ground, [0, 0, 0])).toBe(true);
    const [up, down] = slotsOfSpawns([spawn('A', 0, 40, 0), spawn('A', 0, 0, 80)], grid, ground);
    expect(up!.onFloor).toBe(false);
    expect(up!.position).toEqual([0, 40, 0]);
    expect(down!.onFloor).toBe(true);
  });

  it('a spawn in a wall is inside geometry, and one facing that wall at point-blank range is flagged', () => {
    const hull: PieceHull[] = [{ owner: 'wall', polys: [wallAt(0)], m: I() }];
    const inside = kinds([spawn('A', 0, 0, 0.4, Math.PI), spawn('B', 0, 0, 40, Math.PI)], hull);
    expect(inside.issues.map((i) => i.kind)).toEqual(['spawn-inside']);
    expect(inside.issues[0]!.text).toContain('inside geometry');
    const facing = kinds([spawn('A', 0, 0, 8, 0), spawn('B', 0, 0, 40, Math.PI)], hull);
    expect(facing.issues.map((i) => i.kind)).toEqual(['spawn-facing']);
    expect(facing.issues[0]!.text).toContain('point-blank');
  });
});

describe('the rest of the check', () => {
  it('says when the sides cannot reach, and skips a walk that is not cheap', () => {
    const hull: PieceHull[] = [{ owner: 'wall', polys: [wallAt(0)], m: I() }];
    const blocked = kinds([spawn('A', 0, 0, 30, Math.PI), spawn('B', 0, 0, -30, 0)], hull);
    const reach = blocked.issues.find((i) => i.kind === 'spawn-reach');
    expect(reach?.text).toContain('straight walk');
    expect(reach?.text).not.toContain('cannot reach');
    const far = kinds([spawn('A', 0, 0, 0), spawn('B', 0, 0, 800)]);
    expect(far.issues.map((i) => i.kind)).not.toContain('spawn-reach');
    expect(far.notes[0]).toContain('too far apart');
  });

  it('an untouched map counts the disc slots; a blank floor with no marker still says zero', () => {
    const disc: DiscSpawn[] = [];
    for (let i = 0; i < 24; i++) disc.push(discAt(0, i * 10, 0, 0), discAt(1, i * 10, 0, 40));
    const map: Layout = { forge: 1, base: { kind: 'map', archive: 'MP2' }, pieces: [], spawns: [] };
    const ground = floorGround(2000);
    const untouched = checkMap(map, ground, [], undefined, disc);
    expect(untouched.issues.filter((i) => i.kind === 'spawn-count' || i.kind === 'spawn-none')).toEqual([]);
    // OT.R112 (the Forge Overhaul, 36ddf4282): a side with no spawn is its own line (`spawn-none`), with no seat count.
    const blank = checkMap(layout([]), ground, [], undefined, disc);
    expect(blank.issues.filter((i) => i.kind === 'spawn-none').map((i) => i.text).join(' ')).toContain('There is no SEAL spawn');
    const marked = checkMap({ ...map, settings: { players: 16 }, spawns: [spawn('A', 0, 0, 0)] }, ground, [], undefined, disc);
    const texts = marked.issues.filter((i) => i.kind === 'spawn-count').map((i) => i.text);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('Team A has 1 spawn');
    expect(marked.issues.filter((i) => i.kind === 'spawn-none').map((i) => i.text)).toEqual(['There is no Terrorist spawn: place one with the Spawn Terrorist tool.']);
  });

  it('flags a floor no disc slot can walk to, and not a step the walk can take', () => {
    const high = poly(quad(40, -20, -20, 20, 20), 3);
    const roof = kinds(
      [spawn('A', 0, 40, 0), spawn('B', 0, 0, 60)],
      [{ owner: 'roof', polys: [high], m: I() }],
    );
    // kinds() does not pass disc slots; the walk is the check's, so call checkMap with them.
    const ground = layoutGround(floorGround(2000), [{ owner: 'roof', polys: [high], m: I() }]);
    const up = checkMap(layout([spawn('A', 0, 40, 0), spawn('B', 0, 0, 60)]), ground, [], undefined, [discAt(0, 0, 0, 60)]);
    expect(roof.issues.map((i) => i.kind)).not.toContain('spawn-floor');
    // Row 49 of the Forge review of 2026-12-22: the words say what was tried (a straight walk), as the side-to-side line does.
    expect(up.issues.filter((i) => i.kind === 'spawn-floor').map((i) => i.text)).toEqual(["A straight walk from the disc's spawns did not reach Team A spawn 1; a way around was not tried."]);
    // ...and where a disc spawn was too far to walk from at all, it is a note, not a problem: not every spawn was tried.
    const partly = checkMap(layout([spawn('A', 0, 40, 0), spawn('B', 0, 0, 60)]), ground, [], undefined, [discAt(0, 0, 0, 60), discAt(0, 0, 0, 900)]);
    expect(partly.issues.filter((i) => i.kind === 'spawn-floor')).toEqual([]);
    expect(partly.notes).toContain("A straight walk from the disc's nearer spawns did not reach Team A spawn 1; a way around was not tried, and the spawns further off were not walked from.");
    expect(up.notes.some((n) => n.includes('did not reach Team A spawn 1'))).toBe(false);
    const step = poly(quad(4, -20, -20, 20, 20), 3);
    const climbed = layoutGround(floorGround(2000), [{ owner: 'step', polys: [step], m: I() }]);
    const rose = checkMap(layout([spawn('A', 0, 4, 0), spawn('B', 0, 0, 40)]), climbed, [], undefined, [discAt(0, 0, 0, 40)]);
    expect(rose.issues.filter((i) => i.kind === 'spawn-floor')).toEqual([]);
    const away = poly(quad(40, -20, 580, 20, 620), 3);
    const distant = layoutGround(floorGround(2000), [{ owner: 'away', polys: [away], m: I() }]);
    const far = checkMap(layout([spawn('A', 0, 40, 600), spawn('B', 0, 0, 0)]), distant, [], undefined, [discAt(0, 0, 0, 0)]);
    expect(far.issues.filter((i) => i.kind === 'spawn-floor')).toEqual([]);
    expect(far.notes.some((n) => n.includes('disc\'s slots'))).toBe(true);
  });

  it('ignores an invisible perimeter, and a hillside that only meets the body under a step', () => {
    expect([...BUILTIN_MATERIALS, ...SOILS][INVISIBLE_DI_BYTE]!.name).toBe('INVISIBLE_DI');
    const ghost = wallAt(0);
    ghost.material = INVISIBLE_DI_BYTE;
    const facing = kinds([spawn('A', 0, 0, 8, 0), spawn('B', 0, 0, 40, Math.PI)], [{ owner: 'bound', polys: [ghost], m: I() }]);
    expect(facing.issues.map((i) => i.kind)).not.toContain('spawn-facing');
    const low = poly(new Float32Array([-40, 0, 0, 40, 0, 0, 40, 6, 0, -40, 6, 0]), 2);
    const hill = kinds([spawn('A', 0, 0, 2, Math.PI), spawn('B', 0, 0, 40, Math.PI)], [{ owner: 'hill', polys: [low], m: I() }]);
    expect(hill.issues.map((i) => i.kind)).not.toContain('spawn-inside');
  });

  it('counts spawns only against a player cap the layout stored', () => {
    const bare: Layout = { forge: 1, base: { kind: 'blank', library: 'floor' }, pieces: [], spawns: [spawn('A', 0, 0, 0), spawn('B', 0, 0, 40)] };
    const unset = checkMap(bare, floorGround(2000), []);
    expect(unset.issues.filter((i) => i.kind === 'spawn-count')).toEqual([]);
    const set = checkMap({ ...bare, settings: { players: 16 }, spawns: [spawn('A', 0, 0, 0)] }, floorGround(2000), []);
    expect(set.issues.filter((i) => i.kind === 'spawn-count').map((i) => i.text).join(' ')).toContain('8 a side');
  });

  it('counts each team\'s spawns against the player setting', () => {
    const found = kinds([spawn('A', 0, 0, 0)], [], 16);
    const counts = found.issues.filter((i) => i.kind === 'spawn-count').map((i) => i.text);
    expect(counts[0]).toContain('Team A has 1 spawn');
    expect(counts[0]).toContain('16 players (8 a side)');
    expect(counts).toHaveLength(1);                                     // OT.R112: a side with none is `spawn-none`'s (36ddf4282)
    expect(found.issues.filter((i) => i.kind === 'spawn-none').map((i) => i.text)).toEqual(['There is no Terrorist spawn: place one with the Spawn Terrorist tool.']);
    const big = kinds([spawn('A', 0, 0, 0), spawn('B', 0, 0, 40)], [], 32);
    expect(big.issues.filter((i) => i.kind === 'spawn-count').map((i) => i.text).join(' ')).toContain('wants 32 start points');
  });

  it('flags a piece floating, buried, exactly overlapping, missing, or past the polygon budget', () => {
    const afloat = box(30, 46, -5, -5, 5, 5);
    const abury = box(-46, -30, -5, -5, 5, 5);
    const ground = layoutGround(floorGround(2000), [
      { owner: 'forge/piece_0', polys: afloat, m: I() },
      { owner: 'forge/piece_1', polys: abury, m: I(100) },
      { owner: 'forge/piece_2', polys: [poly(quad(0, -5, 200, 5, 210), 3)], m: I(0, 0, 200) },
      { owner: 'forge/piece_3', polys: [poly(quad(0, -5, 200, 5, 210), 3)], m: I(0, 0, 200) },
    ]);
    const pieces: CheckedPiece[] = [
      piece(0, I(), afloat, 'forge/piece_0'),
      piece(1, I(100), abury, 'forge/piece_1'),
      piece(2, I(0, 0, 200), [poly(quad(0, -5, -5, 5, 5), 3)], 'forge/piece_2'),
      piece(3, I(0, 0, 200), [poly(quad(0, -5, -5, 5, 5), 3)], 'forge/piece_3'),
      piece(4, I(300), null),
    ];
    pieces[4]!.asset = 'MP2:gone';
    const found = checkMap(layout([spawn('A', 0, 0, 400), spawn('B', 40, 0, 400)]), ground, pieces, PIECE_POLY_BUDGET + 1);
    const by = (kind: string) => found.issues.filter((i) => i.kind === kind);
    expect(by('piece-float').map((i) => i.text)).toEqual(['Piece 1 (MP2:crate) is floating off the floor.']);
    expect(by('piece-buried').map((i) => i.text)).toEqual(['Piece 2 (MP2:crate) is buried in the floor.']);
    expect(by('piece-overlap').map((i) => i.text)).toEqual(['Pieces 3 and 4 are in the same place.']);
    expect(by('missing').map((i) => i.text)).toEqual(['Piece 5 (MP2:gone) is not on this disc.']);
    expect(by('budget')[0]!.text).toContain(String(PIECE_POLY_BUDGET));
    expect(by('spawn-floor')).toEqual([]);
  });

  it('accepts a piece sunk into the floor, a corner on the floor, and notes a thin piece', () => {
    const sunk = box(-4, 12, -5, -5, 5, 5);
    const sunkGround = layoutGround(floorGround(2000), [{ owner: 'forge/piece_0', polys: sunk, m: I() }]);
    const sunkFound = checkMap(layout([spawn('A', 80, 0, 0), spawn('B', 80, 0, 40)]), sunkGround, [piece(0, I(), sunk, 'forge/piece_0')]);
    expect(sunkFound.issues.filter((i) => i.kind === 'piece-float' || i.kind === 'piece-buried')).toEqual([]);

    const wide = box(0, 16, -20, -20, 20, 20);
    const pad = poly(quad(0, 10, 10, 30, 30), 3);
    const holed = layoutGround(bareGround([pad]), [{ owner: 'forge/piece_0', polys: wide, m: I() }]);
    const corner = checkMap(
      layout([spawn('A', 20, 0, 20), spawn('B', 24, 0, 24)]),
      holed,
      [piece(0, I(), wide, 'forge/piece_0')],
    );
    expect(corner.issues.filter((i) => i.kind === 'piece-float' || i.kind === 'piece-buried')).toEqual([]);

    const pane = poly(new Float32Array([0, 30, -5, 0, 30, 5, 0, 50, 5, 0, 50, -5]), 2);
    const paneGround = layoutGround(floorGround(2000), [{ owner: 'forge/piece_0', polys: [pane], m: I() }]);
    const noted = checkMap(layout([spawn('A', 80, 0, 0), spawn('B', 80, 0, 40)]), paneGround, [piece(0, I(), [pane], 'forge/piece_0')]);
    expect(noted.issues.filter((i) => i.kind === 'piece-float')).toEqual([]);
    expect(noted.notes.some((n) => n.includes('thin or wall-mounted'))).toBe(true);
  });
});
