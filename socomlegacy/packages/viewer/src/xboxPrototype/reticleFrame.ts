import type { Rgba } from '@s2u/gs';
import type { ReticleBitmaps, ReticleSampler } from '../hudBitmaps';
import { WHITE, type HudQuad } from '../hudLayout';
import { BINOCULAR_BITMAPS, BINOCULAR_UV, GRENADE_METER_CENTRE_OWNER, RETICLE_SAMPLER_WITHOUT_RECORD, RETICLE_SETS, gsHalf, THREAT_ALPHA_SCALE_READING, THREAT_LEAVE_SETS, binocularsLayout, meterCentreSource, meterLayout, meterTint, nightLayout, reticleLayout, reticleTint, scopeLayout, threatArm, threatLayout, type ReticleMode, type ThreatVertex } from '../reticle';
import type { ThreatValues } from '../threatMarks';
import { SCOPE_BITMAPS } from '../sights';

/** Shared firearm/scope/binocular layouts on the raw HUD, and since XBOX-METER the grenade's throw meter (set 4,
 * `../reticle` `meterLayout`) and the eight threat marks (`threatLayout`, `ThreatLay`). The target's name remains
 * separate. Geometry, tints and every rule come from the existing reticle; nothing is read anew here.
 */
/** The throw meter's bitmaps (`../reticle` NU-2): the frame `ret_grenade_02` (set 4's fixed) and the fill `ret_grenade_01`. */
export const METER_BITMAPS = { frame: 'ret_grenade_02.tif', fill: 'ret_grenade_01.tif' } as const;
/** The threat marks' bitmap (`../reticle` THREAT-MARKS). */
export const THREAT_BITMAP = 'ret_threat.tif';
/** A laid threat mark: its six vertices (`threatLayout`'s slot order) and its PS2 alpha over `THREAT_ALPHA_SCALE_READING`. */
export interface ThreatMark { vertices: readonly ThreatVertex[]; opacity: number }
export interface ReticleFrame {
  visible: boolean;
  aim: [number, number]; size: number; offset: [number, number]; set: number;
  mode?: ReticleMode;
  night?: boolean;
  scopeBitmaps?: readonly string[];
  /** XBOX-METER: the throw's power the meter is laid at under set 4 (`../reticle` `meterPower`); absent, 0. */
  power?: number;
  /** THREAT-MARKS: the actor's breadths and alphas this frame and the marks' own gate (`Reticle.setThreat`, `setThreatGate`). */
  threat?: { values: ThreatValues; shown: boolean; dead: boolean };
  /** THREAT-MARKS: the marks laid for this frame (`ThreatLay.lay`, the renderer's), drawn whether or not the reticle is. */
  marks?: readonly ThreatMark[];
}
export type ReticleQuad = Omit<HudQuad, 'element'> & { linear?: true };
export function reticleTextures(bitmaps: ReticleBitmaps | null | undefined): Record<string, Rgba> {
  if (!bitmaps) return {};
  const out: Record<string, Rgba> = {};
  for (const set of [0, 1, 2]) {
    const names = RETICLE_SETS[set]!;
    const fixed = bitmaps.sets?.[names.fixed], floating = bitmaps.sets?.[names.floating!];
    if (fixed && floating) { out[names.fixed] = fixed; out[names.floating!] = floating; }
  }
  const rifle = RETICLE_SETS[1]!;
  out[rifle.fixed] = bitmaps.fixed; out[rifle.floating!] = bitmaps.floating;
  for (const name of [...SCOPE_BITMAPS, ...BINOCULAR_BITMAPS, 'nvg_part.tif', METER_BITMAPS.frame, METER_BITMAPS.fill, THREAT_BITMAP]) {
    const bitmap = bitmaps.sets?.[name]; if (bitmap) out[name] = bitmap;
  }
  return out;
}
/**
 * Review F4 (`../reticle` B-77): a meter or threat quad as the full page samples it -- its bitmap's record filter
 * (`texture`'s `sampler ?? RETICLE_SAMPLER_WITHOUT_RECORD`) and, drawn linear, moved half a PS2 pixel (`gsHalf`) down and
 * right. MIRRORS private code of `../reticle`, line for line: `recordLinear` and `gsMove` (the meter, `Reticle.render`'s
 * `gsMove(mesh, half)`) and `layThreat`'s `d = recordLinear(mesh) ? gsHalf(...) : 0` added to each vertex (the threat
 * marks). A shared export of that rule is wanted (LATER); `../reticle` is not changed here.
 */
function recordSampled(q: ReticleQuad, height: number, samplers: Readonly<Record<string, ReticleSampler>> | undefined): ReticleQuad {
  if (!(samplers?.[q.texture] ?? RETICLE_SAMPLER_WITHOUT_RECORD).linear) return q;
  const half = gsHalf(height);
  return { ...q, x: q.x + half, y: q.y + half, linear: true };
}
/** `samplers`: the map's reticle records' samplings (`ReticleBitmaps.samplers`); the meter's and the marks' quads take them. */
export function reticleQuads(frame: { width: number; height: number }, sight: ReticleFrame | undefined,
  sizes: Readonly<Record<string, { width: number; height: number }>>, samplers?: Readonly<Record<string, ReticleSampler>>): ReticleQuad[] {
  const out = sight?.visible ? sightQuads(frame, sight, sizes, samplers) : [];
  // THREAT-MARKS: outside the reticle's gate (THREAT_DEAD_FADE_READING), after its parts (`Reticle`'s render order 1).
  const mark = sizes[THREAT_BITMAP];
  if (mark) for (const m of sight?.marks ?? []) out.push(recordSampled(threatQuad(m, mark), frame.height, samplers));
  return out;
}

/**
 * A laid threat mark as one raw-HUD quad. `threatLayout` gives the sprite's two triangles: triangle 1's vertices carry the
 * window's (u0, v0), (u0, v1), (u1, v1), so the textured rectangle runs from vertex 0 down its v edge to vertex 1 and
 * along its u edge to vertex 2 -- a rectangle turned by the u edge's angle (clockwise, y down, as `RawHud.quads` turns),
 * its rows mirrored when the v edge runs against that turn's own down.
 */
export function threatQuad(mark: ThreatMark, bitmap: { width: number; height: number }): ReticleQuad {
  const [p0, p1, p2] = mark.vertices as [ThreatVertex, ThreatVertex, ThreatVertex];
  const ux = p2.x - p1.x, uy = p2.y - p1.y, vx = p1.x - p0.x, vy = p1.y - p0.y;
  const mirrored = ux * vy - uy * vx < 0;                 // the v edge against the turned quad's down (-uy, ux)
  const top = mirrored ? p1.t : p0.t, bottom = mirrored ? p0.t : p1.t;
  return { texture: THREAT_BITMAP, x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2, w: Math.hypot(ux, uy), h: Math.hypot(vx, vy),
    turn: Math.atan2(uy, ux), u0: p0.s * bitmap.width, u1: p2.s * bitmap.width, v0: top * bitmap.height, v1: bottom * bitmap.height,
    rgba: [1, 1, 1, mark.opacity] };
}

function sightQuads(frame: { width: number; height: number }, sight: ReticleFrame,
  sizes: Readonly<Record<string, { width: number; height: number }>>, samplers?: Readonly<Record<string, ReticleSampler>>): ReticleQuad[] {
  const out: ReticleQuad[] = [];
  const bars = (rects: readonly { x: number; y: number; width: number; height: number }[]) => {
    for (const rect of rects) out.push({ texture: WHITE, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
      w: rect.width, h: rect.height, turn: 0, u0: 0, u1: 1, v0: 0, v1: 1, rgba: [0, 0, 0, 1] });
  };
  if (sight.mode === 'scope' && SCOPE_BITMAPS.some(name => !!sizes[name])) {
    const layout = scopeLayout(frame);
    for (const texture of sight.scopeBitmaps ?? SCOPE_BITMAPS) {
      const bitmap = sizes[texture]; if (!bitmap) continue;
      for (const q of layout.quads) out.push({ texture, x: q.x, y: q.y, w: q.size, h: q.size, turn: 0,
        // Reticle.setBitmaps: research341's scope sampling is 0.01..0.99,
        // bilinear. Both masks use the shared mirrored scopeLayout quads.
        u0: (q.flipX ? 0.99 : 0.01) * bitmap.width, u1: (q.flipX ? 0.01 : 0.99) * bitmap.width,
        v0: (q.flipY ? 0.99 : 0.01) * bitmap.height, v1: (q.flipY ? 0.01 : 0.99) * bitmap.height,
        rgba: [1, 1, 1, 1], linear: true });
    }
    bars(layout.bars);
    return out;
  }
  if (sight.mode === 'binoculars' && BINOCULAR_BITMAPS.some(name => !!sizes[name])) {
    const layout = binocularsLayout(frame);
    for (const q of layout.quads) {
      const bitmap = sizes[q.bitmap]; if (!bitmap) continue;
      out.push({ texture: q.bitmap, x: q.x, y: q.y, w: q.width, h: q.height, turn: 0,
        u0: (q.flipX ? BINOCULAR_UV.u1 : BINOCULAR_UV.u0) * bitmap.width,
        u1: (q.flipX ? BINOCULAR_UV.u0 : BINOCULAR_UV.u1) * bitmap.width,
        v0: BINOCULAR_UV.v0 * bitmap.height, v1: BINOCULAR_UV.v1 * bitmap.height, rgba: [1, 1, 1, 1] });
    }
    bars(layout.bars);
    return out;
  }
  const night = sizes['nvg_part.tif'];
  let nightBars: ReturnType<typeof nightLayout>['bars'] = [];
  if (sight.night && night) {
    const layout = nightLayout(frame);
    for (const q of layout.quads) out.push({ texture: 'nvg_part.tif', x: q.x, y: q.y, w: q.width, h: q.height, turn: 0,
      u0: q.flipX ? night.width : 0, u1: q.flipX ? 0 : night.width,
      v0: q.flipY ? night.height : 0, v1: q.flipY ? 0 : night.height, rgba: [1, 1, 1, 1] });
    nightBars = layout.bars;
  }
  const finish = () => { bars(nightBars); return out; };
  // XBOX-METER (`Reticle.render`, NU-2): set 4 draws the throw meter in the ring's and the arms' place -- the fill, then the
  // frame, each half its bitmap's rows from the centre line out (`MeterQuad.rows`), the upper half mirrored; a half of no
  // height is not drawn. Its centre is the owner's rule's (`GRENADE_METER_CENTRE_OWNER`: this frame's aim and knock).
  if (sight.set === 4) {
    const meterFrame = sizes[METER_BITMAPS.frame], meterFill = sizes[METER_BITMAPS.fill];
    if (!meterFrame || !meterFill) return finish();
    const centre = reticleLayout(frame, sight.aim, 0, sight.offset).centre;
    for (const q of meterLayout(frame, centre, sight.power ?? 0, meterFrame).quads) {
      if (!(q.height > 0)) continue;
      const texture = METER_BITMAPS[q.bitmap], bitmap = sizes[texture]!, tint = meterTint(q.bitmap);
      const line = q.rows[0] * bitmap.height, edge = q.rows[1] * bitmap.height;
      out.push(recordSampled({ texture, x: q.x, y: q.y, w: q.width, h: q.height, turn: 0, u0: 0, u1: bitmap.width,
        v0: q.half === 'top' ? edge : line, v1: q.half === 'top' ? line : edge, rgba: [...tint.rgb, tint.opacity] }, frame.height, samplers));
    }
    return finish();
  }
  if (![0, 1, 2].includes(sight.set)) return finish();
  const set = sight.set, names = RETICLE_SETS[set]!;
  const fixed = sizes[names.fixed], floating = sizes[names.floating!];
  if (!fixed || !floating) return finish();
  for (const q of reticleLayout(frame, sight.aim, sight.size, sight.offset,
    { fixed: fixed.width, fixedH: fixed.height, arm: floating.width, armH: floating.height }, set).quads) {
    const texture = q.part === 'fixed' ? names.fixed : names.floating!, bitmap = sizes[texture]!;
    out.push({ texture, x: q.x, y: q.y, w: q.width, h: q.height, turn: q.turns * Math.PI / 2,
      u0: q.flipX ? bitmap.width : 0, u1: q.flipX ? 0 : bitmap.width,
      v0: q.flipY ? bitmap.height : 0, v1: q.flipY ? 0 : bitmap.height,
      rgba: [...(q.part === 'fixed' ? [1, 1, 1] as const : reticleTint('rest')), 1] });
  }
  return finish();
}

/** Reticle.setSet refuses a missing pair and keeps the last drawn firearm set; set 4 needs the meter's two bitmaps. */
export function reticleDrawSet(requested: number, previous: number,
  sizes: Readonly<Record<string, { width: number; height: number }>>): number {
  if (requested === 4) return sizes[METER_BITMAPS.frame] && sizes[METER_BITMAPS.fill] ? 4 : previous;
  const names = RETICLE_SETS[requested];
  return [0, 1, 2].includes(requested) && names && sizes[names.fixed] && sizes[names.floating!] ? requested : previous;
}

/**
 * THREAT-MARKS on the raw HUD: `Reticle.layThreat`'s state and rules, line for line, over this fork's frame -- the first
 * four sprites' show state by the set (hidden under -1 or a death, left under 6, 8 and 10), ChangeReticule's `Aw`/`Ah`
 * kept from the last set that had them (`threatArm`), the size held under set 4, the relayout every frame but under set 4
 * (laid there once at the change, then moved with the meter's live centre: OT.R124), and each mark's gate
 * (`alpha > 0`, quads 4-7 or the first four shown). Nothing of the rule is decided here.
 */
export class ThreatLay {
  private prevSet: number | null = null;
  private arm: { w: number; h: number } | null = null;
  private firstFour = true;
  private size = 0;
  private laid: (ThreatVertex[] | null)[] = new Array<ThreatVertex[] | null>(8).fill(null);
  private centre: [number, number] | null = null;
  /** Where the last frame of a drawn set other than 4 laid the reticle (`Reticle.render`'s `laid`). */
  private at: { aim: [number, number]; offset: [number, number] } = { aim: [0.5, 0.5], offset: [0, 0] };

  /**
   * One HUD frame. `hudSet` the set asked this frame (before the page's refusals), `drawnSet` the one drawn
   * (`reticleDrawSet`), `size` the reticle's drawn size, `bitmap` a set bitmap's size by name (the map's, loaded or not).
   */
  lay(frame: { width: number; height: number }, sight: Pick<ReticleFrame, 'aim' | 'offset' | 'size' | 'threat'>, hudSet: number, drawnSet: number,
    bitmap: (name: string) => { width: number; height: number } | null): ThreatMark[] {
    if (drawnSet !== 4) this.at = { aim: [sight.aim[0], sight.aim[1]], offset: [sight.offset[0], sight.offset[1]] };
    const mark = bitmap(THREAT_BITMAP), gate = sight.threat;
    if (!mark || !gate || frame.height <= 0) return [];
    const set = gate.dead ? -1 : hudSet, prev = this.prevSet;
    this.prevSet = set;
    if (set === -1) this.firstFour = false;
    else if (!THREAT_LEAVE_SETS.has(set)) this.firstFour = true;
    if (set !== -1) {
      const names = RETICLE_SETS[set], name = names ? names.floating ?? names.fixed : null;
      const arm = threatArm(set, name ? bitmap(name) : null);
      if (arm) this.arm = arm;
    }
    if (set !== 4) this.size = sight.size;
    const meterDrawn = set === 4 && drawnSet === 4;
    const meterCentre = (): [number, number] => {
      const s = meterCentreSource(GRENADE_METER_CENTRE_OWNER, this.at, { aim: sight.aim, offset: sight.offset });
      return reticleLayout(frame, s.aim, 0, s.offset).centre;
    };
    if ((set !== 4 || prev !== 4) && this.arm) {
      const centre = meterDrawn ? meterCentre() : reticleLayout(frame, this.at.aim, 0, this.at.offset).centre;
      threatLayout(frame, centre, this.size, this.arm, mark, gate.values).forEach((q, i) => { if (q) this.laid[i] = q.vertices; });
      this.centre = centre;
    } else if (meterDrawn && GRENADE_METER_CENTRE_OWNER === 'the live centre' && this.centre) {
      const c = meterCentre(), dx = c[0] - this.centre[0], dy = c[1] - this.centre[1];
      if (dx !== 0 || dy !== 0) {
        this.laid = this.laid.map((q) => (q ? q.map((v) => ({ ...v, x: v.x + dx, y: v.y + dy })) : q));
        this.centre = c;
      }
    }
    const out: ThreatMark[] = [];
    for (let i = 0; i < 8; i++) {
      const alpha = gate.values.alpha[i] ?? 0, vertices = this.laid[i];
      if (gate.shown && alpha > 0 && vertices && (i >= 4 || this.firstFour)) out.push({ vertices, opacity: Math.min(1, alpha / THREAT_ALPHA_SCALE_READING) });
    }
    return out;
  }
}
