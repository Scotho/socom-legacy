import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three';
import { HeldBandMesh, heldPartDrawn, setHeldBandEye, type HeldBand } from '../src/heldBand';
import { EffectLights } from '../src/effectLights';

/**
 * R620 (Codex's review of 515fc46f77): ONE question -- `heldPartDrawn` -- asked by every pass that draws or caches a held
 * weapon. (c) the eye is the SCENE ROOT's, not a module global: two worlds on one page answer for their own cameras;
 * (a) an effect light's overlay of a banded part carries the part's band and asks the same question. (b), the shadow
 * cache, is held in `charShadowMount.test.ts` ("a held part's band flipping ... renders the map again").
 */
const far: HeldBand = { band: { nearFade: [60, 60], farFade: [800, 800] }, at: [0, 0, 0], last: true };
const part = (): HeldBandMesh => { const m = new HeldBandMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()); m.userData.heldBand = far; return m; };

describe('R620: one held-part question, every pass', () => {
  it('(c) two scenes, two eyes: each answers for its own camera', () => {
    const a = new Scene(), b = new Scene();
    const pa = part(), pb = part();
    a.add(pa); b.add(pb); a.updateMatrixWorld(true); b.updateMatrixWorld(true);
    setHeldBandEye(a, { x: 5, y: 0, z: 0 });                 // close: the far copy out
    setHeldBandEye(b, { x: 200, y: 0, z: 0 });               // far: the far copy in
    expect(heldPartDrawn(pa)).toBe(false);
    expect(heldPartDrawn(pb)).toBe(true);
    setHeldBandEye(a, null);
    expect(heldPartDrawn(pa)).toBe(true);                    // no eye on its scene: drawn as before
    expect(heldPartDrawn(pb)).toBe(true);
  });

  it("(a) an effect light's overlay of a banded part carries the band and asks the same question", () => {
    const scene = new Scene(), root = new Group();
    const p = part();
    root.add(p, new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    scene.add(root); scene.updateMatrixWorld(true);
    const lights = new EffectLights();
    lights.setReceivers(() => [root]);
    lights.warmMeshes();
    const overlays: Mesh[] = [];
    root.traverse((o) => { if ((o as Mesh).isMesh && o.userData['effectLightPass'] && (o as Mesh).geometry === p.geometry) overlays.push(o as Mesh); });
    expect(overlays.length).toBeGreaterThan(0);
    for (const o of overlays) {
      expect(o.userData['heldBand']).toEqual(far);
      setHeldBandEye(scene, { x: 5, y: 0, z: 0 });
      expect(heldPartDrawn(o)).toBe(false);
      setHeldBandEye(scene, { x: 200, y: 0, z: 0 });
      expect(heldPartDrawn(o)).toBe(true);
    }
  });
});
