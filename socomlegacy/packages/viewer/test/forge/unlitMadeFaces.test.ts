import { describe, expect, it } from 'vitest';
import { newStyleSlot } from '../../src/forge/geometry/editMesh';
import { glbGeometry } from '../../src/forge/geometry/glbGeometry';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { box } from '../../src/forge/geometry/primitives';
import type { WorldGeometry } from '../../src/forge/geometry/world';
import { quadGlb } from './glbFixture';

/**
 * A face the Forge makes is drawn as the game draws a node with no `m_dynamic_light` / `m_dynamic_motion`: its baked
 * vertex colour times its texel, the light rig never applied (`../../src/lighting`: command 0x08 copies `record2` into
 * RGBAQ untouched, `FUN_003b5f20` / `FUN_003b6d10`). The Forge's owner (crispy, OT.R112), 2026-12-17: "fix it so that the
 * geometry is not lit by the rig. it should work exactly how the game expects it". A disc draw keeps its own flag.
 */

const OPTS = { textureName: 'brick', size: (): [number, number] => [64, 64], scaleTexel: 1 / 64 };

describe('a face the Forge makes is unlit', () => {
  it('takes a new draw unlit, as a tool\'s shape and an imported model do', () => {
    expect(newStyleSlot(null, 0).style.lit).toBe(false);
    expect(box([0, 0, 0], [2, 2, 2], OPTS).styles.every((s) => s.style.lit === false)).toBe(true);
    expect(glbGeometry(quadGlb(), { unitsPerMetre: 1 }).mesh.styles.map((s) => s.style.lit)).toEqual([false]);
  });
});

describe('a project saved with lit made faces', () => {
  /** A made box, a disc map's node (its own draw order), and a copy of a disc section (the made order, `from` kept): all lit. */
  function saved(): WorldGeometry {
    const made = box([0, 0, 0], [2, 2, 2], OPTS);
    const node = box([4, 0, 0], [2, 2, 2], OPTS);
    const copy = box([8, 0, 0], [2, 2, 2], OPTS);
    const merged = box([12, 0, 0], [2, 2, 2], OPTS);
    for (const m of [made, node, copy, merged]) for (const s of m.styles) s.style.lit = true;
    for (const s of node.styles) { s.style.order = 5; s.style.orderEnd = 6; }
    merged.faces[0]!.disc = true;                              // one face of the disc's merged into a made object
    return {
      objects: [
        { id: 'a', name: 'Box', kind: 'box', mesh: made },
        { id: 'n', name: 'Node', kind: 'world', mesh: node },
        { id: 'c', name: 'Copy', kind: 'mesh', mesh: copy, from: { map: 'MP5', node: '12' } },
        { id: 'm', name: 'Merged', kind: 'mesh', mesh: merged },
      ],
      collision: null, ownerNodes: null, original: node, clearedNodes: [], clearedSolids: [],
    } as unknown as WorldGeometry;
  }
  it('reads its made faces back unlit, and the disc\'s own draws as they were', () => {
    const back = decodeGeometry(encodeGeometry({ geo: saved(), hull: null, lent: [] }));
    const lit = (id: string): boolean[] => back.geo.objects.find((o) => o.id === id)!.mesh.styles.map((s) => s.style.lit);
    expect(lit('a').every((l) => !l)).toBe(true);
    expect(lit('n').every((l) => l)).toBe(true);
    expect(lit('c').every((l) => l)).toBe(true);
    expect(lit('m').every((l) => l)).toBe(true);
  });
});
