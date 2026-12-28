import type { Hit } from '@s2u/scene';
import type { LoadedMesh } from './loadMap';

// OT.R251: MP82 (the layout's snow emitter donor) has READERC.ZAR materials.rdr's SNOW step, stealth,
// crawl and landing cues in MP82_am.bnk. Lend only those cues after the normal map banks are chosen.
// Adding a Forge surface instead changes the borrowing budget and swaps unrelated impact sounds.
export function snowStepRequest(snowFootsteps?: Float32Array): { lend?: { from: string; names: string[] }[] } {
  return snowFootsteps?.length
    ? { lend: [{ from: 'MP82', names: ['.STEP_SNOW', '.STEALTH_SNOW', '.CRAWL_SNOW', '.SNOW_JUMP'] }] }
    : {};
}

// SNOW-STEPS-LEND (the owner on the test box, 2026-12-21: Frostroads' snow steps silent in a live match): the snow
// step cues above and a map reply's borrowed sounds (XMAS-FIRE-AUDIO) are ONE `lend`, the snow's first. Spread one
// after the other, the second replaced the first. `soundFromDisc` lends after the normal banks are chosen
// (`lendBankSounds` after `borrowMissing`), so either entry leaves that choice alone. A stock map's request: neither.
export function soundLendRequest<E>(snowFootsteps?: Float32Array, borrowed?: { lend: readonly { from: string; names: string[] }[]; emitters: readonly E[] }):
  { lend?: { from: string; names: string[] }[]; emitters?: E[] } {
  const lend = [...(snowStepRequest(snowFootsteps).lend ?? []), ...(borrowed?.lend ?? [])];
  return { ...(lend.length ? { lend } : {}), ...(borrowed?.emitters.length ? { emitters: [...borrowed.emitters] } : {}) };
}

// OT.R251 fan map adaptation. The supplied snow paint is on draw triangles. Changing the hull
// material would change the body's floor offset (research 86 §5.1). Keep the hull untouched.
// Send xyz triples and a snow flag for each visible tread, including potential covers like rugs.
const STRIDE = 10;
type Draw = Pick<LoadedMesh, 'positions' | 'indices' | 'textureName' | 'alternate'>;
export function snowStepTriangles(draws: readonly Draw[]): Float32Array | undefined {
  const packed: number[] = [];
  let painted = false;
  for (const { positions: p, indices, textureName, alternate } of draws) {
    if (alternate) continue;
    const snow = textureName === 'snowtile.tif';
    for (let i = 0; i < indices.length; i += 3) {
      const a = 3 * indices[i]!, b = 3 * indices[i + 1]!, c = 3 * indices[i + 2]!;
      const x = p[a]!, y = p[a + 1]!, z = p[a + 2]!;
      const ux = p[b]! - x, uy = p[b + 1]! - y, uz = p[b + 2]! - z;
      const vx = p[c]! - x, vy = p[c + 1]! - y, vz = p[c + 2]! - z;
      const up = uz * vx - ux * vz;
      // Same upward-face filter as the author's ground check. Ignore vertical trim and undersides.
      if (up <= 0.5 * Math.hypot(uy * vz - uz * vy, up, ux * vy - uy * vx)) continue;
      packed.push(x, y, z, ux, uy, uz, vx, vy, vz, snow ? 1 : 0);
      painted ||= snow;
    }
  }
  return painted ? Float32Array.from(packed) : undefined;
}

// Bin once per map so a step only tests nearby triangles. Cell size is an indexing choice only.
const cell = (n: number): number => Math.floor(n / 64);
export function snowAtFloor(t: Float32Array): (hit: Hit) => boolean {
  const bins = new Map<string, number[]>();
  for (let i = 0; i < t.length; i += STRIDE) {
    const x = t[i]!, z = t[i + 2]!, bx = x + t[i + 3]!, bz = z + t[i + 5]!;
    const cx = x + t[i + 6]!, cz = z + t[i + 8]!;
    for (let u = cell(Math.min(x, bx, cx)); u <= cell(Math.max(x, bx, cx)); u++) {
      for (let v = cell(Math.min(z, bz, cz)); v <= cell(Math.max(z, bz, cz)); v++) {
        const key = u + ',' + v;
        const entries = bins.get(key);
        if (entries) entries.push(i);
        else bins.set(key, [i]);
      }
    }
  }
  return ({ x, y, z, poly }) => {
    if (poly.inside) return false;
    const entries = bins.get(cell(x) + ',' + cell(z));
    if (!entries) return false;
    let top = -Infinity, snow = false;
    for (const i of entries) {
      const dx = x - t[i]!, dz = z - t[i + 2]!;
      const ux = t[i + 3]!, uz = t[i + 5]!, vx = t[i + 6]!, vz = t[i + 8]!;
      const area = uz * vx - ux * vz;
      const u = (dz * vx - dx * vz) / area, v = (dx * uz - dz * ux) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const height = t[i + 1]! + u * t[i + 4]! + v * t[i + 7]!;
      // Generation 1650 has individual stair treads above and below sloped collision (up to
      // 1.465 units at the sampled centres). Allow two units, never a roof on a different floor.
      if (Math.abs(height - y) > 2 || height < top) continue;
      if (height === top && !snow) continue;
      top = height;
      snow = t[i + 9] === 1;
    }
    return snow;
  };
}
