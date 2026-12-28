import { LinearFilter, NearestFilter } from 'three';
import type { LoadedMesh } from './loadMap';
import { materialSpec, type MaterialSpec, type TextureFlags } from './materialSpec';
import { SCOPE_NODE, SILENCER_NODE, THERMAL_SCOPE_NODE } from './sights';
import { consecutiveRuns } from './bodyNodeOrder';
import { pageSettings } from './pageStore';

/**
 * XBOX-PERF piece 1 (the CPU frame budget plan, 2026-11-30; product track: a CPU-side browser adaptation). A held
 * weapon was one draw a decoded packet (`./world` `held`, the switch off). Its opaque packets are merged into fewer draws, but
 * ONLY in runs of CONSECUTIVE packets in stored order, so a merged draw never reorders pieces: the original draws a
 * model's opaque visuals unsorted, in stored order (research 459, a reading; the controller's ruling R1184), and a
 * merged draw keeps its triangles in the order of its members.
 *
 * What this file is: the merge key of a packet (or why it stays its own draw), the runs of one key in stored order cut
 * to at most `HELD_MERGE_SLOTS` textures (as the body merge cuts, `./bodyMerge` `mergeSkins`), the merge of a run's
 * packets as SOURCE data (positions, uvs, colours, normals ... concatenated, indices rebased -- never an attribute's
 * `.array`, which for the world's interleaved buffer is the stride-9 whole), and a run's texture slot per vertex.
 * Nothing the game computes changes. It also holds the arm's switch (`HELD_MERGE_SWITCH`, below) and which kit nodes the
 * arm leaves alone (`heldOrderExempt`); `./world` `held` reads both. Everything else here is pure.
 */

/**
 * The switch: ON by default (XBOX-PERF piece 1: a held weapon's pieces tagged in stored order, `./bodyNodeOrder`
 * `tagHeldOrder`, and merged in consecutive runs); a development build reads `s2u.cfb.heldmerge === '0'` once at load,
 * through the page's one storage door (`./pageStore` `pageSettings`; the key is in its inventory, `PAGE_SETTING_KEYS`),
 * to turn it OFF -- today's one-draw-a-packet path in three's own order, no tag and no merge. A release build folds the
 * read away (the literal `import.meta.env.DEV`; `test/build_cfbSwitches.test.ts`): no player can turn it off. The shape
 * is `./bodyMerge`'s switch exactly.
 */
export const HELD_MERGE_SWITCH = 's2u.cfb.heldmerge';
let heldMerge = true;
if (import.meta.env.DEV) heldMerge = pageSettings.get(HELD_MERGE_SWITCH) !== '0';   // read through the page's one storage door
export function setHeldMerge(on: boolean): void { heldMerge = on; }
export function heldMergeOn(): boolean { return heldMerge; }

/**
 * The kit nodes the arm leaves untagged and unmerged:
 * - the thermal scope, by the owner's ruling R508 (2) ("the thermal scope's kit nodes stay unslotted, the scope exact");
 * - the silencer, by the controller's choice for this head, carried from the prior work's last state -- R508 (2) does
 *   not name it. The alternative, tagged and its own run (stored order, the reading of research 459 section 2.4; the
 *   earlier review measured 2 pixels at its seam), is logged for the owner.
 * What this holds, for both: AMONG THEMSELVES their pieces keep three's own order, as on the base. Against the rest of
 * their weapon the order is mixed -- three's depth key (the kit piece's own centre) against the weapon group's depth for
 * the tagged rest -- neither the base's order nor stored order; measured 0 differing pixels in the views of
 * e2e/heldOrder.spec.ts of every weapon that carries one (a rendered run).
 */
export function heldOrderExempt(node: string | undefined): boolean {
  return node === THERMAL_SCOPE_NODE || node === SILENCER_NODE;
}

/** The textures one merged draw may name (the body merge's slot count, `./bodyMerge` `BODY_MERGE_SLOTS`'s role). */
export const HELD_MERGE_SLOTS = 12;

/** The world's shadow-texture test: `./world` `SHADOW_TEXTURE` is this one regex, imported, so the two cannot drift. */
export const HELD_SHADOW_TEXTURE = /shadow/i;

/** A built texture's sampler, as the caller reads it off the texture (`./world` `makeTexture` sets these). */
export interface HeldSampler { minFilter: number; magFilter: number; wrapS: number; wrapT: number; colorSpace: string; flipY: boolean }

export interface HeldKeyFacts {
  /** The texture's record flags (`LoadedMap.textureFlags[part.textureName]`). */
  flags: TextureFlags | undefined;
  /** The built texture's sampler; null when no texture is built for the part (untextured, or its pixels are missing). */
  sampler: HeldSampler | null;
  /** The census's column (c) ONLY: leave `cull` out of the key. Never set by the page. */
  ignoreSide?: boolean;
}

/** Why a part stays its own draw, or null when it may join a run. */
export type HeldRefusal = 'untextured' | 'shadow' | 'kit' | 'blend' | 'mipped' | 'filters' | 'lanes';

/**
 * The part's two specs, as `./world` `materialFor` makes them for `held` (`vertexAlpha` false there), under both states
 * of the page's `blendGraded` toggle: `honourDisc` true first, then false.
 */
const specsOf = (part: LoadedMesh, flags: TextureFlags | undefined): [MaterialSpec, MaterialSpec] =>
  [materialSpec(flags, part.fog, true, part.cull), materialSpec(flags, part.fog, false, part.cull)];

/** Opaque or a cutout, and no mip chain: what a merged draw can hold exactly. */
const plain = (spec: MaterialSpec): boolean => spec.blend === 'none' && spec.mipmaps === false;

/**
 * Whether the world's interleave would take the part's vertices: the three counts of `./worldVertices`
 * `interleaveWorldVertices` (restated, not called -- it allocates the buffer).
 */
const lanesAgree = (part: LoadedMesh): boolean => {
  const count = part.positions.length / 3;
  return Number.isInteger(count) && part.uvs.length === count * 2 && part.colors.length / 4 === count;
};

/**
 * Why `part` stays its own draw, checked in this order; null when it may join a run. The model is the body merge's
 * admission (`./bodyView`'s `mergeKey`: untextured, a mip chain, min != mag, refused).
 */
export function heldMergeRefusal(part: LoadedMesh, facts: HeldKeyFacts): HeldRefusal | null {
  const { sampler } = facts;
  if (part.textureName === null || sampler === null) return 'untextured';
  if (HELD_SHADOW_TEXTURE.test(part.textureName)) return 'shadow';
  // The owner's ruling R508 (2): the thermal scope's kit nodes stay unslotted and exact (`./sights` `kitNodeVisible`
  // toggles them); the silencer apart by the controller's choice for this head (`heldOrderExempt` says what each holds).
  if (heldOrderExempt(part.node)) return 'kit';
  const [honoured, cutout] = specsOf(part, facts.flags);
  if (!plain(honoured) || !plain(cutout)) return 'blend';
  if (sampler.minFilter !== LinearFilter && sampler.minFilter !== NearestFilter) return 'mipped';
  if (sampler.minFilter !== sampler.magFilter) return 'filters';
  if (!lanesAgree(part)) return 'lanes';
  return null;
}

/**
 * Whether `part`'s material can blend: either of its two specs (`blendGraded` on or off) has a blend other than 'none'.
 * Such a piece is left untagged by the arm (`./world` `held`): a translucent visual goes to the alpha list, not stored
 * order (research 459 section 2.2). An opaque piece refused for anything else (a mip chain, min != mag, untextured, its
 * lanes) is an opaque visual of the model and stays tagged.
 */
export function heldCanBlend(part: LoadedMesh, flags: TextureFlags | undefined): boolean {
  const [honoured, cutout] = specsOf(part, flags);
  return honoured.blend !== 'none' || cutout.blend !== 'none';
}

/**
 * The merge key of `part`, or null when `heldMergeRefusal` refuses it. Two parts share a key only when one draw can hold
 * both exactly: the plain scope's kit node (`./sights` `showScopeNodes` swaps it, so it keys apart from everything
 * else), the side, lighting and normals, the LOD band with its node origin and last-ness (`./heldBand`: near and far
 * copies never share a draw, LATER 2066), both specs, and the sampler.
 */
export function heldMergeKey(part: LoadedMesh, facts: HeldKeyFacts): string | null {
  if (heldMergeRefusal(part, facts) !== null) return null;
  const sampler = facts.sampler!;
  const side = facts.ignoreSide === true;
  const band = part.lod && part.lodAt
    ? `${JSON.stringify(part.lod)}@${part.lodAt[0]},${part.lodAt[1]},${part.lodAt[2]}/${part.lodLast ?? false}`
    : '';
  const specs = specsOf(part, facts.flags).map((s) => JSON.stringify(side ? { ...s, cull: true } : s));
  const fields: (string | number | boolean)[] = [
    part.node === SCOPE_NODE ? SCOPE_NODE : '',
    ...(side ? [] : [part.cull]),
    part.lit,
    part.normals != null,
    band,
    ...specs,
    sampler.minFilter, sampler.magFilter, sampler.wrapS, sampler.wrapT, sampler.colorSpace, sampler.flipY,
  ];
  return fields.join('|');
}

export interface HeldRun<T> {
  key: string | null;
  /** index in `parts` of this run's first member */
  first: number;
  members: T[];
  /** distinct texture names, first-seen order */
  textures: string[];
}

/**
 * `parts` in stored order as runs of consecutive same-key parts (`./bodyNodeOrder` `consecutiveRuns`), each keyed run cut
 * as the body merge cuts (`./bodyMerge` `mergeSkins`): walking its members in order, a member whose texture the open cut
 * does not name yet opens a new cut when the open one already names `slots`. The cuts keep stored order. A null-key part
 * is a run of its own.
 */
export function heldRuns<T extends { textureName: string | null }>(
  parts: readonly T[], keyOf: (part: T, index: number) => string | null, slots: number = HELD_MERGE_SLOTS,
): HeldRun<T>[] {
  const out: HeldRun<T>[] = [];
  for (const run of consecutiveRuns(parts, keyOf)) {
    if (run.key === null) {
      const name = run.members[0]!.textureName;
      out.push({ key: null, first: run.first, members: [...run.members], textures: name === null ? [] : [name] });
      continue;
    }
    let cut: HeldRun<T> | null = null;
    for (let i = 0; i < run.members.length; i++) {
      const member = run.members[i]!, name = member.textureName;
      const named = name === null || (cut !== null && cut.textures.includes(name));
      if (cut === null || (!named && cut.textures.length >= slots)) {
        cut = { key: run.key, first: run.first + i, members: [], textures: [] };
        out.push(cut);
      }
      if (name !== null && !cut.textures.includes(name)) cut.textures.push(name);
      cut.members.push(member);
    }
  }
  return out;
}

/**
 * A run's parts merged as SOURCE data (the port of the CPU frame budget work's `concatMeshData`, CFB H4b): positions,
 * uvs, colours, normals, face normals and centroids concatenated in member order, indices rebased by each member's
 * vertex count, every other field the first member's -- so the caller builds the merged draw through its own geometry
 * path (`./world` `geometryOf`: the interleaved buffer, the lighting), the same values as each part's. Null for no
 * parts, for parts that disagree on which optional lanes they carry, or whose lanes disagree with their vertex count
 * (a merge would invent or drop data).
 */
export function mergeHeldParts<T extends {
  positions: Float32Array; uvs: Float32Array; colors: Float32Array; normals: Float32Array | null;
  faceNormals: Float32Array | null; indices: Uint32Array; centroids?: Float32Array;
}>(parts: readonly T[]): T | null {
  if (parts.length === 0) return null;
  const lanes = ['normals', 'faceNormals', 'centroids'] as const;
  const all = (k: typeof lanes[number]): boolean => parts.every((p) => p[k] != null);
  const none = (k: typeof lanes[number]): boolean => parts.every((p) => p[k] == null);
  for (const k of lanes) if (!all(k) && !none(k)) return null;
  for (const p of parts) {
    const n = p.positions.length / 3;
    if (p.uvs.length !== n * 2 || p.colors.length !== n * 4) return null;
    if (p.normals && p.normals.length !== n * 3) return null;
    if (p.centroids && p.centroids.length !== n * 3) return null;
  }
  const cat = (arrays: Float32Array[]): Float32Array => {
    const out = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
    let at = 0;
    for (const a of arrays) { out.set(a, at); at += a.length; }
    return out;
  };
  const indices = new Uint32Array(parts.reduce((n, p) => n + p.indices.length, 0));
  let at = 0, base = 0;
  for (const p of parts) {
    for (let i = 0; i < p.indices.length; i++) indices[at + i] = p.indices[i]! + base;
    at += p.indices.length; base += p.positions.length / 3;
  }
  const merged: T = {
    ...parts[0]!,
    positions: cat(parts.map((p) => p.positions)), uvs: cat(parts.map((p) => p.uvs)), colors: cat(parts.map((p) => p.colors)),
    normals: all('normals') ? cat(parts.map((p) => p.normals!)) : null,
    faceNormals: all('faceNormals') ? cat(parts.map((p) => p.faceNormals!)) : null,
    indices,
  };
  if (all('centroids')) merged.centroids = cat(parts.map((p) => p.centroids!));
  return merged;
}

/**
 * One float a vertex of a merged run, in member order: the index of the member's texture in `textures` (-1 for a
 * texture the list does not name; a keyed run's members are all textured and all named).
 */
export function heldTexSlots(members: readonly { textureName: string | null; positions: Float32Array }[], textures: readonly string[]): Float32Array {
  const out = new Float32Array(members.reduce((n, m) => n + Math.floor(m.positions.length / 3), 0));
  let at = 0;
  for (const m of members) {
    const n = Math.floor(m.positions.length / 3);
    out.fill(m.textureName === null ? -1 : textures.indexOf(m.textureName), at, at + n);
    at += n;
  }
  return out;
}
