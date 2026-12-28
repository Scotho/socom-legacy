import { describe, expect, it } from 'vitest';
import { decodeEffectOp, ZCMD } from '../src/index';

describe('FIRE_WEAPON full command (research 174 section 11)', () => {
  it('keeps the signed direction node, unnormalized vector, independent ammo and ignore-DI flag', () => {
    // FUN_0025ccb0 D:L107197-107280, D:L107318-107320; synthetic 44-byte command.
    const bytes = new Uint8Array(44), v = new DataView(bytes.buffer);
    bytes.set([3, 1, 2, 0, 4, 0xf9, 1], 4);
    v.setFloat32(12, -1, true); v.setFloat32(16, 0.125, true);
    [1, 2, 3, 0.125, -0.25, -0.75].forEach((x, i) => v.setFloat32(20 + i * 4, x, true));
    expect(decodeEffectOp({ set: 0, cmd: ZCMD.FIRE_WEAPON, bytes }, ['NA', 'Independent Ammo', 'RPG']))
      .toEqual({ op: 'fireWeapon', weapon: 'RPG', ammo: 'Independent Ammo', node: 4,
        directionNode: -7, direction: [0.125, -0.25, -0.75], ignoreExplosionDI: true,
        f1: -1, f2: 0.125, offset: [1, 2, 3], atContext: true });
  });

  it('keeps a world-space direction when +9 is zero and does not infer flag 10 from unrelated bits', () => {
    const bytes = new Uint8Array(44), v = new DataView(bytes.buffer);
    bytes[10] = 2;
    v.setFloat32(40, -0.5, true);
    expect(decodeEffectOp({ set: 0, cmd: ZCMD.FIRE_WEAPON, bytes }, ['NA']))
      .toMatchObject({ directionNode: 0, direction: [0, 0, -0.5] });
    expect(decodeEffectOp({ set: 0, cmd: ZCMD.FIRE_WEAPON, bytes }, ['NA']))
      .not.toHaveProperty('ignoreExplosionDI');
  });
});
