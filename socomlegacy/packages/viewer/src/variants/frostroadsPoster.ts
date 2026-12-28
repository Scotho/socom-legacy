import type { LoadedMap, LoadedMesh } from '../loadMap';
import { decodePngAsync } from '../png';

export const FROSTROADS_POSTER = 'MP72-xmas/frostroads.png';

// Measured on the pinned private Forge save. Each 24 x 16 print sits 0.16 units in front
// of a spawn room wall. The last two numbers are half the width along the viewer's right.
const walls = [
  // Centre x, y, z, right x, z
  [2007, 60, 2065.66, 12, 0], // SEALs, west exit
  [2044.41, 62, 2010, 0, -12], // SEALs, south exit, above the crate
  [635, 110, 844.78, -12, 0], // Terrorists, main room
  [505.59, 110, 832.5, 0, 12], // Terrorists, west bedroom
] as const;

/** How far behind or in front of a print its wall face may be: each print sits 0.16 units off its wall. */
const WALL_REACH = 1;
/** The print's corners: lower left, lower right, upper right, upper left, as seen from inside the room. */
const cornersOf = ([x, y, z, dx, dz]: (typeof walls)[number]): [number, number, number][] => [
  [x - dx, y - 8, z - dz], [x + dx, y - 8, z + dz], [x + dx, y + 8, z + dz], [x - dx, y + 8, z - dz],
];

/**
 * Browser adaptation (OT.R251): the light a print takes is its wall's. Each corner of a print is pushed along the
 * print's normal onto the nearest face of the composed world within `WALL_REACH` that is parallel to the print, and
 * takes that face's baked vertex colour, interpolated at the point it meets (the disc's own MP72 start-room walls; the
 * map's edits leave them unchanged). A wall face drawn lit (`LoadedMesh.lit`) would also take the map's rig, which a
 * print does not, so the colours of a lit wall are not used. Null when a corner meets no such wall face.
 */
export function wallColoursAt(world: readonly LoadedMesh[], print: number): Float32Array | null {
  const corners = cornersOf(walls[print]!);
  const [, , , dx, dz] = walls[print]!;
  const nx = dz / 12, nz = -dx / 12;
  const best = corners.map(() => ({ distance: Infinity, colour: null as number[] | null }));
  const [x0, y0, z0] = corners[0]!, [x2, y2, z2] = corners[2]!;
  const lo = [Math.min(x0, x2) - WALL_REACH, y0 - WALL_REACH, Math.min(z0, z2) - WALL_REACH];
  const hi = [Math.max(x0, x2) + WALL_REACH, y2 + WALL_REACH, Math.max(z0, z2) + WALL_REACH];
  for (const part of world) {
    if (part.alternate || part.lit) continue;
    const { positions: p, colors: c, indices } = part;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]! * 3, b = indices[t + 1]! * 3, d = indices[t + 2]! * 3;
      if (Math.max(p[a]!, p[b]!, p[d]!) < lo[0]! || Math.min(p[a]!, p[b]!, p[d]!) > hi[0]!) continue;
      if (Math.max(p[a + 1]!, p[b + 1]!, p[d + 1]!) < lo[1]! || Math.min(p[a + 1]!, p[b + 1]!, p[d + 1]!) > hi[1]!) continue;
      if (Math.max(p[a + 2]!, p[b + 2]!, p[d + 2]!) < lo[2]! || Math.min(p[a + 2]!, p[b + 2]!, p[d + 2]!) > hi[2]!) continue;
      const e1 = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
      const e2 = [p[d]! - p[a]!, p[d + 1]! - p[a + 1]!, p[d + 2]! - p[a + 2]!];
      const fx = e1[1]! * e2[2]! - e1[2]! * e2[1]!, fy = e1[2]! * e2[0]! - e1[0]! * e2[2]!, fz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
      const len = Math.hypot(fx, fy, fz);
      // A face parallel to the print: its normal within about 8 degrees of the print's.
      if (len === 0 || Math.abs(fx * nx + fz * nz) / len < 0.99) continue;
      corners.forEach(([cx, cy, cz], k) => {
        // The ray from the corner along the print's normal, met with the face's plane (Moller-Trumbore).
        const pv = [-nz * e2[1]!, nz * e2[0]! - nx * e2[2]!, nx * e2[1]!];
        const det = e1[0]! * pv[0]! + e1[1]! * pv[1]! + e1[2]! * pv[2]!;
        if (Math.abs(det) < 1e-9) return;
        const s = [cx - p[a]!, cy - p[a + 1]!, cz - p[a + 2]!];
        const u = (s[0]! * pv[0]! + s[1]! * pv[1]! + s[2]! * pv[2]!) / det;
        const qv = [s[1]! * e1[2]! - s[2]! * e1[1]!, s[2]! * e1[0]! - s[0]! * e1[2]!, s[0]! * e1[1]! - s[1]! * e1[0]!];
        const v = (nx * qv[0]! + nz * qv[2]!) / det;
        const eps = 1e-4;
        if (u < -eps || v < -eps || u + v > 1 + eps) return;
        const along = Math.abs((e2[0]! * qv[0]! + e2[1]! * qv[1]! + e2[2]! * qv[2]!) / det);
        if (along > WALL_REACH || along >= best[k]!.distance) return;
        const ia = indices[t]! * 4, ib = indices[t + 1]! * 4, id = indices[t + 2]! * 4;
        best[k] = { distance: along, colour: [0, 1, 2, 3].map((l) => (1 - u - v) * c[ia + l]! + u * c[ib + l]! + v * c[id + l]!) };
      });
    }
  }
  if (best.some((b) => !b.colour)) return null;
  return Float32Array.from(best.flatMap((b) => b.colour!));
}

/**
 * Browser adaptation (OT.R251), Scotho's credit for smoop. The two rooms on each side share
 * one texture. Added after composition so the prints have no hull or material underfoot.
 */
export async function withFrostroadsPosters(
  map: LoadedMap, read: () => Promise<Uint8Array | undefined>,
): Promise<LoadedMap> {
  let image;
  try {
    const bytes = await read();
    if (!bytes) return map;
    image = await decodePngAsync(bytes, 768);
    if (image.width !== 768 || image.height !== 512) return map;
  } catch {
    // Optional decoration. A failed download or bad print must not prevent joining or replay.
    return map;
  }

  const textureName = 'frostroads_smoop.png';
  const order = map.world.reduce((end, part) => Math.max(end, part.orderEnd), -1) + 1;
  // The first row of the PNG is the top. Stop at texel centres to avoid wrapping the border.
  const u = 0.5 / image.width, v = 0.5 / image.height;
  // Each print takes its wall's baked colours. A wall that cannot be read leaves the plain map, as a bad print does.
  const lights = walls.map((_, i) => wallColoursAt(map.world, i));
  if (lights.some((l) => !l)) return map;
  const prints = walls.map(([x, y, z, dx, dz], i): LoadedMesh => ({
    positions: Float32Array.of(
      x - dx, y - 8, z - dz, x + dx, y - 8, z + dz,
      x + dx, y + 8, z + dz, x - dx, y + 8, z - dz,
    ),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
    uvs: Float32Array.of(u, 1 - v, 1 - u, 1 - v, 1 - u, v, u, v),
    colors: lights[i]!,
    normals: null, faceNormals: null, textureName, fog: true, cull: true, lit: false,
    order: order + i, orderEnd: order + i, alternate: false, scroll: null,
  }));
  return {
    ...map, world: [...map.world, ...prints],
    textures: { ...map.textures, [textureName]: image },
    textureFlags: {
      ...map.textureFlags, [textureName]: { bilinear: true, transparent: false, graded: false, opaque: true, gs: null },
    },
  };
}
