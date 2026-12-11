// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimMap } from '../src/simMap';
import { actionPoints } from '../src/net/objectiveScore';

/**
 * LATER 1038 (simulation track; reading, pending review): r0004 awards an action record's points of exactly 2 as 1, any
 * other value as is, at the host's two callers and the receive path (D4:L169343-169347, D4:L169427-169431,
 * D4:L169455-169459; atlas-parity's W14 batch 2 rank 45 / LEADS L88). This dev-disc test holds the clamp's reach: every
 * multiplayer action record that carries points carries exactly 2 (the access actions, MP62's light panel, MP72's two
 * call strikes, MP73's tower) and so scores 1 -- and no crane control carries points (its once-a-round award scores
 * nothing either way). Read off the disc through the repository's reader (`loadSimMap`, the record's `points`).
 */
const DISC = process.env.SOCOM_DISC;
const MAPS = ['MP1', 'MP2', 'MP5', 'MP6', 'MP7', 'MP8', 'MP9', 'MP10', 'MP11', 'MP12', 'MP51', 'MP52', 'MP53', 'MP61', 'MP62', 'MP64', 'MP71', 'MP72', 'MP73', 'MP81', 'MP82', 'MP83'];
const has = !!DISC && MAPS.every((m) => existsSync(resolve(DISC, `RUN/${m}.ZDB`)));

describe.skipIf(!has)(`LATER 1038: every multiplayer action record's points, and what r0004 awards for them${has ? '' : ' (SOCOM_DISC with the 22 MP maps absent)'}`, () => {
  it('every record with points carries exactly 2, scored 1; no crane control carries any', async () => {
    const scoring: string[] = [];
    for (const stem of MAPS) {
      const m = await loadSimMap(new FsAssetSource(DISC as string), `RUN/${stem}.ZDB`);
      const cranes = new Set((m.cranes ?? []).map((c) => c.control.valve.toLowerCase()));
      for (const a of m.meta?.actions ?? []) {
        if (cranes.has(a.valve.toLowerCase())) expect(a.points, `${stem} ${a.node}: a crane control scores nothing`).toBe(0);
        if (!a.points) continue;
        expect(a.points, `${stem} ${a.node}: its record's points`).toBe(2);
        expect(actionPoints(a), `${stem} ${a.node}: awarded`).toBe(1);
        scoring.push(`${stem} ${a.node}`);
      }
    }
    expect(scoring.length).toBe(26);
  }, 300000);
});
