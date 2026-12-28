// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { effectProgramsFromDisc } from '../src/effectData';

/**
 * LENS-FOG-COMMANDS (r0004 parity A11; research 456 s5; dev-disc; reading, pending review): the fog commands of every
 * multiplayer map's lens animations, as `Effects.lensAnimation` walks them (activation 1, outside any IF, in the file's
 * order). Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const MAPS = RUN !== '' && existsSync(RUN) ? readdirSync(RUN).filter((f) => /^MP\d+\.ZDB$/i.test(f)).sort() : [];

const WANT: Record<string, string[]> = {
  to_third_person_lens_fx: ['restore'], to_first_person_lens_fx: ['restore'], to_no_lens_fx: ['restore'],
  to_nvg_lens_fx: ['restore', '0,0.02,0 in 0.001'], to_thermal_lens_fx: ['restore', '0,0,0.01 in 0.001'],
  to_binocs_lens_fx: [], to_scope_lens_fx: [], to_starlight_scope_lens_fx: [],
};
const n = (v: number): number => Math.round(v * 1e6) / 1e6;

describe.skipIf(MAPS.length === 0)(`the lens animations' fog commands on every multiplayer map${MAPS.length ? '' : ' (SOCOM_DISC with RUN/MP*.ZDB absent: skipped)'}`, () => {
  it('22 maps, the same commands on each', async () => {
    const source = new FsAssetSource(DISC);
    expect(MAPS).toHaveLength(22);
    for (const file of MAPS) {
      const { all } = await effectProgramsFromDisc(source, `RUN/${file}`);
      const found: Record<string, string[]> = {};
      for (const name of Object.keys(WANT)) {
        const p = all.find((q) => q.name === name);
        if (!p) continue;
        const out: string[] = found[name] = [];
        for (const s of p.sequences) {
          if (s.activation !== 1) continue;
          let depth = 0;
          for (const o of s.ops) {
            if (o.op === 'if' || o.op === 'while') depth++;
            else if (o.op === 'endif' || o.op === 'endWhile') depth--;
            else if (depth === 0 && o.op === 'other' && o.cameraFog) out.push('restore' in o.cameraFog ? 'restore' : `${o.cameraFog.rgb.map(n).join(',')} in ${n(o.cameraFog.seconds)}`);
          }
        }
      }
      expect(found, file).toEqual(WANT);
    }
  }, 240_000);
});
