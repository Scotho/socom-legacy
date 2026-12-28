import { afterEach, describe, expect, it } from 'vitest';
import { LinearFilter, NearestFilter, type Mesh } from 'three';
import type { MeshBasicNodeMaterial } from 'three/webgpu';
import { defaultHudPreferences, writeHudPreferences } from '../src/hudPreferences';
import { crispAtlas } from '../src/hudText';
import { FONT_SPECIAL_01, FONT_TEXT_01 } from '../src/hudFont';
import { draw, layers, rgba } from './experimentalUiFixture';
import { UI_SAMPLING_DEFAULTS } from '../src/experimentalUiSampling';

describe('HUD font smoothing and upscaling (browser adaptation)', () => {
  const smooth = (smoothing: boolean) => writeHudPreferences({ ...defaultHudPreferences(), smoothing });
  afterEach(() => { writeHudPreferences(defaultHudPreferences()); });

  it('distinguishes glyph coverage from opaque controller markings and other artwork', () => {
    expect(crispAtlas(FONT_TEXT_01.texture)).toBe(1);
    expect(crispAtlas(FONT_SPECIAL_01.texture)).toBe(2);
    for (const name of ['action_button.tif', 'compass_lo.tif', 'font_other.tif', '']) expect(crispAtlas(name)).toBe(0);
  });

  it('switches both HUD layers without recreating geometry or touching other materials', () => {
    const l = layers();
    try {
      const batches = l.hud.warmTarget().scene.children as Mesh[];
      const materials = batches.map(m => m.material as MeshBasicNodeMaterial);
      const geometries = batches.map(m => m.geometry);
      const glyphs = materials.filter(m => crispAtlas(m.name.split(' ').at(-1)!));
      expect(glyphs).toHaveLength(4);
      const versions = materials.map(m => m.version);
      smooth(false);
      writeHudPreferences({ ...defaultHudPreferences(), percent: 115, smoothing: false });
      smooth(true);
      materials.forEach((m, i) => {
        expect(m.version - versions[i]!).toBe(glyphs.includes(m) ? 2 : 0);
        expect(batches[i]!.geometry).toBe(geometries[i]);
      });
      l.hud.dispose();
      const version = glyphs[0]!.version;
      smooth(false);
      expect(glyphs[0]!.version).toBe(version);
    } finally { l.dispose(); }
  });

  it('updates the name and shadow with bilinear taps, restoring nearest on Off and across remounts', () => {
    const l = layers();
    const mount = () => {
      l.reticle.setBitmaps({ fixed: rgba(64), floating: rgba(32), accuracy: null }, rgba(512, 128));
      l.reticle.setTarget('Marlin', 0.5);
    };
    const check = (enabled: boolean) => {
      const names = draw(l.reticle).meshes.filter(m => m.userData.glyph);
      expect(new Set(names.map(m => m.userData.glyph))).toEqual(new Set(['text', 'shadow']));
      for (const m of names) {
        const material = m.material as MeshBasicNodeMaterial;
        const filter = enabled ? LinearFilter : NearestFilter;
        expect([material.map?.minFilter, material.map?.magFilter]).toEqual([filter, filter]);
        expect(!!material.colorNode).toBe(enabled);
      }
    };
    try {
      mount();
      check(true);
      smooth(false);
      check(false);
      mount();
      check(false);
      smooth(true);
      check(true);
      l.reticle.setExperimentalSampling({ ...UI_SAMPLING_DEFAULTS, enabled: true, mode: 'nearest' });
      check(false);
      l.reticle.setExperimentalSampling({ ...UI_SAMPLING_DEFAULTS });
      check(true);
    } finally { l.dispose(); }
  });
});
