import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { FogSettings } from '../src/fog';
import { DEFAULT_LIGHTING } from '../src/lighting';
import type { LoadedMap } from '../src/loadMap';
import {
  CameraFog, liftFog, MP62_FOG_ZERO_BELOW, MP62_LENS_BODY_READING, mp62LensFog,
} from '../src/matchCore';

/**
 * LATER 1669's night-vision part (atlas lead L96; research 456 s4; reading, pending review): r0001's
 * `CZKit::Apply_LensEffects` `FUN_005c1800` always writes the camera's fog colour +0xd0..+0xdc -- the plain fog colour
 * with the lens off (D:L476781-476787), the lens times it with the lens on (D:L476794-476802). r0004's twin
 * (0x005c8660) skips both writes (the test D4:L518578-518585; the off write D4:L518593-518601, the on write
 * D4:L518606-518617, the latter only with a tint, D4:L518605) under RestoreParams' four terms: the region test (mask 4),
 * the mission name's '6','2' at characters 2 and 3, and the body's +0x24 below 1535.0 -- of the kit's body
 * (`MP62_LENS_BODY_READING`). The port's lens write is the goggles' `refreshFog(lens)`: `mp62LensFog` answers the write
 * the page's store takes (`CameraFog.lens`), null where it is skipped (the store left as it is: MP62-LENS-FOG fold 3,
 * the design read's (B)). The places: mp62's region-bit-2 floors are one building, the drug lab (x 1595-1890,
 * z 1092-1587, floor y 174.9; the same read).
 */

const nightLens = [0.2, 1.4, 0.3, 1] as const;
const below = MP62_FOG_ZERO_BELOW - 1;   // 1534
const above = MP62_FOG_ZERO_BELOW + 1;   // 1536
/** In the lab at +0x24 `z` (its floor region carries bit 2), and outside it (a floor without bit 2). */
const lab = (z: number): [number, number, number] => [1700, 174.9, z];
const LAB = 4, OUTSIDE = 1;
const camera = { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: [40, 50, 60], fogAltitude: false, fogTop: 0, fogBottom: 0 };
const map = (archive: string): LoadedMap => ({ name: archive, archive, camera } as unknown as LoadedMap);
const fresh = (): FogSettings => ({ enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null });
/**
 * The clear colour `liftFog` puts behind the scene on the match page (the store's colour lifted; `followsFog` true, the
 * match page's opt-in since the merge with the clear colour, research 456 s6), the brighten's gain divided out.
 */
const shown = (fog: FogSettings): number[] => {
  const clears: number[][] = [];
  liftFog(new Scene(), fog, DEFAULT_LIGHTING, (rgb) => clears.push(rgb), true);
  const plain: number[][] = [];
  liftFog(new Scene(), { ...fog, color: [1, 1, 1] }, DEFAULT_LIGHTING, (rgb) => plain.push(rgb), true);
  const gain = plain[0]![0]!;
  return clears[0]!.map((c) => Math.round((c / gain) * 1000) / 1000);
};

describe('the lens site\'s gate (r0004 Apply_LensEffects 0x005c8660, D4:L518578-518585)', () => {
  it('the lens site: the kit body is the walk body (spectating unread)', () => {
    expect(MP62_LENS_BODY_READING).toBe('the walk body');
  });

  it('on mp62 at +0x24 1534 (below; region mask 4 set) the lens does not write: no write at all', () => {
    expect(mp62LensFog(nightLens, 'mp62', lab(below), LAB, 1)).toBeNull();
    expect(mp62LensFog(nightLens, 'MP62', lab(below), LAB)).toBeNull();   // the stem lower-cased; the region test defaulting on
  });

  it('at 1536 (above) the lens writes its tint', () => {
    expect(mp62LensFog(nightLens, 'mp62', lab(above), LAB, 1)).toEqual({ lens: nightLens });
    expect(mp62LensFog(nightLens, 'mp62', lab(MP62_FOG_ZERO_BELOW), LAB, 1)).toEqual({ lens: nightLens });
  });

  it('the test is on +0x24, not the height (+0x20)', () => {
    expect(mp62LensFog(nightLens, 'mp62', [1700, 2000, below], LAB, 1)).toBeNull();
    expect(mp62LensFog(nightLens, 'mp62', [1700, 100, above], LAB, 1)).toEqual({ lens: nightLens });
  });

  it('another map is unchanged', () => {
    for (const m of ['mp64', 'mp5', 'mp6', 'mp1', 'm62', '']) expect(mp62LensFog(nightLens, m, lab(below), LAB, 0), m).toEqual({ lens: nightLens });
  });

  it('the region term off (the test on, mask 4 clear) -> written; the region test off -> skipped on any floor', () => {
    expect(mp62LensFog(nightLens, 'mp62', lab(below), OUTSIDE, 1)).toEqual({ lens: nightLens });
    expect(mp62LensFog(nightLens, 'mp62', lab(below), 0, 1)).toEqual({ lens: nightLens });
    expect(mp62LensFog(nightLens, 'mp62', lab(below), 0, 0)).toBeNull();
  });

  it('no local body: written', () => {
    expect(mp62LensFog(nightLens, 'mp62', null, LAB, 1)).toEqual({ lens: nightLens });
  });

  it('the goggles off: the base written (D4:L518593-518601), or under the test no write (a write of null is not "no write")', () => {
    expect(mp62LensFog(null, 'mp62', lab(above), LAB, 1)).toEqual({ lens: null });
    expect(mp62LensFog(null, 'mp62', lab(below), LAB, 1)).toBeNull();
  });
});

describe('what the page shows with the night vision on mp62 (the one store, `CameraFog`)', () => {
  it('below 1535.0 the lens write is skipped: the store stays as the last writer left it, not tint x colour', () => {
    const fog = fresh();
    const f = new CameraFog(fog.color);
    f.load(fog, map('MP62'));
    f.indoors({ zero: true });   // 66's write in the lab (D4:L146425-146430)
    expect(f.lens(mp62LensFog(nightLens, 'MP62', lab(below), LAB))).toBe(false);
    expect(shown(f.on(fog))).toEqual([0, 0, 0]);
    expect(f.lens(mp62LensFog(nightLens, 'MP62', lab(above), LAB))).toBe(true);
    expect(shown({ ...f.on(fog), enabled: true })).toEqual([8, 70, 18]);
  });

  it('the skipped write keeps the colour on, whatever it is: the lens does not tint it', () => {
    const fog: FogSettings = { ...fresh(), enabled: true };
    const f = new CameraFog(fog.color);
    f.load(fog, map('MP62'));
    f.lens(mp62LensFog(nightLens, 'mp62', lab(below), LAB, 1));
    expect(shown(f.on(fog))).toEqual([40, 50, 60]);
    const g = new CameraFog(fog.color);
    g.load(fog, map('MP5'));
    g.lens(mp62LensFog(nightLens, 'mp5', lab(below), LAB, 1));
    expect(shown({ ...g.on(fog), enabled: true })).toEqual([8, 70, 18]);
  });

  it('walking across +0x24 1535 is no writer: the store holds the last write (each write replaces the last)', () => {
    const fog = fresh();
    const f = new CameraFog(fog.color);
    f.load(fog, map('MP62'));
    f.lens(mp62LensFog(nightLens, 'MP62', lab(below), LAB));   // goggles on below: skipped
    expect([...f.colour()]).toEqual([40, 50, 60]);
    f.lens(mp62LensFog(nightLens, 'MP62', lab(above), LAB));   // the next lens write above: tint x base
    expect(f.colour().map((c) => Math.round(c * 1000) / 1000)).toEqual([8, 70, 18]);
    f.lens(mp62LensFog(nightLens, 'MP62', lab(below), LAB));   // and below again: skipped, the tint kept
    expect(f.colour().map((c) => Math.round(c * 1000) / 1000)).toEqual([8, 70, 18]);
  });
});

describe('a fog-disabled map clears to the store whatever the enable (fold 3b, X-D9)', () => {
  // RenderWorld (r4 FUN_00357370) sends the store's three words to FOGCOL (D4:L257936-257944) and to FUN_003d28b0
  // (D4:L257945), which packs them into the clear packet's RGBAQ word through zvid_clearColor 0x004a7c04 (D4:L330567-330572,
  // D4:L330883), with no fog-enable test; the load writes the store from the record whatever the enable (D4:L238271).
  const off = { ...camera, fogEnabled: false, fogColor: [12, 16, 21] };   // MP51's record (scene/test/cameraParamsDisc.test.ts)
  const offMap = (archive: string): LoadedMap => ({ name: archive, archive, camera: off } as unknown as LoadedMap);
  it('the goggles on a fog-disabled map: the clear is the store, tint x the record\'s colour, lifted', () => {
    const fog = fresh();
    const f = new CameraFog(fog.color);
    expect(f.load(fog, offMap('MP51'))).toBe(true);
    expect(fog.enabled).toBe(false);
    expect(shown(f.on(fog))).toEqual([12, 16, 21]);             // the base: the record's colour, not ELF_DEFAULT_FOGCOL
    f.lens(mp62LensFog(nightLens, 'mp51', lab(below), LAB, 1));
    expect(shown(f.on(fog))).toEqual([2.4, 22.4, 6.3]);         // T x B
  });
});
