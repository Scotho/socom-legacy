/**
 * A brush's falloff over its radius (an editor's brush shape; a browser adaptation, FG.R2 -- the game has no editor):
 * shared by the vertex paint brush (`./vertexPaint`) and the sculpt brush (`./displacement`).
 */
export type BrushFalloff = 'smooth' | 'linear' | 'constant';

export const BRUSH_FALLOFFS: readonly { value: BrushFalloff; label: string }[] = [
  { value: 'smooth', label: 'Smooth' },
  { value: 'linear', label: 'Linear' },
  { value: 'constant', label: 'Constant' },
];

/** The brush's weight at `d` from its centre: 1 at the centre, 0 at and past the radius (constant: 1 inside). */
export function falloffWeight(d: number, radius: number, falloff: BrushFalloff): number {
  if (!(radius > 0) || d >= radius) return 0;
  const x = d / radius;
  if (falloff === 'constant') return 1;
  if (falloff === 'linear') return 1 - x;
  return 1 - x * x * (3 - 2 * x);                              // smoothstep's complement
}
