import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * LATER 1669, fable review N3 (source pins; PRODUCT-track test of the pages' wiring, no game value): the page call sites
 * of the one predicate `mp62FogZero` (`../src/matchCore`) -- the goggles' lens write and the camera's indoors setter, on
 * each of the two pages -- each present on its line and passing the map's camera presence (review N4). MP62-LENS-FOG
 * fold 3 (the design read's (B)): both pages route every writer the port has -- the load, the goggles step, command
 * 66, the round end -- to the ONE camera fog store (`CameraFog`), the fog is lifted from its colour with no lens, and no
 * per-frame RestoreParams, slot or composed lens is left.
 */
const src = (f: string): string[] => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').split(/\r?\n/);
const line = (f: string, re: RegExp): string => {
  const hits = src(f).filter((l) => re.test(l));
  expect(hits.length, `${f} ${re}`).toBe(1);
  return hits[0]!;
};
const none = (f: string, re: RegExp): void => { expect(src(f).filter((l) => re.test(l)), `${f} ${re}`).toEqual([]); };

describe('both pages route the goggles step and command 66 to the one store, through the shared mp62 predicate (LATER 1669)', () => {
  it('main.ts: the zoom tick\'s base write (refreshFog) goes to the store through mp62LensFog with the walk feet, the floor and the camera', () => {
    expect(line('main.ts', /refreshFog: \(lens\) => \{/)).toMatch(
      /refreshFog: \(lens\) => \{ if \(cameraFog\.lens\(mp62LensFog\(lens, loaded\?\.archive \?\? '', walk\.feet\(\), regionCull\.floor, undefined, !!loaded\?\.camera\)\)\) refreshFog\(\); \}/);
  });
  it('main.ts: the camera indoors setter calls mp62FogZero with the camera, and writes 66\'s colour to the store (mp62IndoorsFog)', () => {
    expect(line('main.ts', /effects\.setCameraIndoors\(/)).toMatch(
      /^effects\.setCameraIndoors\(\(\) => !!loaded && mp62FogZero\(loaded\.archive, walk\.feet\(\), regionCull\.floor, undefined, !!loaded\.camera\), \(indoors\) => \{ if \(cameraFog\.indoors\(mp62IndoorsFog\(loaded\?\.archive \?\? '', indoors, !!loaded\?\.camera\)\)\) refreshFog\(\); \}\);/);
  });
  it('matchMount.ts: the zoom tick\'s base write (refreshFog) goes to the store through mp62LensFog with the walk feet, the floor and the camera', () => {
    expect(line('matchMount.ts', /refreshFog: \(lens\) => \{/)).toMatch(
      /refreshFog: \(lens\) => \{ if \(cameraFog\.lens\(mp62LensFog\(lens, map\?\.archive \?\? '', walk\.feet\(\), regionCull\.floor, undefined, !!map\?\.camera\)\)\) refreshFog\(\); \}/);
  });
  it('matchMount.ts: the camera indoors setter calls mp62FogZero with the camera, and writes 66\'s colour to the store (mp62IndoorsFog)', () => {
    expect(line('matchMount.ts', /firearm\.effects\.setCameraIndoors\(/)).toMatch(
      /^\s*firearm\.effects\.setCameraIndoors\(\(\) => !!map && mp62FogZero\(map\.archive, walk\.feet\(\), regionCull\.floor, undefined, !!map\.camera\), \(indoors\) => \{ if \(cameraFog\.indoors\(mp62IndoorsFog\(map\?\.archive \?\? '', indoors, !!map\?\.camera\)\)\) refreshFog\(\); \}\);/);
  });
});

describe('both pages route a lens animation\'s fog commands to the one store (r0004 parity A11)', () => {
  it('a restore through the four terms with the camera, a colour ungated, and the rooms\' tint beside them', () => {
    expect(line('main.ts', /effects\.setCameraFog\(/)).toMatch(
      /^effects\.setCameraFog\(\(c\) => \{ if \('restore' in c \? cameraFog\.restoreParams\(!!loaded && mp62FogZero\(loaded\.archive, walk\.feet\(\), regionCull\.floor, undefined, !!loaded\.camera\)\) : cameraFog\.command\(c\.rgb\)\) refreshFog\(\); \}\);/);
    expect(line('matchMount.ts', /firearm\.effects\.setCameraFog\(/)).toMatch(
      /^\s*firearm\.effects\.setCameraFog\(\(c\) => \{ if \('restore' in c \? cameraFog\.restoreParams\(!!map && mp62FogZero\(map\.archive, walk\.feet\(\), regionCull\.floor, undefined, !!map\.camera\)\) : cameraFog\.command\(c\.rgb\)\) refreshFog\(\); \}\);/);
    for (const f of ['main.ts', 'matchMount.ts']) expect(line(f, /fogTint: \(lens\) =>/)).toMatch(/fogTint: \(lens\) => \{ if \(cameraFog\.setTint\(lens\)\) refreshFog\(\); \}/);
  });
});

describe('the round end writes the base, ungated (W9, FUN_002ac270 D4:L159790-159797)', () => {
  it('matchFirearm.ts: roundEndFog asks the page\'s round-end write with no goggles guard', () => {
    expect(line('matchFirearm.ts', /^\s*roundEndFog: \(\) =>/)).toMatch(/^\s*roundEndFog: \(\) => \{ d\.fogRoundEnd\?\.\(\); \},/);
    none('matchFirearm.ts', /lensOn === 'goggles'\) d\.refreshFog/);
  });
  it('main.ts and matchMount.ts: the round-end write is the store\'s, with no mp62 gate', () => {
    expect(line('main.ts', /fogRoundEnd: \(\) =>/)).toMatch(/fogRoundEnd: \(\) => \{ if \(cameraFog\.roundEnd\(\)\) refreshFog\(\); \}/);
    expect(line('matchMount.ts', /fogRoundEnd: \(\) =>/)).toMatch(/fogRoundEnd: \(\) => \{ if \(cameraFog\.roundEnd\(\)\) refreshFog\(\); \}/);
  });
  it('matchThrow.ts: roundEndEffects still calls the firearm\'s roundEndFog', () => {
    expect(line('matchThrow.ts', /roundEndEffects: \(\) =>/)).toMatch(/firearm\(\)\.roundEndFog\?\.\(\)/);
  });
});

describe('the load and the product writers go to the one store; the fog is lifted from it with no lens', () => {
  it('main.ts: one store, the load inside show (its mapFog), the slider through setBase, liftFog from the store', () => {
    expect(line('main.ts', /^const cameraFog = new CameraFog\(/)).toMatch(/^const cameraFog = new CameraFog\(fog\.color\);/);
    expect(line('main.ts', /liftFog\(scene, /)).toMatch(/liftFog\(scene, cameraFog\.on\(fog\), lighting, setClearColor\)/);
    expect(line('main.ts', /cameraFog\.load\(/)).toMatch(/^\s*if \(cameraFog\.load\(fog, map\)\) \{/);
    expect(line('main.ts', /ui\.onFogColour\(/)).toMatch(/ui\.onFogColour\(\(rgb\) => \{ cameraFog\.setBase\(fog, rgb\); refreshFog\(\); \}\);/);
    none('main.ts', /\bmapFog\(/);
    none('main.ts', /\bfog\.color = /);
  });
  it('matchMount.ts: one store, the load in place, the forge\'s time of day through setBase, both lifts from the store', () => {
    expect(line('matchMount.ts', /const cameraFog = new CameraFog\(/)).toMatch(/^\s*const cameraFog = new CameraFog\(fog\.color\);/);
    expect(line('matchMount.ts', /liftForgeFog\(scene, /)).toMatch(/liftForgeFog\(scene, cameraFog\.on\(fog\), lighting, \(rgb\) => renderer\?\.setClearColor\(rgb\), o\.forgeLighting\.timeOfDay, o\.forgeLighting\.keepFogColour === true, true\)/);
    expect(line('matchMount.ts', /else liftFog\(scene, /)).toMatch(/else liftFog\(scene, cameraFog\.on\(fog\), lighting, \(rgb\) => renderer\?\.setClearColor\(rgb\), o\.forgeMount !== true\)/);   // the merge with the clear colour (research 456 s6): the match page opts in, the Forge's mount keeps grey
    expect(line('matchMount.ts', /cameraFog\.load\(/)).toMatch(/^\s*cameraFog\.load\(fog, m\);/);
    expect(line('matchMount.ts', /cameraFog\.setBase\(/)).toMatch(/^\s*if \(o\.forgeLighting\) cameraFog\.setBase\(fog, lightingFog\(fog, o\.forgeLighting\.timeOfDay, o\.forgeLighting\.keepFogColour === true\)\.color\);/);
    none('matchMount.ts', /\bmapFog\(/);
    none('matchMount.ts', /\bfog\.color = /);
  });
  it('neither page keeps a slot, a composed lens or a per-frame RestoreParams', () => {
    for (const f of ['main.ts', 'matchMount.ts']) {
      none(f, /\b(fogSlot|fogLens|restoredFog|RestoredFog|CameraFogLens|MP62_INDOORS_BLACK)\b/);
    }
  });
});
