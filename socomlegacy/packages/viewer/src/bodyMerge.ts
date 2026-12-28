import { BufferAttribute, BufferGeometry } from 'three';
import type { FittingMesh } from './body';
import { pageSettings } from './pageStore';
/**
 * CFB H8 (plan 2026-11-30-cpu-frame-budget; from the tester's session): a body's skinned draws that differ ONLY in their
 * texture, merged into one skinned mesh a group of up to `BODY_MERGE_SLOTS` textures. The console's census of the heavy
 * view (#980): a body is 18-25 skinned draws, one a texture, 9-586 vertices each, every one opaque with the same
 * sampler, blend, test, fog and depth state (two or three differ in their cull) -- ~315 skinned draws for 16 bodies.
 *
 * A CPU-side browser adaptation behind a switch, off by default; nothing the game computes changes. The merged mesh
 * carries the same vertices, in build order, bound to the same skeleton; each vertex names its texture in a `texSlot`
 * lane, and the material samples the slot's texture where it sampled its one map (`./bodyView`: the same shading
 * graph on the selected texel). The body's textures carry no mip chain (`./materialSpec`: the sampler is part of the
 * group's key), so which texel a fragment reads does not depend on its neighbours and the select is exact.
 *
 * The helper can take a double-sided source (`doubleSided`): its triangles are listed a second time with their winding
 * turned under a draw that culls back faces. Production does NOT give it one: `./bodyView` `merges` refuses every
 * piece that is not front-sided, and every transparent one, so each stays its own draw. A reversed copy is exact for
 * the main material but not for the effect-light overlays or the character-shadow pass, which reuse the geometry
 * front-sided (Codex's review of cfa2cad81a, P2-1; the fresh review's F2, F3). The capability is kept, with its unit
 * test, for a later arm that handles those passes.
 *
 * What it can move: nothing in the arithmetic; opaque draws change their order within the body (the depth test
 * decides). The pixel comparison says whether a pixel moves.
 */
export const BODY_MERGE_SLOTS = 14;

export interface MergeSource {
  textureName: string;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** rgba a vertex; null: unity (the skin, `./bodyView`). */
  colors: Float32Array | null;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  indices: Uint32Array;
  /** Drawn from both sides: its triangles go in twice, the second time with the winding turned. */
  doubleSided?: boolean;
}

export interface MergedSkin {
  /** The textures by slot. */
  textures: string[];
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  /** One float a vertex: its texture's index in `textures`. */
  texSlot: Float32Array;
  indices: Uint32Array;
  /** How many sources went in. */
  sources: number;
}

/** The sources in build order, cut into runs that name at most `slots` textures each, each run one merged skin. */
export function mergeSkins(sources: readonly MergeSource[], unity: number, slots = BODY_MERGE_SLOTS): MergedSkin[] {
  const runs: { textures: string[]; list: MergeSource[] }[] = [];
  for (const s of sources) {
    let run = runs[runs.length - 1];
    if (!run || (!run.textures.includes(s.textureName) && run.textures.length >= slots)) runs.push(run = { textures: [], list: [] });
    if (!run.textures.includes(s.textureName)) run.textures.push(s.textureName);
    run.list.push(s);
  }
  return runs.map(({ textures, list }) => {
    const vertices = list.reduce((n, s) => n + s.positions.length / 3, 0);
    const out: MergedSkin = {
      textures, sources: list.length,
      positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), uvs: new Float32Array(vertices * 2),
      colors: new Float32Array(vertices * 4).fill(unity), skinIndex: new Uint16Array(vertices * 4), skinWeight: new Float32Array(vertices * 4),
      texSlot: new Float32Array(vertices), indices: new Uint32Array(list.reduce((n, s) => n + s.indices.length * (s.doubleSided ? 2 : 1), 0)),
    };
    let base = 0, at = 0;
    for (const s of list) {
      const n = s.positions.length / 3;
      out.positions.set(s.positions, base * 3);
      out.normals.set(s.normals, base * 3);
      out.uvs.set(s.uvs, base * 2);
      if (s.colors) out.colors.set(s.colors, base * 4);
      out.skinIndex.set(s.skinIndex, base * 4);
      out.skinWeight.set(s.skinWeight, base * 4);
      out.texSlot.fill(textures.indexOf(s.textureName), base, base + n);
      for (let i = 0; i < s.indices.length; i++) out.indices[at + i] = s.indices[i]! + base;
      at += s.indices.length;
      if (s.doubleSided) {
        for (let i = 0; i + 2 < s.indices.length; i += 3) {
          out.indices[at + i] = s.indices[i]! + base; out.indices[at + i + 1] = s.indices[i + 2]! + base; out.indices[at + i + 2] = s.indices[i + 1]! + base;
        }
        at += s.indices.length;
      }
      base += n;
    }
    return out;
  });
}

/**
 * The switch: ON by default (P-1b: a body's opaque pieces merged in runs of consecutive pieces, drawn in stored node order,
 * `./bodyNodeOrder`); a development build reads `s2u.cfb.bodymerge === '0'` once at load, through the page's one storage
 * door (`./pageStore` `pageSettings`; the key is in its inventory, `PAGE_SETTING_KEYS`), to turn it OFF -- today's
 * one-draw-a-piece path in three's own order. A release build folds the read away (the literal `import.meta.env.DEV`;
 * `test/build_cfbSwitches.test.ts`): no player can turn it off.
 */
export const BODY_MERGE_SWITCH = 's2u.cfb.bodymerge';
let bodyMerge = true;
if (import.meta.env.DEV) bodyMerge = pageSettings.get(BODY_MERGE_SWITCH) !== '0';   // read through the page's one storage door
export function setBodyMerge(on: boolean): void { bodyMerge = on; }
export function bodyMergeOn(): boolean { return bodyMerge; }

/** A fitting mesh's normals: its own lane, or three's computed ones exactly as `./bodyView` `fittingGeometry` makes them. */
export function normalsOf(m: FittingMesh): Float32Array {
  if (m.normals) return m.normals;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setIndex(new BufferAttribute(m.indices, 1));
  g.computeVertexNormals();
  return g.getAttribute('normal').array as Float32Array;
}
