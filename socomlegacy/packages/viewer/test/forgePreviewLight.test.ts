import { describe, expect, it } from 'vitest';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { Effects, holdsLight } from '../src/effects';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION, previewLightFloor } from '../src/forge/previewAssets';

/**
 * The Forge's preview of an effect that only lights (MP2's `light_flash_large`, `blue_chem_light`, the scoped muzzles'
 * `zoom_flash_fire`): the zAnim `LIGHT` draws as a second pass over the surfaces in its reach (`../src/effectLights`,
 * research 89 §10), and the preview has none -- so it showed nothing. The preview lays a floor under it
 * (`FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION`) as the light's receiver.
 */
const prog = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 's0', activation: 1, ops }] });
// MP2's `light_flash_large`, as read (its flags 1516: at the context's point, no node; the explosion's add, 0x48).
const flash = { op: 'light', light: { flags: 1516, node: null, atContext: true, offset: [0, 0, 0], rgb: [214, 160, 90], opacity: 64, blend: 72, ranges: [[0, 100, 190], [0.5, 0, 0], [1, 0, 0]], duration: 1 } } as unknown as EffectOp;
const wait = { op: 'wait', seconds: 100, range: 0, frames: null } as EffectOp;

describe('holdsLight: an effect that lights, itself or through what it calls', () => {
  const programs = [
    prog('flash', [flash, wait]),
    prog('calls_flash', [{ op: 'call', anim: 'FLASH' } as EffectOp]),
    prog('puff', [{ op: 'particles', source: { name: 'p' } } as unknown as EffectOp]),
    prog('loop_a', [{ op: 'call', anim: 'loop_b' } as EffectOp]),
    prog('loop_b', [{ op: 'call', anim: 'loop_a' } as EffectOp]),
  ];
  it('finds the light, by any case, through a call', () => {
    expect(holdsLight(programs, 'flash')).toBe(true);
    expect(holdsLight(programs, 'Calls_Flash')).toBe(true);
  });
  it('none in particles alone, a call cycle or a missing name', () => {
    expect(holdsLight(programs, 'puff')).toBe(false);
    expect(holdsLight(programs, 'loop_a')).toBe(false);
    expect(holdsLight(programs, 'nothing')).toBe(false);
  });
});

describe("the preview's floor takes a light's pass", () => {
  const rig = (floor: Group | null): Effects => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData({
      archive: 'T', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
      ambient: [], sceneNodes: [], hitAnims: [], missing: [], programs: [prog('flash', [flash, wait])],
    });
    if (floor) fx.setLightReceivers(() => [floor]);
    return fx;
  };

  it('a floor below the effect, opaque, wider than the frame', () => {
    const floor = previewLightFloor();
    floor.updateWorldMatrix(true, true);
    const { drop, size } = FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION;
    expect(new Vector3().setFromMatrixPosition(floor.children[0]!.matrixWorld).y).toBe(-drop);
    expect(drop).toBeGreaterThanOrEqual(1);       // the pass's gate, min(h, 1): a surface level with the light takes none
    expect(size).toBeGreaterThan(0);
  });

  it('with no floor, a light lights nothing; with it, its pass shows on the floor', () => {
    const bare = rig(null);
    bare.playAt('flash', 'forge_preview', new Matrix4());
    bare.update(1 / 30, new PerspectiveCamera());
    expect(bare.stats().lights.live).toBe(1);
    expect(bare.stats().lights.overlays).toBe(0);

    const floor = previewLightFloor();
    const fx = rig(floor);
    const group = new Group();
    group.add(fx.object, floor);
    fx.playAt('flash', 'forge_preview', new Matrix4());
    fx.update(1 / 30, new PerspectiveCamera());
    expect(fx.stats().lights.live).toBe(1);
    expect(fx.stats().lights.overlays).toBeGreaterThan(0);
  });
});
