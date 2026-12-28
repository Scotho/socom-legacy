import { BufferGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Mesh, MeshBasicMaterial, type Camera } from 'three';
import { THROW_ARC, type V3 } from '@s2u/scene';

/**
 * The held throw's arc as thick as the original draws it (research 85 §11, "How thick"). The original's segments are GS
 * lines (`PRIM` 0x49, `FUN_00360030` D:L259291), so each is one row of its 448-row frame, and the frame fills the screen.
 * A line of the page's own is one pixel of the drawing buffer: 41% of that row at 1080, 21% at 2160. Here each segment is
 * a flat quad a 448th of the picture's height thick, at its own depth, whatever the buffer's size.
 *
 * As a GS line does, a segment nearer the horizontal is thick up the screen and one nearer the vertical across it, so
 * flat neighbours share their edge exactly: no gap, and no strip of doubled yellow, between them. The width of a steep
 * one is the same 448th (a browser adaptation: the original's is one column of its frame, not a row).
 *
 * The PS2 picture is 448 rows itself and draws the line (`./grenade`).
 */
export const PICTURE_ROWS = 448;

/**
 * [adaptation] The least the arc is thick, in the picture's own pixels: 1, as the page's line was. A picture of fewer
 * than 448 rows (a phone held sideways, a low render scale) has no original; a 448th of it is under a pixel, and a strip
 * that thin breaks into dashes.
 */
export const ARC_MIN_PIXEL_ADAPTATION = 1;

/** The ribbon: hidden, its buffers sized for every segment, one draw. The colour lanes and flags are the line's. */
export function arcRow(depthTest: boolean): Mesh {
  const n = THROW_ARC.segments + 1, geometry = new BufferGeometry();
  const position = new Float32BufferAttribute(new Float32Array(n * 4 * 3), 3), color = new Float32BufferAttribute(new Float32Array(n * 4 * 4), 4);
  position.setUsage(DynamicDrawUsage);
  color.setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  const index: number[] = [];
  for (let i = 0; i < n; i++) index.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3);
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, depthTest, fog: false, toneMapped: false,
    side: DoubleSide, forceSinglePass: true,
  }));
  mesh.name = 'throwArcRow';
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}

/**
 * Lays the arc's segments out for `camera` as it stands this frame. A segment is cut at the near plane (the arc begins a
 * second behind the hand, so its first ones lie behind the camera); one wholly before it is left out. `rows`: the picture's own. The corners are kept
 * from the camera's own place, where the mesh is put: a map's coordinates in 32 bits are too coarse for half a row close by.
 */
export function fillArcRow(mesh: Mesh, points: readonly V3[], alphas: readonly number[], color: V3, camera: Camera & { near?: number }, rows: number | null = null): void {
  const pos = mesh.geometry.getAttribute('position') as Float32BufferAttribute;
  const col = mesh.geometry.getAttribute('color') as Float32BufferAttribute;
  const m = camera.matrixWorld.elements, near = camera.near ?? 0, scale = camera.projectionMatrix.elements;
  // Half a row at depth 1: the picture is 2 / scale[5] high there.
  const half = Math.max(1 / PICTURE_ROWS, rows ? ARC_MIN_PIXEL_ADAPTATION / rows : 0) / scale[5]!;
  const depth = (p: readonly number[]): number => -((p[0]! - m[12]!) * m[8]! + (p[1]! - m[13]!) * m[9]! + (p[2]! - m[14]!) * m[10]!);
  const across = (p: readonly number[]): number => (p[0]! - m[12]!) * m[0]! + (p[1]! - m[13]!) * m[1]! + (p[2]! - m[14]!) * m[2]!;
  const up = (p: readonly number[]): number => (p[0]! - m[12]!) * m[4]! + (p[1]! - m[13]!) * m[5]! + (p[2]! - m[14]!) * m[6]!;
  const n = Math.min(alphas.length, points.length - 1, pos.count / 4);
  const ox = m[12]!, oy = m[13]!, oz = m[14]!;
  mesh.position.set(ox, oy, oz);
  let quad = 0;
  for (let i = 0; i < n; i++) {
    let p: readonly number[] = points[i]!, q: readonly number[] = points[i + 1]!, dp = depth(p), dq = depth(q);
    if (dp <= near && dq <= near) continue;
    if (dp < near || dq < near) {
      const t = (near - dp) / (dq - dp), cut = [p[0]! + (q[0]! - p[0]!) * t, p[1]! + (q[1]! - p[1]!) * t, p[2]! + (q[2]! - p[2]!) * t];
      if (dp < near) { p = cut; dp = near; } else { q = cut; dq = near; }
    }
    if (!(dp > 0) || !(dq > 0)) continue;
    const flat = Math.abs(across(q) / dq - across(p) / dp) >= Math.abs(up(q) / dq - up(p) / dp), axis = flat ? 4 : 0;
    const x = m[axis]!, y = m[axis + 1]!, z = m[axis + 2]!, hp = half * dp, hq = half * dq, v = quad * 4;
    const px = p[0]! - ox, py = p[1]! - oy, pz = p[2]! - oz, qx = q[0]! - ox, qy = q[1]! - oy, qz = q[2]! - oz;
    pos.setXYZ(v, px - x * hp, py - y * hp, pz - z * hp);
    pos.setXYZ(v + 1, px + x * hp, py + y * hp, pz + z * hp);
    pos.setXYZ(v + 2, qx + x * hq, qy + y * hq, qz + z * hq);
    pos.setXYZ(v + 3, qx - x * hq, qy - y * hq, qz - z * hq);
    for (let k = 0; k < 4; k++) col.setXYZW(v + k, color[0], color[1], color[2], alphas[i]!);
    quad++;
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
  mesh.geometry.setDrawRange(0, quad * 6);
  mesh.visible = quad > 0;
}
