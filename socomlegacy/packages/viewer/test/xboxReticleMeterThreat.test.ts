import { describe, expect, it } from 'vitest';
import { gsHalf, meterLayout, meterTint, RETICLE_SAMPLER_WITHOUT_RECORD, reticleLayout, threatArm, threatLayout, type ThreatVertex } from '../src/reticle';
import type { ReticleSampler } from '../src/hudBitmaps';
import { METER_BITMAPS, reticleDrawSet, reticleQuads, THREAT_BITMAP, threatQuad, ThreatLay, type ReticleFrame, type ReticleQuad } from '../src/xboxPrototype/reticleFrame';

/**
 * XBOX-METER and THREAT-MARKS on the raw HUD (`../src/xboxPrototype/reticleFrame`): the Lite page draws the grenade's throw
 * meter and the eight threat marks with the shared reticle's own layouts and rules (`../src/reticle` `meterLayout`,
 * `threatLayout`, `Reticle.layThreat`). These hold the fork's drawing to those layouts; they read nothing of the original.
 */
const FRAME = { width: 1280, height: 896 };
const B64 = { width: 64, height: 64 }, MARK = { width: 32, height: 16 };
const SIZES = { [METER_BITMAPS.frame]: B64, [METER_BITMAPS.fill]: B64, [THREAT_BITMAP]: MARK,
  'ret_rifle_01.tif': B64, 'ret_rifle_02.tif': { width: 16, height: 32 } };
const sight = (over: Partial<ReticleFrame> = {}): ReticleFrame => ({ visible: true, aim: [0.5, 0.5], size: 20, offset: [3, -4], set: 4, mode: 'reticle', ...over });

/** A quad's four corners as `RawHud.quads` lays them (no half-texel), each with its texture coordinate as a fraction. */
function corners(q: ReticleQuad, bitmap: { width: number; height: number }): ThreatVertex[] {
  const c = Math.cos(q.turn), s = Math.sin(q.turn);
  return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([fx, fy]) => {
    const x = fx! * q.w, y = fy! * q.h;
    return { x: q.x + x * c - y * s, y: q.y + x * s + y * c, s: (fx! > 0 ? q.u1 : q.u0) / bitmap.width, t: (fy! > 0 ? q.v1 : q.v0) / bitmap.height };
  });
}

describe('XBOX-METER: set 4 draws the throw meter', () => {
  it('lays the fill then the frame, each half, at the shared layout, in the meter\'s own tints, rows from the centre line out', () => {
    const s = sight({ power: 0.5 });
    const quads = reticleQuads(FRAME, s, SIZES);
    const want = meterLayout(FRAME, reticleLayout(FRAME, s.aim, 0, s.offset).centre, 0.5, B64).quads;
    expect(quads.map((q) => q.texture)).toEqual([METER_BITMAPS.fill, METER_BITMAPS.fill, METER_BITMAPS.frame, METER_BITMAPS.frame]);
    quads.forEach((q, i) => {
      const w = want[i]!, tint = meterTint(w.bitmap);
      expect([q.x, q.y, q.w, q.h, q.turn]).toEqual([w.x, w.y, w.width, w.height, 0]);
      expect(q.rgba).toEqual([...tint.rgb, tint.opacity]);
      expect([q.u0, q.u1]).toEqual([0, 64]);
      // The centre line holds the bitmap's row `rows[0]`, the outer edge `rows[1]`: the top half's line is its bottom edge.
      const line = w.half === 'top' ? q.v1 : q.v0, edge = w.half === 'top' ? q.v0 : q.v1;
      expect([line, edge]).toEqual([w.rows[0] * 64, w.rows[1] * 64]);
    });
    expect(quads[0]!.v1).toBe(0); expect(quads[0]!.v0).toBe(32);   // the fill at half power: rows 0..32, row 0 on the line
  });
  it('at no power draws the frame alone; with a meter bitmap missing draws nothing and the set is refused', () => {
    expect(reticleQuads(FRAME, sight({ power: 0 }), SIZES).map((q) => q.texture)).toEqual([METER_BITMAPS.frame, METER_BITMAPS.frame]);
    expect(reticleQuads(FRAME, sight(), SIZES).length).toBe(2);   // no power given: 0
    const { [METER_BITMAPS.fill]: _fill, ...noFill } = SIZES;
    expect(reticleQuads(FRAME, sight({ power: 1 }), noFill)).toEqual([]);
    expect(reticleDrawSet(4, 1, SIZES)).toBe(4);
    expect(reticleDrawSet(4, 1, noFill)).toBe(1);
    expect(reticleDrawSet(1, 4, SIZES)).toBe(1);
  });
});

describe('THREAT-MARKS on the raw HUD', () => {
  const values = { breadth: [1, 0.75, 0.5, 1, 0.25, 0.6, 1, 0.9], alpha: [50, 40, 30, 20, 10, 50, 25, 5] };
  const bitmap = (name: string) => (SIZES as Record<string, { width: number; height: number }>)[name] ?? null;

  it('each laid mark is one quad whose corners and texture coordinates are the shared layout\'s six vertices', () => {
    const centre: [number, number] = [640, 448];
    const laid = threatLayout(FRAME, centre, 20, threatArm(1, SIZES['ret_rifle_02.tif'])!, MARK, values);
    expect(laid.every((q) => q !== null)).toBe(true);
    for (const mark of laid) {
      const q = threatQuad({ vertices: mark!.vertices, opacity: 0.5 }, MARK), cs = corners(q, MARK);
      expect(q.texture).toBe(THREAT_BITMAP); expect(q.rgba).toEqual([1, 1, 1, 0.5]);
      for (const v of mark!.vertices) {
        const c = cs.find((k) => Math.hypot(k.x - v.x, k.y - v.y) < 1e-6);
        expect(c, `${mark!.quad}: a vertex off the quad's corners`).toBeDefined();
        expect(c!.s).toBeCloseTo(v.s, 9); expect(c!.t).toBeCloseTo(v.t, 9);
      }
    }
  });
  it('lays the marks every frame about the reticle\'s centre, each at its alpha over 128; none without the gate or the bitmap', () => {
    const lay = new ThreatLay(), s = sight({ set: 1, threat: { values, shown: true, dead: false } });
    const marks = lay.lay(FRAME, s, 1, 1, bitmap);
    const want = threatLayout(FRAME, reticleLayout(FRAME, s.aim, 0, s.offset).centre, 20, threatArm(1, SIZES['ret_rifle_02.tif'])!, MARK, values);
    expect(marks.map((m) => m.opacity)).toEqual(values.alpha.map((a) => a / 128));
    marks.forEach((m, i) => expect(m.vertices).toEqual(want[i]!.vertices));
    expect(new ThreatLay().lay(FRAME, { ...s, threat: { values, shown: false, dead: false } }, 1, 1, bitmap)).toEqual([]);
    expect(new ThreatLay().lay(FRAME, s, 1, 1, () => null)).toEqual([]);
    expect(new ThreatLay().lay(FRAME, sight({ set: 1 }), 1, 1, bitmap)).toEqual([]);
    // Drawn with the reticle hidden: the marks are outside its gate.
    expect(reticleQuads(FRAME, { ...s, visible: false, marks }, SIZES).length).toBe(8);
    expect(reticleQuads(FRAME, { ...s, visible: false }, SIZES)).toEqual([]);
  });
  it('a death hides the first four and keeps the last four fading (THREAT_DEAD_FADE_READING); alive again, all eight', () => {
    const lay = new ThreatLay(), s = sight({ set: 1, threat: { values, shown: true, dead: false } });
    expect(lay.lay(FRAME, s, 1, 1, bitmap).length).toBe(8);
    const dead = lay.lay(FRAME, { ...s, threat: { values, shown: true, dead: true } }, 1, 1, bitmap);
    expect(dead.map((m) => m.opacity)).toEqual(values.alpha.slice(4).map((a) => a / 128));
    expect(lay.lay(FRAME, s, 1, 1, bitmap).length).toBe(8);
  });
  it('under set 4 the marks are laid once at the change and then travel with the meter\'s live centre, their shape held (OT.R124)', () => {
    const lay = new ThreatLay(), gate = { values, shown: true, dead: false };
    lay.lay(FRAME, sight({ set: 1, threat: gate }), 1, 1, bitmap);
    const first = lay.lay(FRAME, sight({ set: 4, threat: gate }), 4, 4, bitmap);
    const wider = { breadth: values.breadth.map(() => 1), alpha: values.alpha };
    const moved = lay.lay(FRAME, sight({ set: 4, offset: [13, -4], threat: { ...gate, values: wider } }), 4, 4, bitmap);
    const dx = reticleLayout(FRAME, [0.5, 0.5], 0, [13, -4]).centre[0] - reticleLayout(FRAME, [0.5, 0.5], 0, [3, -4]).centre[0];
    expect(dx).not.toBe(0);
    moved.forEach((m, i) => m.vertices.forEach((v, k) => {
      expect(v.x).toBeCloseTo(first[i]!.vertices[k]!.x + dx, 9); expect(v.y).toBeCloseTo(first[i]!.vertices[k]!.y, 9);
    }));
  });
});

// Review F4 (#1043): `../src/reticle`'s B-77 sampling -- each bitmap uploaded with its record's filter (`texture`'s
// `sampler ?? RETICLE_SAMPLER_WITHOUT_RECORD`), and a part drawn linear moved half a PS2 pixel (`gsHalf`) down and right:
// the meter by `gsMove` (`Reticle.render`), the threat marks by `layThreat`'s `d`; a nearest part not moved.
describe('XBOX-METER and THREAT-MARKS: each bitmap sampled as the full page samples it', () => {
  const values = { breadth: [1, 1, 1, 1, 1, 1, 1, 1], alpha: [40, 40, 40, 40, 40, 40, 40, 40] };
  const bitmap = (name: string) => (SIZES as Record<string, { width: number; height: number }>)[name] ?? null;
  const linear: ReticleSampler = { linear: true, wrapS: 'clamp', wrapT: 'clamp' };
  const marks = () => new ThreatLay().lay(FRAME, sight({ set: 1, threat: { values, shown: true, dead: false } }), 1, 1, bitmap);
  it('a linear record draws its quads linear and moved by gsHalf; a nearest one, and none, as laid', () => {
    const samplers: Record<string, ReticleSampler> = { [METER_BITMAPS.fill]: linear, [THREAT_BITMAP]: linear,
      [METER_BITMAPS.frame]: { ...linear, linear: false } };
    const half = gsHalf(FRAME.height), s = sight({ power: 0.5, marks: marks() });
    const plain = reticleQuads(FRAME, s, SIZES), sampled = reticleQuads(FRAME, s, SIZES, samplers);
    expect(sampled.length).toBe(plain.length);
    sampled.forEach((q, i) => {
      const p = plain[i]!, on = samplers[q.texture]?.linear === true;
      expect(q.linear === true).toBe(on);
      expect([q.x, q.y]).toEqual(on ? [p.x + half, p.y + half] : [p.x, p.y]);
      expect([q.w, q.h, q.turn, q.u0, q.u1, q.v0, q.v1]).toEqual([p.w, p.h, p.turn, p.u0, p.u1, p.v0, p.v1]);
    });
    expect(sampled.filter((q) => q.linear).map((q) => q.texture)).toEqual([METER_BITMAPS.fill, METER_BITMAPS.fill, ...new Array<string>(8).fill(THREAT_BITMAP)]);
    // No record: RETICLE_SAMPLER_WITHOUT_RECORD's filter, as the full page's `texture`.
    const none = reticleQuads(FRAME, s, SIZES, {});
    expect(none.every((q) => (q.linear === true) === RETICLE_SAMPLER_WITHOUT_RECORD.linear)).toBe(true);
    expect(none.map((q) => [q.x, q.y])).toEqual(plain.map((q) => [q.x, q.y]));
  });
});
