import { describe, expect, it } from 'vitest';
import { decodeEffectOp } from '../src/effects';

/**
 * LENS-FOG-COMMANDS (r0004 parity A11; research 456 s5; reading, pending review): the camera's fog colour in set 0's CAMERA
 * (28; r0004 `FUN_00266a90` D4:L119001-119007) and CAMERA_PARAMS (69; `FUN_00292d10` D4:L145687-145689). The words are the
 * lens animations' own (`lensFogCommandsDisc.devdisc.test.ts` reads them off the disc); every other byte is 0 there.
 */

function command(id: number, size: number, words: Record<number, number>, floats: Record<number, number> = {}, set = 0): { set: number; cmd: number; bytes: Uint8Array } {
  const bytes = new Uint8Array(size), v = new DataView(bytes.buffer);
  v.setUint32(0, id | (size << 18), true);
  for (const [o, w] of Object.entries(words)) v.setUint32(Number(o), w, true);
  for (const [o, f] of Object.entries(floats)) v.setFloat32(Number(o), f, true);
  return { set, cmd: id, bytes };
}
const camera = (flags: number, rgb: [number, number, number], set = 0) =>
  command(28, 132, { 4: flags }, { 0x60: rgb[0], 0x6c: rgb[1], 0x78: rgb[2], 0x80: 0.001 }, set);

describe('the camera fog commands a lens animation carries', () => {
  it('the goggles\' and the thermal\'s CAMERA: the end colour and its time', () => {
    const f = Math.fround;
    expect(decodeEffectOp(camera(0x01008000, [0, 0.02, 0]), [])).toEqual({ op: 'other', cmd: 28, name: 'CAMERA', cameraFog: { rgb: [0, f(0.02), 0], seconds: f(0.001) } });
    expect(decodeEffectOp(camera(0x01008000, [0, 0, 0.01]), [])).toEqual({ op: 'other', cmd: 28, name: 'CAMERA', cameraFog: { rgb: [0, 0, f(0.01)], seconds: f(0.001) } });
  });

  it('a CAMERA without the end-colour bit, or with a given start (0x4000), carries none', () => {
    expect(decodeEffectOp(camera(0x01000000, [0, 1, 0]), [])).toEqual({ op: 'other', cmd: 28, name: 'CAMERA' });
    expect(decodeEffectOp(camera(0x0100c000, [0, 1, 0]), [])).toEqual({ op: 'other', cmd: 28, name: 'CAMERA' });
  });

  it('CAMERA_PARAMS restores with bit 1 alone: the save (bit 0) and mp62\'s script (0) carry none', () => {
    expect(decodeEffectOp(command(69, 40, { 4: 2 }), [])).toEqual({ op: 'other', cmd: 69, name: 'cmd 69', cameraFog: { restore: true } });
    expect(decodeEffectOp(command(69, 40, { 4: 1 }), [])).toEqual({ op: 'other', cmd: 69, name: 'cmd 69' });
    expect(decodeEffectOp(command(69, 40, { 4: 0 }), [])).toEqual({ op: 'other', cmd: 69, name: 'cmd 69' });
  });

  it('another set\'s 28 is another command', () => {
    expect(decodeEffectOp(camera(0x01008000, [0, 0.02, 0], 2), [])).not.toHaveProperty('cameraFog');
  });
});
