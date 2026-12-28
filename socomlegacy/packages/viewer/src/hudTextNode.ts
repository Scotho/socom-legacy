import type {Texture} from 'three';
import {MeshBasicNodeMaterial, type Node} from 'three/webgpu';
import {dot, float, Fn, fwidth, length, materialColor, max, min, mix, smoothstep, texture, textureSize, uv, vec2, vec4} from 'three/tsl';

/** Only the full renderer supplies a node material for name labels. Shared layout stays independent of TSL. */
export const nameGlyphs = {
  Material: MeshBasicNodeMaterial,
  node: (map: Texture) => vec4(materialColor.rgb, crispSample(map).a),
};

/** Crisp font smoothing, a browser adaptation. Reconstruct coverage before the HUD applies tint and fade. */
export function crispSample(map: Texture, symbols = false): Node<'vec4'> {
  return Fn(() => {
    const at = uv(), atlas = texture(map, at);
    // TextureSizeNode returns uvec2 at mip 0, though the declaration omits its vector type.
    const tx = vec2(1).div(vec2(textureSize(atlas) as unknown as Node<'uvec2'>)).toVar();
    const u = vec2(tx.x, 0), v = vec2(0, tx.y);
    const alpha = (p: Node<'vec2'>) => atlas.sample(p).a;
    const gradient = (p: Node<'vec2'>, radius: number) => {
      const x = u.mul(radius), y = v.mul(radius);
      return vec2(alpha(p.add(x)).sub(alpha(p.sub(x))), alpha(p.add(y)).sub(alpha(p.sub(y)))).toVar();
    };
    const x = u.mul(0.8), y = v.mul(0.8);
    const a = atlas.sample(at.add(x)), b = atlas.sample(at.sub(x));
    const c = atlas.sample(at.add(y)), d = atlas.sample(at.sub(y));
    const grad = vec2(a.a.sub(b.a), c.a.sub(d.a)).toVar(), amplitude = length(grad).toVar();
    // The markings inside opaque buttons live in RGB. Bound the contrast by the local colour range.
    let rgb = atlas.rgb;
    if (symbols) {
      const low = min(min(a, b), min(c, d)), high = max(max(a, b), max(c, d));
      const mean = a.rgb.add(b.rgb).add(c.rgb).add(d.rgb).mul(0.25);
      const detail = rgb.add(rgb.sub(mean).mul(0.55)).clamp(min(rgb, low.rgb), max(rgb, high.rgb));
      rgb = mix(rgb, detail, smoothstep(0.5, 1, min(atlas.a, low.a)));
    }
    const n = grad.div(max(amplitude, 0.0001)).toVar();
    const slope = min(n.x.abs(), n.y.abs());
    const original = atlas.a.sub(0.5).mul(1.55).add(0.5).clamp(0, 1).toVar();

    // Fit the half-opacity contour with four bilinear samples of a cubic B-spline.
    const loc = at.div(tx).sub(0.5).toVar();
    const f = loc.fract().toVar(), r = vec2(1).sub(f).toVar();
    const outer = (x: Node<'vec2'>) => x.mul(x).mul(x).div(6).toVar();
    const inner = (x: Node<'vec2'>) =>
      vec2(4).sub(vec2(6).mul(x).mul(x)).add(vec2(3).mul(x).mul(x).mul(x)).div(6);
    const w0 = outer(r), w3 = outer(f);
    const lo = w0.add(inner(f)), hi = inner(r).add(w3).toVar();
    const start = loc.floor().add(0.5).sub(w0.div(lo)).mul(tx).toVar();
    const end = loc.floor().add(1.5).add(w3.div(hi)).mul(tx).toVar();
    const fitted = mix(
      mix(alpha(start), alpha(vec2(end.x, start.y)), hi.x),
      mix(alpha(vec2(start.x, end.y)), alpha(end), hi.x), hi.y);
    const edge = fitted.sub(0.5).mul(mix(1.02, 1.3, smoothstep(0.42, 1, amplitude)));
    const candidate = edge.mul(1.55).add(0.5).clamp(0, 1);
    const mask = smoothstep(0.025, 0.21, slope).mul(smoothstep(0.12, 0.62, amplitude));

    // Where the edge turns or ends, preserve corners with four subpixel taps.
    const tangent = vec2(n.y.negate(), n.x).mul(tx).mul(1.22).toVar();
    const g1 = gradient(at.add(tangent).toVar(), 0.75), g2 = gradient(at.sub(tangent).toVar(), 0.75);
    const len1 = length(g1).toVar(), len2 = length(g2).toVar();
    const straight = dot(g1, g2).div(max(len1.mul(len2), 0.0001));
    const continuity = smoothstep(0.12, 0.9, straight).mul(smoothstep(0.08, 0.41, min(len1, len2)));
    const px = min(fwidth(at).mul(0.17), tx.mul(0.39)).toVar();
    const offset = vec2(px.x, px.y.negate());
    const taps = vec4(alpha(at.add(px)), alpha(at.sub(px)), alpha(at.add(offset)), alpha(at.sub(offset)));
    const subpixel = dot(taps.sub(0.5).mul(1.55).add(0.5).clamp(0, 1), vec4(0.25));
    const reference = mix(original, subpixel, smoothstep(0.035, 0.31, slope).mul(smoothstep(0.18, 0.65, amplitude)));
    return vec4(rgb, mix(mix(original, candidate, mask), reference, float(1).sub(continuity)));
  })();
}
