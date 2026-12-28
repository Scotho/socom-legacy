// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { soundFromDisc } from '../src/soundData';
import { soundLendRequest } from '../src/snowFootsteps';

/**
 * SNOW-STEPS-LEND on the disc: Frostroads (MP72 'xmas') asks its sound with the snow step cues lent from MP82 (OT.R251)
 * and the fire's `~FIRE_SM` lent from M53 (XMAS-FIRE-AUDIO). `lendBankSounds` runs after `borrowMissing` chose the normal
 * banks (`soundFromDisc`), so adding the fire's lend beside the snow's must not move that choice: the banks equal the
 * snow-only request's but for what lends the fire. MP72, MP82 and M53 are no fixture: this file reads `SOCOM_DISC` (or
 * `SOCOM_PC_ROOT`'s `game/disc`) and SKIPS without it -- a skip is said, never a pass.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP72.ZDB')));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP72.ZDB absent -- skipped (MP72 is no fixture)';

const SNOW = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1]);
const FIRE = { lend: [{ from: 'M53', names: ['~FIRE_SM'] }], emitters: [] };
const STEPS = ['.STEP_SNOW', '.STEALTH_SNOW', '.CRAWL_SNOW', '.SNOW_JUMP'];

describe(`SNOW-STEPS-LEND: Frostroads' banks with the snow and the fire lent${SKIP}`, () => {
  it.skipIf(!DISC)('the fire beside the snow adds only the fire; the normal banks and the MP82 step cues stay', async () => {
    const ask = async (borrowed?: typeof FIRE) => {
      const lend = soundLendRequest(SNOW, borrowed).lend ?? [];
      const d = await soundFromDisc(new FsAssetSource(DISC!), 'RUN/MP72.ZDB', 'MP72', undefined, lend);
      return d.banks.map((b) => ({ file: b.file, only: b.only ? [...b.only] : null }));
    };
    const snow = await ask(), both = await ask(FIRE);
    console.log('snow only:', JSON.stringify(snow));
    console.log('snow + fire:', JSON.stringify(both));
    // The snow-only banks, in order, unchanged (a bank's `only` may widen by the fire's name, nothing else).
    expect(both.slice(0, snow.length).map((b) => b.file)).toEqual(snow.map((b) => b.file));
    for (let i = 0; i < snow.length; i++) {
      const extra = (both[i]!.only ?? []).filter((n) => !(snow[i]!.only ?? []).includes(n));
      expect(extra.every((n) => n.trim() === '~FIRE_SM')).toBe(true);
    }
    // What is added lends the fire alone, out of M53's banks.
    for (const b of both.slice(snow.length)) {
      expect(b.file.startsWith('M53')).toBe(true);
      expect(b.only?.map((n) => n.trim())).toEqual(['~FIRE_SM']);
    }
    expect(both.some((b) => b.only?.some((n) => n.trim() === '~FIRE_SM') || (b.file.startsWith('M53') && !b.only))).toBe(true);
    // The MP82 step cues, lent in both.
    for (const banks of [snow, both]) {
      const lent = banks.filter((b) => b.file.startsWith('MP82')).flatMap((b) => b.only ?? []).map((n) => n.trim());
      expect(lent).toEqual(expect.arrayContaining(STEPS));
    }
  }, 120_000);
});
