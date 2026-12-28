import { describe, expect, it } from 'vitest';
import { LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, Vector2, type DataTexture, type MeshBasicMaterial, type Scene } from 'three';
import type { Rgba } from '@s2u/gs';
import { crosshairTint } from '../src/crosshairColour';
import { HdPackRuntime, hdTextures, reverseRows, type HdEntry, type HdManifest } from '../src/hdTexturePack';
import { defaultHudPreferences, writeHudPreferences } from '../src/hudPreferences';
import { Reticle, reticleTint } from '../src/reticle';
import { nameGlyphs } from '../src/hudTextNode';
import { sha256 } from '../src/texturePack';

/**
 * CROSSHAIR-COLOUR beside the HD texture pack (OT.R92; both browser adaptations, product track): a pack stands in for the
 * reticle's bitmaps through the page's registry (`../src/hdTexturePack` `hdTextures`, HD-3: `Reticle`'s `texture()`
 * registers each one), swapping the texture's IMAGE; the player's resting colour is the arms' MATERIAL colour
 * (`Reticle.setRestTint`), multiplied over whichever image the texture holds. So the two do not meet: a pack's arm takes
 * the chosen colour as the disc's arm does, the pack is neither refused nor undone by a colour, and the arms keep their
 * size on the frame (laid from the decode's size, not the replacement's). The pack here is the runtime's own with one
 * entry, as `hdCreationSites.test.ts` builds one; no real pack is read.
 *
 * What no test here can show: what a pack's arm looks like. The disc's is white, so the tint alone colours it; an arm
 * with a colour of its own painted in would be multiplied by the tint, not replaced by it.
 */
const six = (c: readonly number[]): number[] => c.map((v) => Math.round(v * 1e6) / 1e6);
const keyOf = (r: Rgba): Promise<string> => sha256(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
/** A white bitmap whose first texel is its own, so its key is no other file's. */
const decode = (w: number, h: number, mark: number): Rgba => { const data = new Uint8ClampedArray(w * h * 4).fill(255); data[0] = mark; data[1] = 255 - mark; return { width: w, height: h, data }; };
async function packOf(src: Rgba, hd: Rgba): Promise<HdManifest> {
  const entry: HdEntry = { key: await keyOf(src), width: src.width, height: src.height, file: '0.png', format: 'png', outWidth: hd.width,
    outHeight: hd.height, bytes: hd.data.length, sha256: await keyOf(hd), tier: 'A', source: 'deadbeef-0000abcd' };
  return { format: 's2u-hd-texture-pack', version: 1, localOnly: true, game: 'SCUS-97275', name: 'crosshair colour', method: 'pcsx2 replacements',
    entries: [entry], totalBytes: hd.data.length };
}

describe('HUD font smoothing beside the HD texture pack', () => {
  it.each([false, true])('keeps smoothing %s when the original name atlas returns', async smoothing => {
    hdTextures.collect();
    const font = decode(512, 128, 101), hd = decode(1024, 256, 102);
    const r = new Reticle({ nameGlyphs });
    const runtime = new HdPackRuntime(hdTextures, async () => hd);
    const drawName = () => {
      let map: DataTexture | undefined;
      r.render({ autoClear: true, getDrawingBufferSize: v => v.set(960, 540), render: scene => {
        scene.traverse(o => {
          if (o instanceof Mesh && o.visible && o.userData.glyph === 'text') map = o.material.map;
        });
      } });
      return map!;
    };
    try {
      writeHudPreferences({ ...defaultHudPreferences(), smoothing: !smoothing });
      r.setBitmaps({ fixed: decode(64, 64, 103), floating: decode(32, 32, 104), accuracy: null }, font);
      r.setVisible(true);
      r.setTarget('Marlin', 1);
      await runtime.setPack(await packOf(reverseRows(font), hd));
      expect(drawName().image.width).toBe(hd.width);
      if (!smoothing) {
        expect(drawName().minFilter).toBe(LinearMipmapLinearFilter);
        writeHudPreferences({ ...defaultHudPreferences(), smoothing: false });
        expect(drawName().minFilter).toBe(LinearMipmapLinearFilter);
        writeHudPreferences(defaultHudPreferences());
        expect(drawName().minFilter).toBe(LinearMipmapLinearFilter);
      }
      writeHudPreferences({ ...defaultHudPreferences(), smoothing });
      await runtime.setPack(null);
      const original = drawName(), expected = smoothing ? LinearFilter : NearestFilter;
      expect(original.image.width).toBe(font.width);
      expect([original.minFilter, original.magFilter]).toEqual([expected, expected]);
    } finally {
      await runtime.setPack(null);
      r.setBitmaps(null);
      writeHudPreferences(defaultHudPreferences());
    }
  });
});

describe('CROSSHAIR-COLOUR beside the HD texture pack: the pack swaps the image, the colour is the material\'s', () => {
  it("a pack's arm is drawn in the chosen colour, at the disc arm's size; the game's signals and the pack's removal change neither's part", async () => {
    const arm = decode(32, 32, 71), ring = decode(64, 64, 72), hd = decode(128, 128, 73);
    hdTextures.collect();
    const armTextures: DataTexture[] = [];
    const off = hdTextures.onRegister((t) => { if (hdTextures.source(t) === arm) armTextures.push(t); });
    const r = new Reticle();
    try { r.setBitmaps({ fixed: ring, floating: arm, accuracy: null }); } finally { off(); }
    r.setVisible(true);
    expect(armTextures).toHaveLength(1);                           // the arm's texture is one the pack can name
    const draw = () => {
      let scene: Scene | null = null;
      r.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: (s) => { scene = s; } });
      const meshes: Mesh[] = [];
      (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) meshes.push(o); });
      const material = meshes.find((m) => m.renderOrder === 1)!.material as MeshBasicMaterial;
      return { colour: six(material.color.toArray()), map: material.map as DataTexture, rect: r.state().rect };
    };
    const cyan = crosshairTint('cyan')!;
    r.setRestTint(cyan);
    const before = draw();
    expect(before.map).toBe(armTextures[0]);
    expect([before.map.image.width, before.map.image.height]).toEqual([32, 32]);
    expect(before.colour).toEqual(six(cyan));

    const runtime = new HdPackRuntime(hdTextures, async () => hd);
    try {
      await runtime.setPack(await packOf(arm, hd));
      const packed = draw();
      expect(packed.map).toBe(armTextures[0]);                     // the same texture, its image the pack's
      expect([packed.map.image.width, packed.map.image.height]).toEqual([128, 128]);
      expect(packed.colour).toEqual(six(cyan));                    // and still the chosen colour
      expect(packed.rect).toEqual(before.rect);                    // the arms the same size on the frame
      r.setColour('hostile');
      expect(draw().colour).toEqual(six(reticleTint('hostile')));  // the game's red over the pack's arm, as over the disc's
      r.setColour('rest');
      expect(draw().colour).toEqual(six(cyan));
      r.setRestTint(null);                                         // back to Original under the pack: the game's own colour
      expect(draw().colour).toEqual(six(reticleTint('rest')));
      expect(draw().map.image.width).toBe(128);                    // the pack is not undone by a colour change
      r.setRestTint(cyan);

      await runtime.setPack(null);
      const after = draw();
      expect([after.map.image.width, after.map.image.height]).toEqual([32, 32]);
      expect(after.colour).toEqual(six(cyan));                     // the pack gone, the colour stays
      expect(after.rect).toEqual(before.rect);
    } finally { await runtime.setPack(null); }
  });

  it('a pack set before the colour is chosen, and a pack with no entry for the arm: the same', async () => {
    const arm = decode(32, 32, 81), ring = decode(64, 64, 82), other = decode(16, 16, 83), hd = decode(128, 128, 84);
    hdTextures.collect();
    const r = new Reticle();
    r.setBitmaps({ fixed: ring, floating: arm, accuracy: null });
    r.setVisible(true);
    const arms = () => {
      let scene: Scene | null = null;
      r.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: (s) => { scene = s; } });
      const meshes: Mesh[] = [];
      (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) meshes.push(o); });
      const material = meshes.find((m) => m.renderOrder === 1)!.material as MeshBasicMaterial;
      return { colour: six(material.color.toArray()), width: (material.map as DataTexture).image.width as number };
    };
    const runtime = new HdPackRuntime(hdTextures, async () => hd);
    try {
      await runtime.setPack(await packOf(other, hd));              // a pack that names another bitmap: the disc's arm stays
      r.setRestTint(crosshairTint('custom', '#ff00aa'));
      expect(arms()).toEqual({ colour: six([1, 0, 170 / 255]), width: 32 });
      await runtime.setPack(await packOf(arm, hd));                // the arm's pack, the colour already chosen
      expect(arms()).toEqual({ colour: six([1, 0, 170 / 255]), width: 128 });
    } finally { await runtime.setPack(null); }
  });
});
