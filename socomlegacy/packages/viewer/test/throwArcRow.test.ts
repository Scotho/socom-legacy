import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type BufferAttribute, type LineSegments, type Mesh, PerspectiveCamera, Vector3 } from 'three';
import type { Grid } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * The held throw's arc as thick as the original's (research 85 §11): the original draws it as GS lines (`PRIM` 0x49,
 * `FUN_00360030`), one row of its 448-row frame, stretched with the frame over the whole screen. So on a picture of any
 * height the line is a 448th of it: 2.4 pixels at 1080 rows, 3.2 at 1440, 4.8 at 2160. A line of the page's own is one
 * pixel of the drawing buffer whatever its size. The PS2 picture is 448 rows itself and keeps the line.
 */
const snap = (): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0,
} as PlaySnapshot);

/** The third-person camera's place behind the SEAL, looking a little down the throw. */
function cameraFor(aspect: number, fov = 50): PerspectiveCamera {
  const c = new PerspectiveCamera(fov, aspect, 1, 40000);
  c.position.set(104, 76, 236);
  c.lookAt(104, 60, 0);
  c.updateMatrixWorld();
  return c;
}

/** The same arc seen from the side, where it lies flat across the screen. */
function sideCamera(): PerspectiveCamera {
  const c = new PerspectiveCamera(50, 16 / 9, 1, 40000);
  c.position.set(500, 90, 60);
  c.lookAt(100, 70, 60);
  c.updateMatrixWorld();
  return c;
}

function held(camera: () => PerspectiveCamera | null, rows?: number): GrenadeThrower {
  const g = new GrenadeThrower({ grid: (): Grid | null => null, snapshot: snap, view: () => 'third', arcCamera: camera, ...(rows !== undefined ? { pictureRows: () => rows } : {}) });
  g.select('M67');
  g.update(1 / 60);
  g.pull();
  for (let i = 0; i < 30; i++) g.update(1 / 60);
  return g;
}

const lineOf = (g: GrenadeThrower): LineSegments => g.object.getObjectByName('throwArc') as LineSegments;
const ribbonOf = (g: GrenadeThrower): Mesh => g.object.getObjectByName('throwArcRow') as Mesh;

interface Quad { corners: { x: number; y: number }[]; alpha: number; rgb: number[] }
/** The ribbon's drawn quads on a buffer of `width` by `height` pixels, a quad's corners in the order p-, p+, q+, q-. */
function quads(mesh: Mesh, camera: PerspectiveCamera, width: number, height: number): Quad[] {
  const pos = mesh.geometry.getAttribute('position') as BufferAttribute, col = mesh.geometry.getAttribute('color') as BufferAttribute;
  const n = mesh.geometry.drawRange.count / 6, out: Quad[] = [];
  for (let i = 0; i < n; i++) {
    const corners = [0, 1, 2, 3].map((k) => {
      const v = new Vector3().fromBufferAttribute(pos, i * 4 + k).add(mesh.position).project(camera);
      return { x: (v.x * 0.5 + 0.5) * width, y: (v.y * 0.5 + 0.5) * height };
    });
    out.push({ corners, alpha: col.getW(i * 4), rgb: [col.getX(i * 4), col.getY(i * 4), col.getZ(i * 4)] });
  }
  return out;
}
/** A quad's thickness at each end: up the screen on a flat segment, across it on a steep one (as a GS line steps). */
const thickness = (q: Quad): [number, number] => {
  const [a, b, c, d] = q.corners as [Quad['corners'][0], Quad['corners'][0], Quad['corners'][0], Quad['corners'][0]];
  return [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - d.x, c.y - d.y)];
};

describe('the held throw\'s arc is one of the original\'s 448 rows thick, whatever the screen', () => {
  for (const [name, width, height, rows] of [
    ['1080', 1920, 1080, 2.41], ['1440', 2560, 1440, 3.21], ['4K', 3840, 2160, 4.82],
    ['720 at a pixel ratio of 1.25', 1600, 900, 2.01], ['a tall window', 900, 1200, 2.68],
  ] as const) {
    it(`${name}: ${rows} pixels at every segment`, () => {
      const camera = cameraFor(width / height), g = held(() => camera);
      const all = quads(ribbonOf(g), camera, width, height);
      expect(all.length).toBeGreaterThan(60);
      for (const q of all) for (const t of thickness(q)) expect(t).toBeCloseTo(height / 448, 2);
      expect(height / 448).toBeCloseTo(rows, 2);
      expect(lineOf(g).visible).toBe(false);
      expect(ribbonOf(g).visible).toBe(true);
    });
  }

  it('a window resized and a view zoomed while the throw is held: the next frame is a 448th of the new picture', () => {
    let camera = cameraFor(16 / 9);
    const g = held(() => camera);
    camera = cameraFor(4 / 3, 30);
    g.update(1 / 60);
    for (const q of quads(ribbonOf(g), camera, 1024, 768)) for (const t of thickness(q)) expect(t).toBeCloseTo(768 / 448, 2);
  });

  it('the colour, the fade and the place are the line\'s: the ribbon\'s middle is the arc', () => {
    const camera = cameraFor(16 / 9), g = held(() => camera), arc = g.stats().arc!;
    const all = quads(ribbonOf(g), camera, 1920, 1080), last = all[all.length - 1]!;
    for (const q of all) expect(q.rgb).toEqual([Math.fround(0.78), Math.fround(0.78), 0]);
    expect(last.alpha).toBeCloseTo(0.1, 5);
    for (let i = 1; i < all.length; i++) expect(all[i]!.alpha).toBeLessThanOrEqual(all[i - 1]!.alpha);
    const end = new Vector3(...arc.end).project(camera);
    expect((last.corners[2]!.x + last.corners[3]!.x) / 2).toBeCloseTo((end.x * 0.5 + 0.5) * 1920, 2);
    expect((last.corners[2]!.y + last.corners[3]!.y) / 2).toBeCloseTo((end.y * 0.5 + 0.5) * 1080, 2);
  });

  it('flat neighbours share their edge: no gap and no doubled yellow between two segments', () => {
    const camera = sideCamera(), all = quads(ribbonOf(held(() => camera)), camera, 1920, 1080);
    let shared = 0;
    for (let i = 1; i < all.length; i++) {
      const [, , c, d] = all[i - 1]!.corners, [a, b] = all[i]!.corners;
      if (Math.abs(c!.x - d!.x) > 0.01 || Math.abs(a!.x - b!.x) > 0.01) continue;   // a steep one's edge lies flat
      const lo = Math.min(c!.y, d!.y), hi = Math.max(c!.y, d!.y);
      expect(Math.min(a!.y, b!.y)).toBeCloseTo(lo, 2);
      expect(Math.max(a!.y, b!.y)).toBeCloseTo(hi, 2);
      shared++;
    }
    expect(shared).toBeGreaterThan(5);
  });

  it('nothing behind the camera is drawn, and nothing comes out as no number', () => {
    const camera = cameraFor(16 / 9), g = held(() => camera), mesh = ribbonOf(g);
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute, view = new Vector3();
    for (let v = 0; v < (mesh.geometry.drawRange.count / 6) * 4; v++) {
      view.fromBufferAttribute(pos, v).add(mesh.position).applyMatrix4(camera.matrixWorldInverse);
      expect(view.z).toBeLessThanOrEqual(-camera.near + 1e-2);
    }
    expect(mesh.geometry.drawRange.count).toBeGreaterThan(0);
  });

  for (const [name, width, height, want] of [['a phone held sideways, 360 rows', 780, 360, 1], ['720 rows at half scale', 640, 360, 1], ['exactly 448 rows', 796, 448, 1], ['1080 rows', 1920, 1080, 1080 / 448]] as const) {
    it(`${name}: never thinner than one pixel of the picture, as the line was`, () => {
      const camera = cameraFor(width / height), g = held(() => camera, height);
      for (const q of quads(ribbonOf(g), camera, width, height)) for (const t of thickness(q)) expect(t).toBeCloseTo(want, 2);
    });
  }

  it('both pages hand it their camera and their canvas\'s rows, and the part passes both on', () => {
    const read = (f: string): string => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    expect(read('main.ts')).toContain("arcCamera: () => (presentation === 'ps2' ? null : fly.camera), pictureRows: () => canvas.height,");
    expect(read('matchMount.ts')).toContain("arcCamera: () => (picture === 'ps2' ? null : fly.camera), pictureRows: () => (freshDraw?.canvas ?? canvas).height,");
    expect(read('matchThrow.ts')).toContain('arcCamera: () => d.arcCamera!(), pictureRows: () => d.pictureRows?.() ?? null');
  });

  it('a match drawn on a second canvas, its first renderer refused: the rows are those of the canvas drawn on', () => {
    // The mount's own expression, asked with the two canvases of different size (`matchMount.ts` MATCH-RENDERER-RETRY).
    const rows = /pictureRows: \(\) => (.+?),\s+\/\//.exec(readFileSync(new URL('../src/matchMount.ts', import.meta.url), 'utf8'))![1]!;
    const ask = new Function('canvas', 'freshDraw', `return ${rows};`) as (canvas: { height: number }, freshDraw: { canvas: { height: number } } | null) => number;
    expect(ask({ height: 150 }, { canvas: { height: 1080 } })).toBe(1080);
    expect(ask({ height: 1080 }, null)).toBe(1080);
  });

  it('the PS2 picture (no camera handed) keeps its line, one of its own 448 rows', () => {
    const g = held(() => null);
    expect(lineOf(g).visible).toBe(true);
    expect(ribbonOf(g)?.visible ?? false).toBe(false);
  });

  it('the picture switched while the throw is held: one of the two shows, never both; let go, neither', () => {
    let camera: PerspectiveCamera | null = cameraFor(16 / 9);
    const g = held(() => camera);
    expect([lineOf(g).visible, ribbonOf(g).visible]).toEqual([false, true]);
    camera = null; g.update(1 / 60);
    expect([lineOf(g).visible, ribbonOf(g).visible]).toEqual([true, false]);
    camera = cameraFor(16 / 9); g.update(1 / 60);
    expect([lineOf(g).visible, ribbonOf(g).visible]).toEqual([false, true]);
    g.release(); g.update(1 / 60);
    expect([lineOf(g).visible, ribbonOf(g).visible]).toEqual([false, false]);
  });

  it('it is compiled ahead with the line, so the first held throw builds nothing', () => {
    const camera = cameraFor(16 / 9), g = held(() => camera);
    expect(g.warmObjects()).toContain(ribbonOf(g));
    expect(g.warmObjects()).toContain(lineOf(g));
  });
});
