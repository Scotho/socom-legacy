import { afterEach, expect, it, vi } from 'vitest';
import { Matrix4, MeshBasicMaterial, PerspectiveCamera, Texture, type Mesh } from 'three';
import { particleColour, type ParticleSource } from '@s2u/scene';
import { ParticleGeometry } from '../src/particleGeometry';
import { particleTint, setParticleWash } from '../src/particleTint';

vi.mock('../src/effectMaterials', () => { throw new Error('Particle geometry must not load production materials'); });
afterEach(() => setParticleWash(null));

/**
 * A product-track bit test (#1109's P1, 604f64ccdd: the particle colour kept in one reused scratch; it changes nothing
 * the game draws). The reference is the old composition itself, `particleTint(particleColour(source, t))`. One colour
 * key, so every life fraction samples the same colour; a wash that moves each colour lane, the four values all
 * different; no fade pairs, so the alpha is the tinted alpha times 1.
 */
const source: ParticleSource = {
  flagsA: 0x4013, flagsB: 0, name: 'trail', setActive: true, node: -6, follow: true, perEvent: 1, events: -1, interval: 1,
  perDistance: true, type: 2, streak: null, spin: null, offset: [0, 0, 0], baseVelocity: [0, 0, 0], worldVelocity: [0, 0, 0],
  baseFrom: 'fixed', worldFrom: 'fixed', baseScale: 0, worldScale: 0, baseUnit: false, worldUnit: false, atContext: false,
  atNode: false, positionBlock: null, randomVelocity: [[0, 0], [0, 0], [0, 0]], box: [[0, 0], [0, 0], [0, 0]], accel: [0, 0, 0],
  friction: 0, size: [1, 1], startAge: [0, 0], lifetime: [100, 100], nearFade: null, farFade: null, textures: [], textureMode: 'first',
  texture: null, colours: [[0, 0.25, 0.5, 0.75, 0.875]], scales: [],
};

it("draws the old composition's tinted colour in every lane of every vertex", () => {
  setParticleWash([2, 1.5, 0.5, 8]);
  const material = new MeshBasicMaterial({ map: new Texture() });
  const particles = new ParticleGeometry(() => 0.5, () => material);
  const node = new Matrix4(), camera = new PerspectiveCamera();
  camera.position.set(0, 10, 20); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  particles.emit(source, node, {}, 'fixture', () => true, null, () => node);
  particles.update(1 / 60, camera);
  node.makeTranslation(3, 0, 0); particles.update(1 / 60, camera);
  expect(particles.count()).toBe(3);
  const col = (particles.object.children[0] as Mesh).geometry.attributes.color!.array;
  const want = particleTint(particleColour(source, 0.5)).map(Math.fround);
  expect(new Set(want).size).toBe(4);
  for (let v = 0; v < 12; v++) expect(Array.from(col.slice(v * 4, v * 4 + 4))).toEqual(want);
  particles.setTextures(new Map());
});
