import { Color, MeshStandardMaterial, SRGBColorSpace, Texture, NoColorSpace, type MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { unlitMaterial } from '../../src/modelPackRuntime';
import { glbGeometry } from '../../src/forge/geometry/glbGeometry';
import { quadGlb } from './glbFixture';

/** The colour an imported model's file carries reaches both draw paths as the same numbers: 1.0 the texel unchanged. */
describe('an imported model\'s colours on both paths', () => {
  it('geometry: a corner colour is the base-colour factor times COLOR_0, 1.0 the unity', () => {
    const m = glbGeometry(quadGlb({}, undefined, undefined, { materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 1] }, doubleSided: true }] }), { unitsPerMetre: 1 }).mesh;
    expect(m.cColor.slice(0, 4)).toEqual([0.5, 1, 1, 1]);
  });
  it('prop: the unlit material keeps the factor in linear, the texel as stored, the vertex colours on', () => {
    const map = new Texture(); map.colorSpace = SRGBColorSpace;
    const src = new MeshStandardMaterial({ map, vertexColors: true });
    src.color.setRGB(0.5, 1, 1);                               // GLTFLoader's linear factor
    const basic = unlitMaterial(src) as MeshBasicMaterial;
    expect(basic.type).toBe('MeshBasicMaterial');
    expect(basic.color.r).toBeCloseTo(0.5, 2);
    expect(basic.map?.colorSpace).toBe(NoColorSpace);
    expect(basic.vertexColors).toBe(true);
    expect(new Color().copy(basic.color).g).toBe(1);
  });
});
