// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackApplyOverlay, pagePlayLive } from '../src/packApplyOverlay';
import { PACK_APPLY_CHIP_TEXT } from '../src/packApplyChip';

/**
 * LATER 1082 (product track, a browser adaptation: `PACK_APPLY_OVERLAY_ADAPTATION`; WM-PACKS-CHIP, the owner's 8B): the
 * Forge page's HD pack chip says "LOADING HD TEXTURES", as the match's does (`../src/matchMount` passes 'hd' to its
 * overlay's `update` for the HD pack). The Forge's page is one closure too large to build here, so the seam is its two
 * `update` calls as written (the HD pack's with the kind, the GX pack's without, as the match's) and the overlay built
 * the Forge's way (no `hudDraws`) fed the HD pack's call: its chip reads the HD words.
 */
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const read = (p: string): string => readFileSync(resolve(src, p), 'utf8');
afterEach(() => { document.body.replaceChildren(); });

describe('LATER 1082: the Forge page\'s HD pack chip reads the HD words', () => {
  it('the Forge passes the HD pack\'s kind to its overlay\'s update, in the match\'s call shape; the GX pack\'s stays bare', () => {
    const forge = read('forge/page.ts'), match = read('matchMount.ts');
    expect(match).toMatch(/packOverlay\.update\(hdPack\?\.progress\(\) \?\? null, 'hd'\)/);
    expect(forge).toMatch(/packOverlay\.update\(forgeHd\?\.progress\(\) \?\? null, 'hd'\)/);
    expect(forge).not.toMatch(/packOverlay\.update\(forgeHd\?\.progress\(\) \?\? null\)/);
    expect(forge).toMatch(/pageGxPacks\(\(r\) => \{ packOverlay\.update\(gxApplyProgress\(r\)\); \}, packFrames\)/);
  });

  it('an overlay built as the Forge builds it, fed the HD pack\'s call, draws LOADING HD TEXTURES; a GX pack\'s, LOADING TEXTURES', () => {
    const staged = { name: 'SOCOM II HD', applied: 1326, total: 3900, done: false, refused: null };
    const words = (): string | null | undefined => document.querySelector('#s2u-pack-apply [data-part=words]')?.textContent;
    const hd = new PackApplyOverlay(document, () => pagePlayLive(false, true, false));
    hd.update(staged, 'hd');
    expect(words()).toBe(PACK_APPLY_CHIP_TEXT.hd);
    expect(words()).toBe('LOADING HD TEXTURES');
    hd.dispose();
    const gx = new PackApplyOverlay(document, () => pagePlayLive(false, true, false));
    gx.update(staged);
    expect(words()).toBe('LOADING TEXTURES');
    gx.dispose();
  });
});
