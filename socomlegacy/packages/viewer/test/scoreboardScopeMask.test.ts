import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mesh, Vector2, type MeshBasicMaterial, type Scene } from 'three';
import { Reticle, reticleShown, scopeMaskKept, SCOREBOARD_SCOPE_MASK_OWNER, PIP_RENDER_ORDER, type ReticleMode } from '../src/reticle';

/**
 * SCOREBOARD-SCOPE-MASK (`SCOREBOARD_SCOPE_MASK_OWNER`): a departure from the original, the owner's (OT.R225), on with no option.
 * With the scoreboard up, the original hides the whole reticle object -- the scope's tube and ring and the binoculars'
 * mask with it (research 87 section 12; the atlas's CHUD+0x11dfc, D:L56815) -- so the zoomed world shows bare under the
 * board. The divergence keeps the scope's and the binoculars' black drawn under the board; everything else the board
 * hides stays hidden. Generated bitmaps only.
 */
const rgba = (w: number, h: number, alpha = 255) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(alpha) });
const alive = { walking: true, spawned: true, dead: false, tacMap: false, scoreboard: false, screenUp: false };

/** The HUD pass on a `width` x `height` buffer with the reticle hidden and the mask kept or not: the meshes it draws. */
const drawn = (mode: ReticleMode, kept: boolean, width = 1920, height = 1080): Mesh[] => {
  const r = new Reticle();
  r.setBitmaps({
    fixed: rgba(64, 64), floating: rgba(32, 32), accuracy: null,
    sets: {
      'ret_rifle_01.tif': rgba(64, 64), 'ret_rifle_02.tif': rgba(32, 32),
      'ret_scope_01.tif': rgba(128, 128), 'ret_scope_02.tif': rgba(128, 128, 0), 'nvg_part.tif': rgba(256, 256),
      'ret_binocs.tif': rgba(128, 128), 'ret_binocs2.tif': rgba(128, 128, 40),
    },
  });
  r.setVisible(false);                     // the scoreboard is up: `reticleShown` is false
  r.setMaskKept(kept);
  r.setMode(mode);
  r.setPip([60, 0], false);                // a pip held: hidden with the reticle
  r.setTarget('ENEMY', 0.5);               // a target's name and bar: hidden with the reticle
  let scene: Scene | null = null;
  r.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(width, height), render: (s) => { scene = s; } });
  const out: Mesh[] = [];
  (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) out.push(o); });
  return out;
};
const bars = (meshes: Mesh[]): Mesh[] => meshes.filter((m) => (m.material as MeshBasicMaterial).map === null);
const ofBitmap = (meshes: Mesh[], name: string): Mesh[] => meshes.filter((m) => m.userData.bitmap === name);

describe('SCOREBOARD-SCOPE-MASK: the scope\'s and the binoculars\' black stay under the scoreboard (the owner\'s departure, OT.R225)', () => {
  it('is on by the owner\'s ruling, named as his', () => {
    expect(SCOREBOARD_SCOPE_MASK_OWNER).toBe(true);
  });

  it('scopeMaskKept: only with the scoreboard up and every other gate of the reticle open', () => {
    expect(scopeMaskKept({ ...alive, scoreboard: true })).toBe(true);
    expect(scopeMaskKept(alive), 'no scoreboard: the reticle itself is drawn').toBe(false);
    for (const gate of [{ walking: false }, { spawned: false }, { dead: true }, { tacMap: true }, { screenUp: true }]) {
      expect(scopeMaskKept({ ...alive, scoreboard: true, ...gate }), JSON.stringify(gate)).toBe(false);
    }
    // The reticle's own gate is unchanged: the scoreboard still hides it.
    expect(reticleShown({ ...alive, scoreboard: true })).toBe(false);
  });

  it('scoped: the tube, the ring and the black beside them drawn; nothing else (RED before: nothing drawn)', () => {
    const meshes = drawn('scope', true);
    expect(ofBitmap(meshes, 'ret_scope_01.tif')).toHaveLength(4);
    expect(ofBitmap(meshes, 'ret_scope_02.tif')).toHaveLength(4);
    expect(bars(meshes)).toHaveLength(2);
    expect(meshes).toHaveLength(10);         // no arms, no ring of the rifle, no pip, no name, no health bar
  });

  it('binoculars: the mask and the black beside it drawn; nothing else (RED before: nothing drawn)', () => {
    const meshes = drawn('binoculars', true);
    expect(ofBitmap(meshes, 'ret_binocs.tif').length + ofBitmap(meshes, 'ret_binocs2.tif').length).toBe(4);
    expect(bars(meshes)).toHaveLength(2);
    expect(meshes).toHaveLength(6);
  });

  // R1270 (2): a fixture that CAN draw the pip, the target's name and its bar (an accuracy bitmap, the font), so that
  // their absence over a kept mask means something: the control shows each drawn with the reticle shown.
  for (const mode of ['scope', 'binoculars'] as const) {
    it(`${mode}: the pip, the target\'s name and its bar drawn with the reticle shown, and none over a kept mask`, () => {
      const r = new Reticle();
      r.setBitmaps({
        fixed: rgba(64, 64), floating: rgba(32, 32), accuracy: rgba(16, 16),
        sets: {
          'ret_rifle_01.tif': rgba(64, 64), 'ret_rifle_02.tif': rgba(32, 32),
          'ret_scope_01.tif': rgba(128, 128), 'ret_scope_02.tif': rgba(128, 128, 0), 'nvg_part.tif': rgba(256, 256),
          'ret_binocs.tif': rgba(128, 128), 'ret_binocs2.tif': rgba(128, 128, 40),
        },
      }, rgba(512, 128));
      r.setMode(mode);
      r.setTarget('ENEMY', 0.5);
      const render = (): Mesh[] => {
        let scene: Scene | null = null;
        r.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(1920, 1080), render: (sc) => { scene = sc; } });
        const out: Mesh[] = [];
        (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) out.push(o); });
        return out;
      };
      const pip = (m: Mesh[]) => m.filter((x) => x.renderOrder === PIP_RENDER_ORDER);
      const name = (m: Mesh[]) => m.filter((x) => x.userData.glyph === 'text' || x.userData.glyph === 'shadow');
      const bar = (m: Mesh[]) => m.filter((x) => x.userData.bar !== undefined);
      // The control: the reticle shown. The pip is drawn in a scope (the binoculars fade it: `setPip`), so it is
      // asked for there only; the name and the bar are drawn in both.
      r.setVisible(true);
      r.setMaskKept(false);
      r.setPip([60, 0], mode === 'scope');
      const shown = render();
      if (mode === 'scope') expect(pip(shown).length, 'control: the pip drawn').toBeGreaterThan(0);
      expect(name(shown).length, 'control: the name drawn').toBeGreaterThan(0);
      expect(bar(shown).length, 'control: the bar drawn').toBeGreaterThan(0);
      // The scoreboard up: the reticle hidden, its mask kept.
      r.setVisible(false);
      r.setMaskKept(true);
      r.setPip([60, 0], mode === 'scope');
      const kept = render();
      expect(kept.length, 'the mask is drawn').toBeGreaterThan(0);
      expect(pip(kept), 'no pip over a kept mask').toEqual([]);
      expect(name(kept), 'no name over a kept mask').toEqual([]);
      expect(bar(kept), 'no bar over a kept mask').toEqual([]);
    });
  }

  it('the plain reticle: nothing drawn under the board, as the original', () => {
    expect(drawn('reticle', true)).toEqual([]);
  });

  it('the mask not kept (the tactical map, a round screen, dead): nothing drawn, as before', () => {
    expect(drawn('scope', false)).toEqual([]);
    expect(drawn('binoculars', false)).toEqual([]);
  });

  it('the match\'s firearm asks for the mask by scopeMaskKept with the reticle\'s own gates', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/matchFirearm.ts'), 'utf8');
    const calls = src.match(/reticle\.setMaskKept\([^;]*;/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^reticle\.setMaskKept\(scopeMaskKept\(\{ walking, spawned, dead: walk\.isDead\(\) && !viewing, tacMap, scoreboard, screenUp \}\)\);$/);
  });
});
