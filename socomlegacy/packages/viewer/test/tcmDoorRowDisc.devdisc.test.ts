// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb } from '@s2u/archive';
import { ACTION_TYPE_CODES, readActionRecords } from '../src/mapActions';

/**
 * C114-1 (the third reader's finding on the ladder refusal; EVIDENCE, no source change): r0004's per-action test
 * `FUN_00599b40` refuses a type-0 action (a DOOR) while the body is on a ladder (D4:L493574-493576), and the command
 * menu's NODEACTION row asks it both when enabling the row (`FUN_0022ef10` D4:L87531) and when the row is picked
 * (`FUN_0022f000` D4:L87566). The room and `./mapActions` `tcmRows` apply the ladder refusal to a door only, so a tcm
 * (command-menu) row of type 0 would be offered and run on a ladder. Which disc maps supply such a row: every map file on
 * the dev disc (`RUN/*.ZDB`), its action records (`actions.rdr` in `READERM.ZAR`, `readActionRecords`), each tcm record
 * and its type, printed; asserted: every map's records decode, and the tcm records' types as found.
 *
 * Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so in the suite's title.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN')) && readdirSync(join(d, 'RUN')).some((f) => /\.ZDB$/i.test(f)));

describe.skipIf(!DISC)(`C114-1: the disc's command-menu (tcm) rows and their types${DISC ? '' : ' -- skipped: no dev disc'}`, () => {
  it('no map on the disc supplies a tcm row of type 0 (a DOOR): every tcm record is a SWITCH', () => {
    const stems = readdirSync(join(DISC!, 'RUN')).filter((f) => /\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    const lines: string[] = [], failed: string[] = [], types = new Set<string>(), doors: string[] = [];
    for (const stem of stems) {
      const bytes = new Uint8Array(readFileSync(join(DISC!, 'RUN', `${stem}.ZDB`)));
      const { records, error } = readActionRecords(bytes, parseZdb(bytes));
      if (error) { failed.push(`${stem}: ${error}`); continue; }
      const tcm = records.filter((r) => r.tcm);
      for (const r of tcm) {
        types.add(r.type);
        if (r.typeCode === ACTION_TYPE_CODES['DOOR']) doors.push(`${stem} ${r.node}`);
      }
      if (tcm.length) lines.push(`TCMROWS ${stem}: ${tcm.map((r) => `${r.node} ${r.type} '${r.descriptor ?? ''}'`).join('; ')}`);
    }
    lines.push(`TCMROWS ${stems.length} maps; maps with tcm rows ${lines.length}; types ${[...types].join(', ') || 'none'}; type-0 rows ${doors.length}`);
    console.log(lines.join('\n'));
    expect(failed, 'every map\'s action records decode').toEqual([]);
    expect(stems.length, 'maps read').toBeGreaterThan(0);
    expect(doors, 'tcm rows of type 0 (a DOOR)').toEqual([]);
    expect([...types], 'the tcm rows\' types').toEqual(['SWITCH']);
  });
});
