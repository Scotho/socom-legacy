import type { GlobalLighting } from '@s2u/scene';

/** Everything the lighting needs: the material colours, the normals if they survived, and whether the engine lights it. */
export interface Lightable {
  colors: Float32Array;
  normals: Float32Array | null;
  /** `PlacedModel.lit`: the node asked for the VU1 light command. Most did not. */
  lit: boolean;
}

/**
 * How the PS2 lights a multiplayer map, which is mostly that it does not.
 *
 * **The world is drawn unlit.** The EE builds each object's VU1 command list per frame
 * (`FUN_003b5f20`, decomp 307800-308038) and emits the light command (`0x54`/`0x18`, or `0x56`/`0x1a`)
 * only when the node, or the model node it instances, carries `m_dynamic_motion` or `m_dynamic_light`
 * (`FUN_003b6d10`, decomp 308333-308357; `NODE_FLAGS_LIT` in `@s2u/scene`). Frostfire has no such node
 * among its 448 drawn ones; Desert Glory and Crossroads none; a few maps flag a handful of ferns,
 * palms and flares. For everything else command `0x08` copies the material colour (`record2`) into
 * `RGBAQ` untouched, and what reaches the GS is the vertex colour the exporter baked -- the
 * `prelight` the nodes are flagged with -- times the texel.
 *
 * **And in multiplayer the frame is not brightened.** The game has a post-process that draws the frame
 * back over itself with `ALPHA = (Cd - 0) * FIX + Cd`, `out = Cd * (1 + FIX / 128)` on every pixel, the
 * fog colour included, `FIX` metered by the auto-exposure thread (`FUN_003b24c0` reads frame pixels,
 * `FUN_0033cd50` turns the mean into `FIX` and a pass count). Its state block is at `0x488e48`: on the
 * campaign's Seeding Chaos spawn (`spawn_pcsx2.rdram`) it is on (+0x31 = 1) with two passes of FIX 89-93,
 * a lift of about 2.9x (`docs/research/31` sections 12-13 read one pass); on a live Frostfire round
 * (`frostA_probe600.rdram`, `frostB_probe600.rdram`) it is off, +0x31 = 0 and the pass count at
 * `0x488e90` = 0, and the frame goes out as drawn. The frames agree: PCSX2's Vigilance at spawn A and
 * the recompiled Frostfire at spawn B are 0.55 of the viewer's old 1.73x picture band for band and 1.0
 * of the bare one (`socomlegacy/docs/research/82-map-fidelity-audit.md`, D1). So the default `FIX` is 0 and the
 * slider stays, for the campaign's look.
 *
 * The rig itself is exact -- it reproduces the captured VU1 quadwords bit for bit -- and is applied
 * where the engine applies it.
 *
 * For a lit part the VU computes (`socom2_dispatch_0x1b50.cpp` command `0x18` -> `0x1440`):
 *
 * ```
 *   lit = C0*max(dot(D0,N),0) + C1*max(dot(D1,N),0) + C2*max(dot(D2,N),0) + ambient
 *   staging + 1 = record2 * lit
 * ```
 *
 * three directional lights and an ambient out of `MP*.ZED/GlobalLighting`, with the three directions
 * in the *columns* of `vf5`-`vf7`. The `params.y`/`params.z` lanes are a per-node scale
 * (`customGlobalLight / 127`, `vis_main.cpp:389-403`) that is 1.0 on every node of the corpus.
 */
export interface Lighting {
  /** The map's own rig, or null before a map is loaded. */
  rig: GlobalLighting | null;
  /** The auto-exposure `FIX`, 0..255: the frame is multiplied by `1 + FIX / 128`. */
  brighten: number;
  /** Apply the rig to every part, flagged or not: the viewer's earlier reading, kept for comparison. */
  rigEverywhere: boolean;
}

/** The frame multiplier the brighten pass applies: `1 + FIX / 128`. */
export const brightenOf = (light: Lighting): number => 1 + light.brighten / 128;

/** What the viewer opens with: no brighten pass, as a multiplayer round draws, and the rig only where the engine puts it. */
export const DEFAULT_LIGHTING: Lighting = { rig: null, brighten: 0, rigEverywhere: false };

/**
 * The rig a lit part falls back to when a map has no `GlobalLighting` key: one white light from above
 * and a little ambient. Nothing on the disc reads this -- all 34 maps carry the key -- it exists so
 * that a broken archive draws something shaded rather than black.
 */
export const FALLBACK_RIG: GlobalLighting = {
  directions: [[0, 1, 0], [0, 0, 0], [0, 0, 0]],
  colours: [[0.7, 0.7, 0.7], [0, 0, 0], [0, 0, 0]],
  ambient: [0.3, 0.3, 0.3],
};

/**
 * The drawn vertex colour for one part, into `out` (rgba, 4 floats a vertex): `record2 * brighten` for
 * a part the engine does not light, `record2 * lit * brighten` for one it does.
 *
 * RGB is left unclamped: the GS clamps the product of texel and vertex, not the vertex, so a lit
 * colour above 1 legitimately overbrightens and the framebuffer is where it stops. Alpha is copied
 * through -- the VU takes the w lane from the staging quad rather than from `lit`, and the brighten
 * pass does not touch it either.
 */
export function applyLighting(part: Lightable, light: Lighting, out: Float32Array, stride = 4, offset = 0): void {
  const material = part.colors;
  const count = material.length / 4;

  if (!part.lit && !light.rigEverywhere) {
    // command 0x08: record2 into RGBAQ, untouched
    if (stride === 4 && offset === 0) out.set(material);
    else for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) out[i * stride + offset + k] = material[i * 4 + k]!;
    return;
  }

  const normals = part.normals;
  const rig = light.rig ?? FALLBACK_RIG;
  // A merge can lose the normals (`mergeMeshes` drops them when a part has none). Without a normal
  // there is no direction to dot against, so the surface takes the ambient plus half of each light --
  // the mean of `max(dot(d, n), 0)` over a sphere is a half -- rather than a black hole.
  const flatR = rig.ambient[0] + rig.colours.reduce((s, c) => s + c[0] / 2, 0);
  const flatG = rig.ambient[1] + rig.colours.reduce((s, c) => s + c[1] / 2, 0);
  const flatB = rig.ambient[2] + rig.colours.reduce((s, c) => s + c[2] / 2, 0);

  for (let i = 0; i < count; i++) {
    let r = flatR, g = flatG, b = flatB;
    if (normals) {
      const nx = normals[i * 3]!, ny = normals[i * 3 + 1]!, nz = normals[i * 3 + 2]!;
      r = rig.ambient[0]; g = rig.ambient[1]; b = rig.ambient[2];
      for (let k = 0; k < 3; k++) {
        const d = rig.directions[k]!;
        // `max(..., 0)`, exactly as the microcode clamps the transformed normal before it is used.
        const t = d[0] * nx + d[1] * ny + d[2] * nz;
        if (t <= 0) continue;
        const c = rig.colours[k]!;
        r += c[0] * t; g += c[1] * t; b += c[2] * t;
      }
    }
    const o = i * stride + offset;
    out[o] = material[i * 4]! * r;
    out[o + 1] = material[i * 4 + 1]! * g;
    out[o + 2] = material[i * 4 + 2]! * b;
    out[o + 3] = material[i * 4 + 3]!;                // alpha is not lit
  }
}

/**
 * BODY-SHADE (`./bodyShade` `BODY_SHADE_CARRIED_READING`): the DIRECTIONAL share of the colour `applyLighting` writes for
 * a part -- `record2 * (that sum less the ambient)`, 3 floats a vertex into `out` -- so a carried weapon's draw can take
 * its body's shade off the three directional colours alone (`FUN_003b6d10` D:L308333-308357) and leave the ambient
 * (`FUN_003b6680` D:L308114-308124). The same terms as above, the half of each light without a normal included; all zeros
 * for a part the engine does not light.
 */
export function directionalShare(part: Lightable, light: Lighting, out: Float32Array): void {
  const material = part.colors;
  const count = material.length / 4;
  if (!part.lit && !light.rigEverywhere) { out.fill(0); return; }
  const normals = part.normals;
  const rig = light.rig ?? FALLBACK_RIG;
  for (let i = 0; i < count; i++) {
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < 3; k++) {
      const d = rig.directions[k]!, c = rig.colours[k]!;
      const t = normals ? d[0] * normals[i * 3]! + d[1] * normals[i * 3 + 1]! + d[2] * normals[i * 3 + 2]! : 0.5;
      if (t <= 0) continue;
      r += c[0] * t; g += c[1] * t; b += c[2] * t;
    }
    out[i * 3] = material[i * 4]! * r;
    out[i * 3 + 1] = material[i * 4 + 1]! * g;
    out[i * 3 + 2] = material[i * 4 + 2]! * b;
  }
}

/**
 * The unbaked view's own light (Lit off; the Forge's owner (OT.R112), 2026-12-01: "some sort of default lighting so we can see the basic
 * shapes"): a fixed light from above and to one side, each face shaded by its own direction, both sides alike -- an
 * editor's light, not the map's rig and not the game's (`GlobalLighting` is the rig's; the game has no such view).
 * `EDITOR_SHADE_FLOOR` is the least a face gets, so nothing goes black. The world's shader computes the same per pixel
 * off the face's flat normal (`./world`); `editorShade` is its arithmetic, for the tests.
 */
export const EDITOR_LIGHT_DIRECTION: readonly [number, number, number] = (() => {
  const v = [0.35, 1, 0.55];
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l] as const;
})();
export const EDITOR_SHADE_FLOOR = 0.45;

/** The editor light's factor on a face of normal `n` (unit, or zero for a degenerate one): floor + (1 - floor)|n.L|. */
export function editorShade(n: readonly number[]): number {
  const [x, y, z] = EDITOR_LIGHT_DIRECTION;
  const d = Math.abs(n[0]! * x + n[1]! * y + n[2]! * z);
  return EDITOR_SHADE_FLOOR + (1 - EDITOR_SHADE_FLOOR) * Math.min(1, d);
}

/**
 * The unbaked world's grey when the Forge also hides the textures (Textured off, Lit off): the vertex colour is then
 * all that is drawn, and at unity it is white. A browser view's choice, the owner's (2026-12-01: "just make it a flat gray
 * color for all the geometry"); the game has no such view. Mid grey, so the wireframe and the highlights read over it.
 */
export const UNBAKED_UNTEXTURED_GREY = 0.5;

/**
 * The Forge's Lit toggle off: the world with its baked lighting taken back out -- a browser view, the game has no such
 * mode and nothing here changes a map or a match. Every vertex's RGB is drawn at unity (1.0, the GS's 128: under
 * MODULATE the texel as it is, SEMANTICS.md §6) in place of the exporter's `prelight` (`record2`), and no rig is applied,
 * flagged node or not. Alpha is the baked one, kept: it is translucency and blend weight, not light. `level` the RGB drawn:
 * 1, or `UNBAKED_UNTEXTURED_GREY` with the textures hidden.
 */
export function applyUnbaked(part: Lightable, out: Float32Array, stride = 4, offset = 0, level = 1): void {
  const material = part.colors;
  const count = material.length / 4;
  for (let i = 0; i < count; i++) {
    const o = i * stride + offset;
    out[o] = level; out[o + 1] = level; out[o + 2] = level;
    out[o + 3] = material[i * 4 + 3]!;
  }
}

/** A colour attribute as `applyLighting` writes it: a packed rgba one, or one slot of an interleaved buffer. */
export interface ColourAttribute {
  array: unknown;
  isInterleavedBufferAttribute?: boolean;
  data?: { array: unknown; stride: number };
  offset?: number;
}

/**
 * CPS H12 (product track): where `applyLighting` writes a colour attribute's floats -- a packed rgba array (stride 4,
 * offset 0), or an interleaved buffer's colour slots (`./worldVertices`: its stride, the attribute's offset).
 */
export function colourSlotsOf(attribute: ColourAttribute): { array: Float32Array; stride: number; offset: number } {
  if (attribute.isInterleavedBufferAttribute === true && attribute.data) {
    return { array: attribute.data.array as Float32Array, stride: attribute.data.stride, offset: attribute.offset ?? 0 };
  }
  return { array: attribute.array as Float32Array, stride: 4, offset: 0 };
}
