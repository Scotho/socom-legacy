import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Scene } from 'three';
import { ELF_DEFAULT_FOGCOL, fogForExtent, type FogSettings } from '../src/fog';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { CameraFog, liftFog } from '../src/matchCore';
import { liftForgeFog } from '../src/forge/lighting';

/**
 * LENS FOG SPLIT, THE CLEAR COLOUR ALONE (the main controller's R542 (1); research 456 s6; reading, pending review): the
 * original's clear colour is the camera's fog colour whatever the fog enable. `CPipe::RenderWorld` (r4 `FUN_00357370`)
 * sends the camera's +0xd0..+0xd8 x 255 to FOGCOL and to `FUN_003d28b0` (D4:L257936-257945), which packs them into the
 * clear packet's RGBAQ word through `zvid_clearColor` (D4:L330567-330572; the packet D4:L330883, kicked each tick by
 * `FUN_003d32b0`, D4:L330866-330873, from D4:L55625, RenderWorld at D4:L55643; r0001's twin kick `FUN_003b1160`
 * D:L305234-305241 from D:L50822), with no fog-enable test; the load copies the record's block and the base colour with
 * none either (D4:L238264-238278). So a fog-disabled record (MP51, MP81: `clearColourDisc.devdisc.test.ts`) clears to its
 * own colour, not to grey 100. `liftFog`'s `followsFog` opts a page into that rule; the match page passes it.
 *
 * Since the merge with MP62-LENS-FOG's carry (2026-12-04): `liftFog` takes no lens -- the goggles' tint is in the camera
 * store's colour (`CameraFog.lens`, read through `CameraFog.on`) -- so `followsFog` is its fifth argument, and "goggles
 * on" below is the store's lens write over the record colour (`fogVia`), the same arithmetic as the lens argument gave. A
 * page not opted in keeps its fog-off grey tinted by the store's current lens tint (`CameraFog.on`'s `tint`), as landed
 * at 6c830ba6b0 (the controller's ruling on the MP62 merge, 2026-12-04).
 */

const lifted = (c: readonly number[], lens: readonly number[] | null, gain: number): number[] =>
  [0, 1, 2].map((i) => Math.min(255, c[i]! * (lens?.[i] ?? 1) * gain));

/** The brighten gain `liftFog` applies (the colour 1,1,1 lifted). */
function gainOf(): number {
  const clears: number[][] = [];
  liftFog(new Scene(), { enabled: true, ...fogForExtent(1200), color: [1, 1, 1], altitude: null }, DEFAULT_LIGHTING, (rgb) => clears.push(rgb));
  return clears[0]![0]!;
}

const fogOf = (enabled: boolean, color: [number, number, number]): FogSettings => ({ enabled, ...fogForExtent(1200), color, altitude: null });

/** `fog` as the page hands it to `liftFog`: through the camera store, its base the fog's colour, the goggles' lens written over it when on. */
function fogVia(fog: FogSettings, lens: readonly number[] | null): FogSettings {
  const store = new CameraFog(fog.color);
  if (lens) store.lens({ lens });
  return store.on(fog);
}

describe('the clear colour follows the fog colour whatever the enable (the match page, D4:L257936-257945)', () => {
  const gain = gainOf();

  it('a fog-disabled record clears to its own colour (MP51 12,16,21; MP81 121,123,138), not grey 100', () => {
    for (const c of [[12, 16, 21], [121, 123, 138]] as [number, number, number][]) {
      const clears: number[][] = [];
      liftFog(new Scene(), fogOf(false, c), DEFAULT_LIGHTING, (rgb) => clears.push(rgb), true);
      expect(clears).toEqual([lifted(c, null, gain)]);
      expect(clears[0]).not.toEqual(lifted(ELF_DEFAULT_FOGCOL, null, gain));
    }
  });

  it('with the goggles on, the same lens arithmetic as today, over the record colour', () => {
    const lens = [0.4, 1.6, 0.5, 1];
    for (const c of [[12, 16, 21], [121, 123, 138]] as [number, number, number][]) {
      const clears: number[][] = [];
      liftFog(new Scene(), fogVia(fogOf(false, c), lens), DEFAULT_LIGHTING, (rgb) => clears.push(rgb), true);
      expect(clears).toEqual([lifted(c, lens, gain)]);
    }
  });
});

describe('unchanged pins (pass before and after): fog-on maps, the test room, the Forge', () => {
  const gain = gainOf();

  it('a fog-on record (MP62 100,97,98, any fog-on map): the clear is the fog colour, goggles off and on, opted in or not', () => {
    const c: [number, number, number] = [100, 97, 98];
    for (const lens of [null, [0.4, 1.6, 0.5, 1]]) {
      const a: number[][] = [], b: number[][] = [];
      liftFog(new Scene(), fogVia(fogOf(true, c), lens), DEFAULT_LIGHTING, (rgb) => a.push(rgb));
      liftFog(new Scene(), fogVia(fogOf(true, c), lens), DEFAULT_LIGHTING, (rgb) => b.push(rgb), true);
      expect(a).toEqual([lifted(c, lens, gain)]);
      expect(b).toEqual(a);
    }
    const zeroed: number[][] = [];   // LATER 1669's RestoredFog 0,0,0 on mp62: black either way
    liftFog(new Scene(), fogOf(true, [0, 0, 0]), DEFAULT_LIGHTING, (rgb) => zeroed.push(rgb), true);
    expect(zeroed).toEqual([[0, 0, 0]]);
  });

  it('not opted in (the test room\'s fog toggle, the Forge): fog off clears to the ELF default grey, goggles off and on', () => {
    // The grey keeps the goggles' tint, as landed at 6c830ba6b0 (the controller's ruling on the MP62 merge, 2026-12-04):
    // the store's current lens tint (`CameraFog.on`'s `tint`) times `ELF_DEFAULT_FOGCOL`, in this branch only.
    for (const lens of [null, [0.4, 1.6, 0.5, 1]]) {
      const clears: number[][] = [];
      liftFog(new Scene(), fogVia(fogOf(false, [12, 16, 21]), lens), DEFAULT_LIGHTING, (rgb) => clears.push(rgb));
      expect(clears).toEqual([lifted(ELF_DEFAULT_FOGCOL, lens, gain)]);
    }
  });

  it('the Forge\'s own path (`liftForgeFog`, its editor and its Play with a time of day): fog off with no time clears to grey, goggles off and on, keepColour or not', () => {
    // A behaviour pin, not a text one (the fresh review of f7cad8ec57, SHOULD-FIX 2): opting `liftForgeFog`'s `liftFog`
    // call into the rule whatever its time (`followsFog` always true) turns this red. Since the merge with MP62-LENS-FOG's
    // carry `liftForgeFog` takes no lens (the store holds the tint; `based` the match page's store colour): goggles on is
    // the store's lens write, and the grey carries the store's tint, as the test above.
    for (const lens of [null, [0.4, 1.6, 0.5, 1]]) for (const keep of [false, true]) for (const based of [false, true]) {
      const clears: number[][] = [];
      liftForgeFog(new Scene(), fogVia(fogOf(false, [12, 16, 21]), lens), DEFAULT_LIGHTING, (rgb) => clears.push(rgb), null, keep, based);
      expect(clears).toEqual([lifted(ELF_DEFAULT_FOGCOL, lens, gain)]);
    }
  });

  it('the tint is the store\'s current one, tinted once, and a tint change alone owes a refresh (the goggles live, as next re-ran the clear at each step)', () => {
    const lens = [0.4, 1.6, 0.5, 1];
    const store = new CameraFog([0, 0, 0]);   // a black base: the lens write leaves the colour black, the tint still moves
    expect(store.lens({ lens })).toBe(true);
    const on: number[][] = [];
    liftFog(new Scene(), store.on(fogOf(false, [0, 0, 0])), DEFAULT_LIGHTING, (rgb) => on.push(rgb));
    expect(on).toEqual([lifted(ELF_DEFAULT_FOGCOL, lens, gain)]);
    expect(store.lens({ lens: null })).toBe(true);
    const off: number[][] = [];
    liftFog(new Scene(), store.on(fogOf(false, [0, 0, 0])), DEFAULT_LIGHTING, (rgb) => off.push(rgb));
    expect(off).toEqual([lifted(ELF_DEFAULT_FOGCOL, null, gain)]);
    const once: number[][] = [];   // opted in, goggles on: the store's colour (lens x base) once, never the tint again
    const tinted = new CameraFog([12, 16, 21]); tinted.lens({ lens });
    liftFog(new Scene(), tinted.on(fogOf(false, [12, 16, 21])), DEFAULT_LIGHTING, (rgb) => once.push(rgb), true);
    expect(once).toEqual([lifted([12, 16, 21], lens, gain)]);
  });

  it('the call sites: the test room calls liftFog with four arguments (not opted in); the mount opts in only when it is not the Forge\'s', () => {
    const src = (f: string): string => readFileSync(resolve(__dirname, '../src', f), 'utf8');
    expect(src('main.ts')).toContain('liftFog(scene, cameraFog.on(fog), lighting, setClearColor);');
    const mount = src('matchMount.ts');
    expect(mount).toContain('if (o.forgeLighting) liftForgeFog(scene, cameraFog.on(fog), lighting, (rgb) => renderer?.setClearColor(rgb), o.forgeLighting.timeOfDay, o.forgeLighting.keepFogColour === true, true);');
    expect(mount.match(/\bliftFog\(/g)?.length).toBe(1);
    // The mount's behaviour under the flag, and the Forge's starts passing it: clearColourForgeMount, forge/matchForgeMount.
    expect(mount).toContain('else liftFog(scene, cameraFog.on(fog), lighting, (rgb) => renderer?.setClearColor(rgb), o.forgeMount !== true);');
  });
});
