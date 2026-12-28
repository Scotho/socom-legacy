// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb } from '@s2u/archive';
import { actionTeamMask, readActionRecords, tcmRows, type MapAction } from '../src/mapActions';
import { tcmNameOf } from '../src/mapMeta';

/**
 * Lane SJ cards R3 and R9 (research 174 section 10; reading, pending review): MP61 Sujo as the disc gives it, through the
 * repository readers -- the tcm action records (`actions.rdr`, the `tcm` key: `FUN_002b4f40` D:L157420-157422) in load
 * order, their descriptors (the rows labels, `FUN_00236260` D:L84501-84504), their `team` entries as written and the
 * mask the loader folds from them (`FUN_00533c10` D:L400723-400762, stored at D:L157418), and the map root name
 * (`mission.rdr` `Tcm` `NODEACTION_ROOTNAME`, the text the root takes, D:L83648-83663). The values below are the disc
 * census of research 174 section 4 (and of the closed #848 run); this test pins them and a different disc value
 * corrects the pin, not the reader. What the mask means for a Terrorist (refused when the mask shares no bit with
 * 0x80000100) follows from the value; it is not pinned as an expectation here (the capture SUJO-RADIO-r0004 did not reach
 * a Terrorist at the radio). Dev-disc test.
 */
const DISC = process.env.SOCOM_DISC;
const MP61 = DISC ? resolve(DISC, 'RUN/MP61.ZDB') : '';
const has = !!DISC && existsSync(MP61);

describe.skipIf(!has)(`MP61 Sujo radio menu records off the disc${has ? '' : ' (SOCOM_DISC with RUN/MP61.ZDB absent)'}`, () => {
  it('two tcm records, radio_call_1 then radio_call_2, AIRSTRIKE ON WHISKEY and AIRSTRIKE ON FOXTROT, team entries [0], mask 1; the root name CALL AIRSTRIKE', () => {
    const bytes = new Uint8Array(readFileSync(MP61));
    const toc = parseZdb(bytes);
    const { records, error } = readActionRecords(bytes, toc);
    expect(error).toBeUndefined();
    const tcm = records.filter((r) => r.tcm);
    expect(tcm.map((r) => [r.node, r.type, r.descriptor, r.teams ?? null, actionTeamMask(r), r.range, r.bitmap, r.valve, r.oneShot ?? false])).toEqual([
      ['radio_call_1', 'SWITCH', 'AIRSTRIKE ON WHISKEY', [0], 1, 30, 'action_helo.tif', 'airstrike_v1', false],
      ['radio_call_2', 'SWITCH', 'AIRSTRIKE ON FOXTROT', [0], 1, 30, 'action_helo.tif', 'airstrike_v2', false],
    ]);
    expect(tcmNameOf(bytes, toc)).toBe('CALL AIRSTRIKE');
    // The menu the press opens, read off these records: two rows in that order, labelled by the descriptors.
    const placed = records.map((r) => ({ ...r, path: `worldmodel/${r.node}`, at: [0, 0, 0] }) as MapAction);
    const rows = tcmRows(placed, { current: placed.find((r) => r.tcm)!, team: 'seal', refusal: () => null, valve: () => 0 });
    expect(rows.map((r) => r.label)).toEqual(['AIRSTRIKE ON WHISKEY', 'AIRSTRIKE ON FOXTROT']);
    console.log(`MP61 tcm records: ${tcm.map((r) => `${r.node} teams=${JSON.stringify(r.teams ?? null)} mask=0x${actionTeamMask(r).toString(16)}`).join('; ')}`);
  });
});
