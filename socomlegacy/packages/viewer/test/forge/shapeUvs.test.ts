import { describe, expect, it } from 'vitest';
import { faceNormal, liveFaces } from '../../src/forge/geometry/editMesh';
import { blockMesh, type BlockFrame } from '../../src/forge/geometry/blockShapes';
import { fitToTargets } from '../../src/forge/geometry/texturing';

// The round shapes' texture mapping (a browser adaptation; the Forge's owner, 2026-12-04: "fix all the uv texturing for the basic
// shapes, such as spheres, spikes, torus"): each face's mapping fitted to its place on the shape's unrolled surface, so
// neighbouring faces meet and none is mirrored -- instead of each face world-aligned on its own.
const SIZE = 64;
const OPTS = { textureName: 't', size: () => [SIZE, SIZE] as const, scaleTexel: 1 };
const FLAT: BlockFrame = { origin: [0, 0, 0], u: [1, 0, 0], n: [0, 1, 0], v: [0, 0, 1] };

/** The largest gap, in texels, between two corners on one point whose uvs are within `near` of each other (seams left out). */
function worstGap(shape: Parameters<typeof blockMesh>[0], near = 6, maxCorners = 6): number {
  const m = blockMesh(shape, FLAT, [0, 0], [40, 40], 30, OPTS);
  const at = new Map<number, [number, number][]>();
  for (const f of liveFaces(m)) for (const c of m.faces[f]!.corners) {
    const list = at.get(m.cVert[c]!) ?? [];
    list.push([m.cUv[c * 2]! * SIZE, m.cUv[c * 2 + 1]! * SIZE]);
    at.set(m.cVert[c]!, list);
  }
  let worst = 0;
  for (const list of at.values()) if (list.length <= maxCorners) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const d = Math.hypot(list[i]![0] - list[j]![0], list[i]![1] - list[j]![1]);
    if (d < near) worst = Math.max(worst, d);
  }
  return worst;
}

describe('round shapes are textured as their unrolled surface', () => {
  it('a fit gives a triangle exactly the texels asked of it, never mirrored', () => {
    const m = fitToTargets([[0, 0, 0], [0, 10, 0], [10, 0, 0]], [[0, 10], [0, 0], [10, 10]]);
    expect(m).not.toBeNull();
    const uv = (p: number[]): [number, number] => [p[0]! * m!.u[0] + p[1]! * m!.u[1] + p[2]! * m!.u[2], p[0]! * m!.v[0] + p[1]! * m!.v[1] + p[2]! * m!.v[2]]
      .map((d, k) => d / (k ? m!.scaleV : m!.scaleU) + (k ? m!.shiftV : m!.shiftU)) as [number, number];
    // Faces -z (CCW from in front): u right and v down as asked, so no turn.
    const got = [[0, 0, 0], [0, 10, 0], [10, 0, 0]].map(uv);
    expect(got[1]![1]).toBeCloseTo(0, 6);
    expect(got[0]![1]).toBeCloseTo(10, 6);
    expect(Math.abs(got[2]![0] - got[0]![0])).toBeCloseTo(10, 6);
  });

  it('the developable sides meet exactly: cylinder, pipe, spike, arch', () => {
    for (const shape of ['cylinder', 'pipe', 'spike', 'arch'] as const) expect(worstGap(shape), shape).toBeLessThan(1e-6);
  });

  it('the cube sphere and the torus meet within a few texels (one flat mapping a face on a doubly curved surface)', () => {
    expect(worstGap('sphere')).toBeLessThan(2);
    expect(worstGap('torus')).toBeLessThan(4);
  });

  it('a lat-long sphere meets exactly and wraps its texture once, pole to pole', () => {
    // Its band quads split in two (2026-12-04, "the cube sphere with lat-long as an option"): each triangle its exact place.
    const m = blockMesh('sphere', FLAT, [0, 0], [40, 40], 40, OPTS, undefined, { mapping: 'latlong' });
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const f of liveFaces(m)) for (const c of m.faces[f]!.corners) {
      minU = Math.min(minU, m.cUv[c * 2]!); maxU = Math.max(maxU, m.cUv[c * 2]!);
      minV = Math.min(minV, m.cUv[c * 2 + 1]!); maxV = Math.max(maxV, m.cUv[c * 2 + 1]!);
    }
    expect(maxU - minU).toBeCloseTo(1, 6);
    expect(maxV - minV).toBeCloseTo(1, 6);
    const at = new Map<number, [number, number][]>();
    for (const f of liveFaces(m)) for (const c of m.faces[f]!.corners) {
      const list = at.get(m.cVert[c]!) ?? [];
      list.push([m.cUv[c * 2]!, m.cUv[c * 2 + 1]!]);
      at.set(m.cVert[c]!, list);
    }
    // Every point off the poles and the seam: all its corners on one place.
    for (const list of at.values()) if (list.length <= 6) for (const [u, v] of list) {
      const near = list.filter(([u2, v2]) => Math.hypot(u - u2, v - v2) < 0.05);
      for (const [u2, v2] of near) expect(Math.hypot(u - u2, v - v2)).toBeLessThan(1e-9);
    }
  });

  it('a sloped face is textured in its own plane, never stretched: ramp, roof, pyramid', () => {
    // 2026-12-05 ("yes" to: "Ramp, Roof slopes, Pyramid sides ... stretched along the slope"): the nearest axis plane's
    // axes laid onto the face -- each axis in the face and one texel a `scaleTexel` along it.
    const cases: [Parameters<typeof blockMesh>[0], Record<string, string>?][] = [['ramp'], ['roof'], ['roof', { style: 'shed' }], ['pyramid']];
    for (const [shape, settings] of cases) {
      const m = blockMesh(shape, FLAT, [0, 0], [40, 40], 30, OPTS, undefined, settings);
      let sloped = 0;
      for (const f of liveFaces(m)) {
        const mp = m.faces[f]!.mapping!;
        const n = faceNormal(m, f);
        if (Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])) < 1 - 1e-6) sloped++;
        const label = `${shape} ${settings?.['style'] ?? ''} face ${f}`;
        expect(Math.abs(mp.u[0] * n[0] + mp.u[1] * n[1] + mp.u[2] * n[2]), label).toBeLessThan(1e-9);
        expect(Math.abs(mp.v[0] * n[0] + mp.v[1] * n[1] + mp.v[2] * n[2]), label).toBeLessThan(1e-9);
        expect(Math.hypot(...mp.u), label).toBeCloseTo(1, 9);
        expect(Math.hypot(...mp.v), label).toBeCloseTo(1, 9);
        expect(mp.u[0] * mp.v[0] + mp.u[1] * mp.v[1] + mp.u[2] * mp.v[2], label).toBeCloseTo(0, 9);
      }
      expect(sloped, shape).toBeGreaterThan(0);
    }
  });

  it('a spike is its cone unrolled: neighbouring sides meet along the whole edge, the tip included', () => {
    const m = blockMesh('spike', FLAT, [0, 0], [40, 40], 30, OPTS);
    const texel = (f: number, v: number): [number, number] => {
      const mp = m.faces[f]!.mapping!;
      const p = [m.verts[v * 3]!, m.verts[v * 3 + 1]!, m.verts[v * 3 + 2]!];
      return [(p[0]! * mp.u[0] + p[1]! * mp.u[1] + p[2]! * mp.u[2]) / mp.scaleU + mp.shiftU, (p[0]! * mp.v[0] + p[1]! * mp.v[1] + p[2]! * mp.v[2]) / mp.scaleV + mp.shiftV];
    };
    // Each side edge (the tip to a foot point), as each of its two faces places its ends.
    const byEdge = new Map<string, number[]>();
    for (const f of liveFaces(m)) {
      const vs = m.faces[f]!.corners.map((c) => m.cVert[c]!);
      if (vs.length !== 3) continue;
      for (let i = 0; i < 3; i++) {
        const a = vs[i]!, b = vs[(i + 1) % 3]!;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        byEdge.set(key, [...(byEdge.get(key) ?? []), f]);
      }
    }
    let shared = 0, worst = 0;
    for (const [key, fs] of byEdge) {
      if (fs.length !== 2) continue;
      const [a, b] = key.split(',').map(Number) as [number, number];
      const gap = Math.max(...[a, b].map((v) => Math.hypot(texel(fs[0]!, v)[0] - texel(fs[1]!, v)[0], texel(fs[0]!, v)[1] - texel(fs[1]!, v)[1])));
      if (gap > 6) continue;                                // the one closing seam
      shared++;
      worst = Math.max(worst, gap);
    }
    expect(shared).toBeGreaterThan(8);
    expect(worst).toBeLessThan(1e-6);
  });

  it('a cube sphere’s middle band and the patches over and under its front run on: one closing seam round the middle', () => {
    const m = blockMesh('sphere', FLAT, [0, 0], [40, 40], 30, OPTS);
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < m.verts.length / 3; v++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, m.verts[v * 3 + k]!); hi[k] = Math.max(hi[k]!, m.verts[v * 3 + k]!); }
    const c = [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2), r = [0, 1, 2].map((k) => (hi[k]! - lo[k]!) / 2);
    lo = []; hi = [];
    const at = new Map<number, [number, number][]>();
    for (const f of liveFaces(m)) for (const k of m.faces[f]!.corners) {
      const list = at.get(m.cVert[k]!) ?? [];
      list.push([m.cUv[k * 2]! * SIZE, m.cUv[k * 2 + 1]! * SIZE]);
      at.set(m.cVert[k]!, list);
    }
    const spread = (list: [number, number][]): number => Math.max(...list.flatMap((a) => list.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
    let equator = 0;
    for (const [v, list] of at) {
      const d = [0, 1, 2].map((k) => (m.verts[v * 3 + k]! - c[k]!) / r[k]!);
      // On the middle, but not where its last patch (-x) meets its first (+z).
      if (Math.abs(d[1]!) > 1e-6 || (d[0]! < -1e-6 && d[2]! > 1e-6 && Math.abs(d[0]! + d[2]!) < 1e-6)) continue;
      equator++;
      expect(spread(list), `equator point ${d.map((x) => x.toFixed(2))}`).toBeLessThan(2);
    }
    expect(equator).toBeGreaterThan(8);
    // The middles of the front patch's top and bottom edges: the front and the patch over (under) it as one.
    for (const sy of [1, -1]) {
      const want = [c[0]!, c[1]! + (sy * r[1]!) / Math.SQRT2, c[2]! + r[2]! / Math.SQRT2];
      const hit = [...at.keys()].find((v) => [0, 1, 2].every((k) => Math.abs(m.verts[v * 3 + k]! - want[k]!) < 1e-4));
      expect(hit, `front edge ${sy}`).toBeDefined();
      expect(spread(at.get(hit!)!), `front edge ${sy}`).toBeLessThan(2);
    }
  });

  it('no face of a round shape shows its texture mirrored', () => {
    for (const shape of ['cylinder', 'pipe', 'spike', 'sphere', 'torus', 'column', 'arch'] as const) {
      const m = blockMesh(shape, FLAT, [0, 0], [40, 40], 30, OPTS);
      for (const f of liveFaces(m)) {
        const mp = m.faces[f]!.mapping!;
        const n = faceNormal(m, f);
        const c = [mp.u[1] * mp.v[2] - mp.u[2] * mp.v[1], mp.u[2] * mp.v[0] - mp.u[0] * mp.v[2], mp.u[0] * mp.v[1] - mp.u[1] * mp.v[0]];
        expect(c[0]! * n[0] + c[1]! * n[1] + c[2]! * n[2], `${shape} face ${f}`).toBeLessThanOrEqual(1e-6);
      }
    }
  });
});
