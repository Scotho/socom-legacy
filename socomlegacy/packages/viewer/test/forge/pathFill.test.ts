import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { alongAxis, fillRun, offsetPoints, pathRandom, pathRuns, pieceAt, pieceStretch, pieceTurn, slotNudge, slotVariety, trimPoints, groundYsWithout, pathSeat, pathFootprint, PATH_SEAT_REACH, pieceAsClutter, groundNormal, slotSkipped, rowOffsets, tooSteep, slotAtEnds } from '../../src/forge/pathFill';

/** The Path tool's fill (2026-12-12: "create a whole fence around a perimiter ... without copy/pasting seperate objects"). */
describe('the path fill', () => {
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

  it('runs from each point to the next, the last back to the first when closed, an empty run passed over', () => {
    const pts = [v(0, 0, 0), v(10, 0, 0), v(10, 0, 0), v(10, 0, 10)];
    expect(pathRuns(pts, false).map(([a, b]) => [a.toArray(), b.toArray()])).toEqual([[[0, 0, 0], [10, 0, 0]], [[10, 0, 0], [10, 0, 10]]]);
    expect(pathRuns(pts, true)).toHaveLength(3);
    expect(pathRuns([v(0, 0, 0), v(5, 0, 0)], true)).toHaveLength(1);   // two points closed: one run, not there and back
  });

  it('stretch: whole pieces, as many as fit nearest, each stretched to end at the point', () => {
    const s = fillRun(v(0, 0, 0), v(25, 0, 0), 10, 'stretch', false);
    expect(s).toHaveLength(3);                                  // 2.5 pieces: 3 (rounded), each 25/3 long
    expect(s[0]!.stretch).toBeCloseTo(25 / 30, 9);
    expect(s.map((x) => x.at.x)).toEqual([25 / 6, 25 / 2, (25 * 5) / 6].map((x) => expect.closeTo(x, 9)));
    expect(s.every((x) => x.dir.equals(v(1, 0, 0)))).toBe(true);
    expect(fillRun(v(0, 0, 0), v(4, 0, 0), 10, 'stretch', false)).toHaveLength(1);   // shorter than a piece: one, squeezed
  });

  it('repeat: pieces at their own length from the start, the gap left at the end', () => {
    const s = fillRun(v(0, 0, 0), v(0, 0, 25), 10, 'repeat', false);
    expect(s).toHaveLength(2);
    expect(s.map((x) => x.stretch)).toEqual([1, 1]);
    expect(s.map((x) => x.at.z)).toEqual([5, 15]);
  });

  it('spacing (2026-12-12): stretch leaves the gap between pieces, still ending at the point', () => {
    // 25 long, pieces of 10 with a gap of 2: 25/12 rounds to 2 slots of 12.5, each piece 10.5 long, 1 of gap at each end.
    const s = fillRun(v(0, 0, 0), v(25, 0, 0), 10, 'stretch', false, 2);
    expect(s).toHaveLength(2);
    expect(s[0]!.stretch).toBeCloseTo(1.05, 9);
    expect(s.map((x) => x.at.x)).toEqual([6.25, 18.75].map((x) => expect.closeTo(x, 9)));
    // A negative spacing overlaps them: 30 long, pieces of 10 overlapping 2 -> 4 slots of 7.5, each piece 9.5.
    const o = fillRun(v(0, 0, 0), v(30, 0, 0), 10, 'stretch', false, -2);
    expect(o).toHaveLength(4);
    expect(o[0]!.stretch).toBeCloseTo(0.95, 9);
  });

  it('spacing: repeat keeps the pieces at their own length, the gap between them, from the start', () => {
    // 25 long, pieces of 10 with a gap of 3: 10 + 3 + 10 = 23 fits, a third would not.
    const s = fillRun(v(0, 0, 0), v(0, 0, 25), 10, 'repeat', false, 3);
    expect(s.map((x) => x.at.z)).toEqual([5, 18]);
    expect(s.map((x) => x.stretch)).toEqual([1, 1]);
  });

  it('spaced: pieces at their own length, one on each point, evened out so the gaps are near the spacing', () => {
    // 25 long, pieces of 1 with a gap of 4 (a pitch of 5): 5 slots, one on the start, none on the end (the next run's).
    const s = fillRun(v(0, 0, 0), v(25, 0, 0), 1, 'spaced', false, 4);
    expect(s.map((x) => x.at.x)).toEqual([0, 5, 10, 15, 20].map((x) => expect.closeTo(x, 9)));
    expect(s.every((x) => x.stretch === 1)).toBe(true);
    // 26 long: still 5 slots, 5.2 apart (the gaps evened out, not one short gap left over).
    expect(fillRun(v(0, 0, 0), v(26, 0, 0), 1, 'spaced', false, 4).map((x) => x.at.x)).toEqual([0, 5.2, 10.4, 15.6, 20.8].map((x) => expect.closeTo(x, 9)));
    // The last run of an open path: one on its end too.
    expect(fillRun(v(0, 0, 0), v(25, 0, 0), 1, 'spaced', false, 4, true).map((x) => x.at.x).at(-1)).toBeCloseTo(25, 9);
    // Shorter than a pitch: the one on the start.
    expect(fillRun(v(0, 0, 0), v(2, 0, 0), 1, 'spaced', false, 4)).toHaveLength(1);
  });

  it('upright: the run measured flat (the pieces stand on the ground); tilted: along the slope', () => {
    const flat = fillRun(v(0, 0, 0), v(30, 40, 0), 10, 'stretch', false);
    expect(flat).toHaveLength(3);                                // 30 across the ground
    expect(flat[0]!.dir.y).toBe(0);
    const tilted = fillRun(v(0, 0, 0), v(30, 40, 0), 10, 'stretch', true);
    expect(tilted).toHaveLength(5);                              // 50 up the slope
    expect(tilted[0]!.dir.y).toBeCloseTo(0.8, 9);
    expect(tilted[2]!.at.toArray()).toEqual([15, 20, 0].map((x) => expect.closeTo(x, 9)));
  });

  it("turns a piece so its length runs along the run: its longer side's axis, a turn on top, tilted to the slope", () => {
    const x = new Vector3(1, 0, 0), z = new Vector3(0, 0, 1);
    // Length along x, the run along +z: x taken to +z.
    expect(x.clone().applyQuaternion(pieceTurn(v(0, 0, 1), 'x', [0, 0, 0], false)).toArray()).toEqual([0, 0, 1].map((n) => expect.closeTo(n, 9)));
    // Length along z, the run along +x.
    expect(z.clone().applyQuaternion(pieceTurn(v(1, 0, 0), 'z', [0, 0, 0], false)).toArray()).toEqual([1, 0, 0].map((n) => expect.closeTo(n, 9)));
    // A turn of 180: the piece faces the other way, its length still along the run.
    expect(x.clone().applyQuaternion(pieceTurn(v(1, 0, 0), 'x', [0, 180, 0], false)).toArray()).toEqual([-1, 0, 0].map((n) => expect.closeTo(n, 9)));
    // Tilted: up the slope; upright, its up stays up.
    const dir = v(3, 4, 0).normalize();
    expect(x.clone().applyQuaternion(pieceTurn(dir, 'x', [0, 0, 0], true)).toArray()).toEqual([0.6, 0.8, 0].map((n) => expect.closeTo(n, 9)));
    expect(new Vector3(0, 1, 0).applyQuaternion(pieceTurn(dir, 'x', [0, 0, 0], false)).toArray()).toEqual([0, 1, 0].map((n) => expect.closeTo(n, 9)));
  });

  it('several pieces: alternated slot by slot along the whole path; each stretched to its slot (Stretch) or at its own length', () => {
    expect([0, 1, 2, 3, 4].map((k) => pieceAt(['A', 'B', 'C'], k))).toEqual(['A', 'B', 'C', 'A', 'B']);
    expect(pieceAt(['A'], 7)).toBe('A');
    // The slots are measured with the first piece (10 long); a slot stretched 1.2 is 12 long: a piece 8 long stretched 1.5.
    expect(pieceStretch('stretch', 1.2, 10, 8)).toBeCloseTo(1.5, 9);
    expect(pieceStretch('repeat', 1, 10, 8)).toBe(1);
    expect(pieceStretch('spaced', 1, 10, 8)).toBe(1);
  });

  it('side offset (2026-12-12): the path moved across the ground to the right of its way (left where negative), corners mitred, heights kept', () => {
    const r = (ps: Vector3[]): number[][] => ps.map((p) => p.toArray().map((n) => Math.round(n * 1000) / 1000));
    // Along +x, its right is +z (seen from above, y up); an L turning to +z: the corner pushed in on both runs at once.
    const open = [v(0, 3, 0), v(10, 3, 0), v(10, 5, 10)];
    expect(r(offsetPoints(open, false, 2))).toEqual([[0, 3, 2], [8, 3, 2], [8, 5, 10]]);
    expect(r(offsetPoints(open, false, -2))).toEqual([[0, 3, -2], [12, 3, -2], [12, 5, 10]]);
    expect(offsetPoints(open, false, 0).map((p) => p.toArray())).toEqual(open.map((p) => p.toArray()));
    // Closed: its first and last corners mitred too (a square drawn one way pushed in, the other way out).
    const square = [v(0, 0, 0), v(10, 0, 0), v(10, 0, 10), v(0, 0, 10)];
    expect(r(offsetPoints(square, true, 1))).toEqual([[1, 0, 1], [9, 0, 1], [9, 0, 9], [1, 0, 9]]);
    // A hairpin's mitre is held to four times the offset, not thrown off to the far distance.
    const pin = offsetPoints([v(0, 0, 0), v(10, 0, 0), v(0, 0, 0.01)], false, 1);
    expect(pin[1]!.distanceTo(v(10, 0, 0))).toBeLessThanOrEqual(4 + 1e-9);
  });

  it('rotate X / Y / Z (2026-12-12: "make it a rotate with also x/y/z widget"): in the path\'s own frame, X along the run, Y up, Z to its right; the same whichever side is the piece\'s long one', () => {
    const up = new Vector3(0, 1, 0), x = new Vector3(1, 0, 0);
    const on = (vec: Vector3, q: ReturnType<typeof pieceTurn>): number[] => vec.clone().applyQuaternion(q).toArray();
    // X: a roll about the run (+x): its up leans to the right (+z).
    for (const long of ['x', 'z'] as const) expect(on(up, pieceTurn(v(1, 0, 0), long, [90, 0, 0], false))).toEqual([0, 0, 1].map((n) => expect.closeTo(n, 9)));
    // Z: about the run's right: its length tipped up off the ground.
    expect(on(x, pieceTurn(v(1, 0, 0), 'x', [0, 0, 30], false))).toEqual([Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0].map((n) => expect.closeTo(n, 9)));
    // On a run along +z the frame turns with it: X rolls about +z, its up leaning to the run's right (-x).
    expect(on(up, pieceTurn(v(0, 0, 1), 'x', [90, 0, 0], false))).toEqual([-1, 0, 0].map((n) => expect.closeTo(n, 9)));
    // Y any angle, not quarters alone.
    expect(on(x, pieceTurn(v(1, 0, 0), 'x', [0, 45, 0], false))).toEqual([Math.SQRT1_2, 0, -Math.SQRT1_2].map((n) => expect.closeTo(n, 9)));
  });

  it('random variety (2026-12-12): a seed gives the same draws again; each slot a pick, a turn and a scale within their ranges', () => {
    const draws = (seed: number): number[] => { const r = pathRandom(seed); return Array.from({ length: 6 }, () => r()); };
    expect(draws(7)).toEqual(draws(7));
    expect(draws(7)).not.toEqual(draws(8));
    expect(draws(7).every((n) => n >= 0 && n < 1)).toBe(true);
    const run = (opts: Parameters<typeof slotVariety>[2]) => { const r = pathRandom(42); return Array.from({ length: 200 }, () => slotVariety(r, 3, opts)); };
    // Each range a min and a max per axis (2026-12-12: "we should also have min/max for random offset,rotate,and scale").
    const none = { randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]] } as const;
    const opts = { randomRotate: [[-10, 20, 0], [10, 45, 0]], randomScale: [[0.8, 1, 0.5], [1.25, 2, 0.5]] } as const;
    const v = run(opts);
    expect(new Set(v.map((x) => x.pick))).toEqual(new Set([0, 1, 2]));
    expect(v.every((x) => x.rotate[0] >= -10 && x.rotate[0] <= 10 && x.rotate[1] >= 20 && x.rotate[1] <= 45 && x.rotate[2] === 0)).toBe(true);
    expect(v.every((x) => x.scale[0] >= 0.8 && x.scale[0] <= 1.25 && x.scale[1] >= 1 && x.scale[1] <= 2 && x.scale[2] === 0.5)).toBe(true);
    expect(v.some((x) => x.scale[0] !== v[0]!.scale[0])).toBe(true);
    // One draw for the scale's three axes: a piece keeps its proportions where Min and Max are each the same on all three.
    const even = run({ ...none, randomScale: [[0.5, 0.5, 0.5], [2, 2, 2]] });
    expect(even.every((x) => x.scale[0] === x.scale[1] && x.scale[1] === x.scale[2])).toBe(true);
    // Each slot draws the same count whatever is turned on: changing the turn keeps the picks as they were.
    expect(run(none).map((x) => x.pick)).toEqual(v.map((x) => x.pick));
    expect(run(none).every((x) => x.scale.every((c) => c === 1) && x.rotate.every((c) => c === 0))).toBe(true);
    // Draws as they were before the min and max: a range of -R to R draws what R did either way.
    const r1 = pathRandom(9), r2 = pathRandom(9);
    const now = slotVariety(r1, 2, { randomRotate: [[-30, 0, 0], [30, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]] });
    r2(); const d = r2();
    expect(now.rotate[0]).toBeCloseTo((d * 2 - 1) * 30, 9);
  });

  it('random offset (2026-12-12): its own draws from the same seed, so turning it on moves pieces and reshuffles nothing else', () => {
    const draws = (r: () => number): number[] => Array.from({ length: 6 }, () => r());
    expect(draws(pathRandom(7, 0))).toEqual(draws(pathRandom(7)));      // the variety's own draws as they were
    expect(draws(pathRandom(7, 1))).toEqual(draws(pathRandom(7, 1)));
    expect(draws(pathRandom(7, 1))).not.toEqual(draws(pathRandom(7)));
    const r = pathRandom(3, 1);
    const n = Array.from({ length: 200 }, () => slotNudge(r, [[-4, 0, 1], [4, 0, 1.5]]));
    expect(n.every((x) => Math.abs(x[0]) <= 4 && x[1] === 0 && x[2] >= 1 && x[2] <= 1.5)).toBe(true);
    expect(n.some((x) => x[0] < -1) && n.some((x) => x[0] > 1)).toBe(true);   // either way
    // Three draws a slot whatever is turned on.
    const a = pathRandom(3, 1), b = pathRandom(3, 1);
    slotNudge(a, [[0, 0, 0], [0, 0, 0]]); slotNudge(b, [[-9, -9, -9], [9, 9, 9]]);
    expect(a()).toBe(b());
  });

  it('trim (2026-12-12): an open path shortened at its start and end along its line; nothing left where they meet', () => {
    const r = (ps: Vector3[] | null): number[][] | null => ps && ps.map((p) => p.toArray().map((n) => Math.round(n * 1000) / 1000));
    const pts = [v(0, 0, 0), v(10, 0, 0), v(10, 0, 10)];
    expect(r(trimPoints(pts, 0, 0))).toEqual([[0, 0, 0], [10, 0, 0], [10, 0, 10]]);
    expect(r(trimPoints(pts, 3, 4))).toEqual([[3, 0, 0], [10, 0, 0], [10, 0, 6]]);
    // Past a corner: the runs before it gone.
    expect(r(trimPoints(pts, 12, 0))).toEqual([[10, 0, 2], [10, 0, 10]]);
    expect(r(trimPoints(pts, 0, 15))).toEqual([[0, 0, 0], [5, 0, 0]]);
    expect(trimPoints(pts, 12, 8)).toBeNull();
    expect(trimPoints(pts, 20, 0)).toBeNull();
  });

  it('a turn of 90 or 270 lays the other side along the run', () => {
    expect(alongAxis('x', 0)).toBe('x');
    expect(alongAxis('x', 90)).toBe('z');
    expect(alongAxis('z', 270)).toBe('x');
    expect(alongAxis('z', 180)).toBe('z');
    // Any Y: the side nearest along the run (to the nearest quarter).
    expect(alongAxis('x', 30)).toBe('x');
    expect(alongAxis('x', 80)).toBe('z');
    expect(alongAxis('x', -100)).toBe('z');
    expect(alongAxis('x', 170)).toBe('x');
  });
  it('seats an upright piece on the ground grid under it (2026-12-12: "it freezes for a second"): the highest surface within reach above, none: where it is', () => {
    const asked: number[][] = [];
    const probe = (x: number, z: number): number[] => { asked.push([x, z]); return [-50, 4, 180, 260]; };
    // Barely above the line (2026-12-16: "start the ray cast from just above the spline point"): a roof 170 over it, or
    // an awning 20 over it, never taken; ground however far below taken.
    expect(pathSeat(new Vector3(3, 10, 7), probe).toArray()).toEqual([3, 4, 7]);
    expect(pathSeat(new Vector3(3, 177, 7), probe).toArray()).toEqual([3, 180, 7]);  // within PATH_SEAT_REACH (5) above it
    expect(pathSeat(new Vector3(3, 160, 7), probe).toArray()).toEqual([3, 4, 7]);    // 180 is 20 over it: not its ground
    expect(asked).toEqual([[3, 7], [3, 7], [3, 7]]);
    expect(pathSeat(new Vector3(3, 10, 7), () => []).toArray()).toEqual([3, 10, 7]);
    expect(pathSeat(new Vector3(3, 100, 7), () => [-300]).toArray()).toEqual([3, -300, 7]);   // over open air: the street
    // Its footprint (2026-12-16: "Make the change"): half over a ledge's edge, the ledge under its other half taken.
    const ledge = (x: number): number[] => (x >= 0 ? [-300, 100] : [-300]);
    expect(pathSeat(new Vector3(-1, 100, 0), (x) => ledge(x)).toArray()).toEqual([-1, -300, 0]);
    expect(pathSeat(new Vector3(-1, 100, 0), (x) => ledge(x), PATH_SEAT_REACH, pathFootprint(new Vector3(-1, 100, 0), new Vector3(1, 0, 0), 10, 5)).toArray()).toEqual([-1, 100, 0]);
    // Nine places: its centre, corners and sides' middles, a little in from its edges, turned with it.
    const fp = pathFootprint(new Vector3(0, 0, 0), new Vector3(0, 0, 1), 10, 4);
    expect(fp).toHaveLength(9);
    expect(fp[0]).toEqual([0, 0]);
    expect(Math.max(...fp.map(([, z]) => z))).toBeCloseTo(9.5);
    expect(Math.max(...fp.map(([x]) => Math.abs(x)))).toBeCloseTo(3.8);
  });
  it("the editor's own ground grid read without the path's own pieces (2026-12-12: no grid made for a drag): their hits left out", () => {
    const hits = [{ y: 0, owner: { path: 'map/floor' } }, { y: 3, owner: { path: 'forge/piece_4' } }, { y: 6, owner: { path: 'forge/piece_9' } }];
    expect(groundYsWithout(hits, (owner) => owner === 'forge/piece_4')).toEqual([0, 6]);
    expect(groundYsWithout(hits, () => false)).toEqual([0, 3, 6]);
  });

  it('Place as Clutter (2026-12-13): a disc prop scaled evenly is clutter; a pack piece or block, or one scaled unevenly, stays a prop', () => {
    const even = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
    const uneven = [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(pieceAsClutter('clutter', true, even)).toBe(true);
    expect(pieceAsClutter('clutter', false, even)).toBe(false);   // no model on the disc: no clutter record
    expect(pieceAsClutter('clutter', true, uneven)).toBe(false);  // clutter holds one scale (`Piece.clutter`)
    expect(pieceAsClutter('prop', true, even)).toBe(false);
  });
});

describe('groundNormal (2026-12-13: "align to surface normal")', () => {
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  it('reads the ground\'s slope under the piece across its footprint: along its run and across it', () => {
    const plane = (x: number, z: number): number => 0.5 * x + 0 * z;
    const n = groundNormal(plane, v(10, 5, 0), v(1, 0, 0), 4, 2);
    const want = v(-0.5, 1, 0).normalize();
    expect(n.toArray()).toEqual(want.toArray().map((x) => expect.closeTo(x, 9)));
    // Run along z on ground rising in z: the same tilt about the run's right.
    const nz = groundNormal((x, z) => -0.25 * z, v(0, 0, 0), v(0, 0, 2), 3, 1);
    expect(nz.toArray()).toEqual(v(0, 1, 0.25).normalize().toArray().map((x) => expect.closeTo(x, 9)));
    // Flat ground: straight up.
    expect(groundNormal(() => 7, v(0, 7, 0), v(1, 0, 1), 2, 2).toArray()).toEqual([0, 1, 0].map((x) => expect.closeTo(x, 9)));
  });
});

describe('Gaps, Rows, Max slope, Turn with path (2026-12-13: "ok do 4 - 8")', () => {
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  it('Gaps: N on, M off along the path; none off, every slot laid', () => {
    expect(Array.from({ length: 11 }, (_, k) => slotSkipped(k, [4, 1]))).toEqual([false, false, false, false, true, false, false, false, false, true, false]);
    expect(Array.from({ length: 5 }, (_, k) => slotSkipped(k, [1, 0]))).toEqual([false, false, false, false, false]);
    expect(Array.from({ length: 6 }, (_, k) => slotSkipped(k, [1, 2]))).toEqual([false, true, true, false, true, true]);
  });
  it('Rows: that many lines Spacing apart, centred on the path', () => {
    expect(rowOffsets([1, 50])).toEqual([0]);
    expect(rowOffsets([2, 30])).toEqual([-15, 15]);
    expect(rowOffsets([3, 10])).toEqual([-10, 0, 10]);
  });
  it('Max slope: ground steeper than it, degrees from flat; 90 none', () => {
    const at = (deg: number): Vector3 => v(Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180), 0);
    expect(tooSteep(at(20), 30)).toBe(false);
    expect(tooSteep(at(40), 30)).toBe(true);
    expect(tooSteep(at(89), 90)).toBe(false);
    expect(tooSteep(v(0, 1, 0), 0)).toBe(false);
  });
  it('Turn with path off: every piece keeps one heading, the run\'s slope still followed where it tilts', () => {
    const q = pieceTurn(v(0, 0, 1), 'x', [0, 0, 0], false, v(1, 0, 0));
    expect(v(1, 0, 0).applyQuaternion(q).toArray()).toEqual([1, 0, 0].map((x) => expect.closeTo(x, 9)));
    const up = pieceTurn(v(0, 0.6, 0.8), 'x', [0, 30, 0], false, v(1, 0, 0));
    expect(up.angleTo(pieceTurn(v(1, 0, 0), 'x', [0, 30, 0], false))).toBeCloseTo(0, 9);
  });
});

describe('Skip (2026-12-13: "rename Trim to Inset and add Skip")', () => {
  it('the first and last slots of a row left out; more than there are, none laid', () => {
    expect(Array.from({ length: 6 }, (_, j) => slotAtEnds(j, 6, [1, 2]))).toEqual([true, false, false, false, true, true]);
    expect(Array.from({ length: 4 }, (_, j) => slotAtEnds(j, 4, [0, 0]))).toEqual([false, false, false, false]);
    expect(Array.from({ length: 3 }, (_, j) => slotAtEnds(j, 3, [2, 2]))).toEqual([true, true, true]);
  });
});
