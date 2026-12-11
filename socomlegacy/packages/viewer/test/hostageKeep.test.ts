import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mesh } from 'three';
import { buildBody } from '../src/bodyView';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { setBodyMerge } from '../src/bodyMerge';

/**
 * R555 / R508 (2): a rescued hostage is left unmerged, so its fade is exact. `buildBody(..., { unmerged: true })` builds
 * as the switch-off path whatever the switch says, and `./remotePlayers` `addEscortee` -- the only builder of a body that
 * fades (`setOpacity`'s one caller is an escortee's) -- passes it. The fresh review of cfa2cad81a (F4): the call site is
 * held here too, not by reading alone.
 */
const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const sub = (tex: string) => ({ textureName: tex, fog: false, positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]),
  skinIndex: new Uint16Array(12), skinWeight: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) });
const body = () => ({ character: null, model: 'keep', dressedBy: 'test', parts: [{ name: 'skel_root', parent: -1, bindLocal: identity, bindWorld: identity }],
  subMeshes: [sub('skin'), sub('cloth'), sub('boot')], fittings: [], missing: [], at: null, height: 1, eye: null,
  stats: { vertices: 9, triangles: 3, parts: 1, subMeshes: 3, batches: 3, maxInfluences: 1, droppedWeight: 0, fittings: 0 } }) as never;
const tex = (r: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([r, 128, 128, 255]) });
const map = { textures: { skin: tex(200), cloth: tex(90), boot: tex(40) }, textureFlags: {} } as never;
const meshes = (on: boolean, unmerged?: boolean): number => {
  setBodyMerge(on);
  try {
    const view = buildBody(body(), map, DEFAULT_LIGHTING, unmerged === undefined ? {} : { unmerged });
    let n = 0; view.group.traverse((o) => { if (o instanceof Mesh) n++; }); view.dispose(); return n;
  } finally { setBodyMerge(false); }
};

describe('R555 the hostage keep: a body that fades is built unmerged', () => {
  it('switch on: fewer meshes; switch on but unmerged: exactly the switch-off build', () => {
    const off = meshes(false), on = meshes(true), kept = meshes(true, true);
    expect(on).toBeLessThan(off);
    expect(kept).toBe(off);
  });

  it('remotePlayers addEscortee builds with { unmerged: true }', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(resolve(here, '../src/remotePlayers.ts'), 'utf-8');
    const at = src.indexOf('private addEscortee(');
    expect(at).toBeGreaterThan(0);
    const next = src.indexOf('\n  private ', at + 1);
    const fn = src.slice(at, next > 0 ? next : undefined);
    expect(fn).toMatch(/buildBody\([^)]*,\s*\{\s*unmerged:\s*true\s*\}\s*\)/);
  });
});
