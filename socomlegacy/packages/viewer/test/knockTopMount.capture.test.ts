import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { M67 } from '@s2u/scene';
import { blastKnock, fragmentDamage } from '../src/sim';
import { KNOCK_TOP_MOUNT_STATE, topMountKnock, type KnockMoves } from '../src/net/blast';

/**
 * LATER 1644 KNOCK-TOP-MOUNT-R4, layer (b) of the controller's capture-test rule: the port's knock scored against the
 * capture BLAST-LADDER-EXIT-r0004 (measured, one console, a PC run). The record is EXTERNAL, never in git or
 * test-fixtures: set S2U_BLAST_LADDER_EXIT_RECORD to the unzipped record's folder (the one holding RECORD.md; zip
 * sha256 0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2). Without it this file SKIPS, and a skip is
 * not a pass. Run against the record, it holds the replace branch's speed, level, fall and branch at "proven"; NOT its
 * direction (the yaw below is the record's own row 2, while the port uses the ladder lock and row 2 drifts about 1.2-3.4
 * deg), nor the 30 u/s boundary (every alive round pushed 36-37.5 u/s: the 900.0 literal stays a reading). The cap branch
 * is not in the record. The 11 valid rounds are 10 independent draws (TM-dev2 = TM-4 share one).
 *
 * What is read from RECORD.md: "THE PER-ROUND TABLE" (the grenade's rest point, the body on the snapshot row, alive
 * before / on the blast row / last) and "The knock vector against row 2 and against the blast line" (the status, the
 * knock_vec of the blast row, row 2 of the body's matrix on the blast row -- AT THE BREAKPOINT for a BP round --, and
 * fall_dir_raw, 1 = `Fall backwards`). The port's yaw is taken from row 2 (row 2 read opposite to the view yaw in every
 * standing probe; the port's back is (sin yaw, 0, cos yaw)); so what is scored is the speed, the level, the fall and
 * the branch, with the direction carried from the record's own matrix.
 */
const RECORD_DIR = process.env.S2U_BLAST_LADDER_EXIT_RECORD;
const RECORD = RECORD_DIR ? join(RECORD_DIR, 'RECORD.md') : null;
const present = RECORD !== null && existsSync(RECORD);
if (!present) console.warn('knockTopMount.capture: SKIPPED -- S2U_BLAST_LADDER_EXIT_RECORD is not set to the record (BLAST-LADDER-EXIT-r0004)');

/** The cells of a markdown table's rows under the heading that starts with `heading`, by the row's first cell. */
function table(md: string, heading: string): Map<string, string[]> {
  const lines = md.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`## ${heading}`));
  if (at < 0) throw new Error(`RECORD.md has no section "${heading}"`);
  const rows = new Map<string, string[]>();
  for (let i = at + 1; i < lines.length && !lines[i]!.startsWith('## '); i++) {
    const l = lines[i]!;
    if (!l.startsWith('| ') || l.startsWith('|---')) continue;
    const cells = l.split('|').slice(1, -1).map((c) => c.trim());
    if (!rows.has(cells[0]!)) rows.set(cells[0]!, cells);
  }
  return rows;
}

/** The last parenthesised triple in a cell. */
function lastTriple(cell: string): [number, number, number] {
  const all = [...cell.matchAll(/\(\s*([-+]?[\d.]+),\s*([-+]?[\d.]+),\s*([-+]?[\d.]+)\s*\)/g)];
  if (all.length === 0) throw new Error(`no triple in "${cell}"`);
  const m = all[all.length - 1]!;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const topMount: KnockMoves = { busy: () => true, reset: () => {}, state: () => ({ kind: KNOCK_TOP_MOUNT_STATE }) };

describe.skipIf(!present)('LATER 1644 against BLAST-LADDER-EXIT-r0004 (capture-scored; external record)', () => {
  it('every VALID top-mount round: the port gives the measured knock (10 level along row 2, Fall backwards), within 2e-3 u/s', () => {
    const md = readFileSync(RECORD!, 'utf8');
    const rounds = table(md, 'THE PER-ROUND TABLE');
    const knocks = table(md, 'The knock vector against row 2');
    const valid = [...knocks.values()].filter((c) => c[1] === 'VALID');
    expect(valid.length).toBe(11);                                  // the record's own count of valid rounds
    let dead = 0, alive = 0;
    for (const k of valid) {
      const name = k[0]!;
      const r = rounds.get(name);
      expect(r, name).toBeDefined();
      const rest = lastTriple(r![7]!), body = lastTriple(r![8]!);
      // The stack words hold '|' (e.g. 1:0041:0|46:0020:5), so the later cells are found by their own shape: the alive
      // cell is "snapshot / blast row / last; health; parts".
      const aliveCell = r!.find((c) => /^[01] \/ [01] \/ [01];/.test(c));
      expect(aliveCell, `${name}: the alive cell`).toBeDefined();
      const aliveAtBlast = Number(aliveCell!.split(';')[0]!.split('/')[1]!.trim());
      const measured = lastTriple(k[2]!);
      const row2 = lastTriple(k[5]!);
      const fallRaw = k[k.length - 1]!;
      const yaw = (Math.atan2(row2[0], row2[2]) * 180) / Math.PI;
      const d = Math.hypot(body[0] - rest[0], body[1] - rest[1], body[2] - rest[2]);
      const raw = blastKnock({ feet: body, posture: 'stand', yaw }, rest, M67, fragmentDamage(M67.explosionDamage, M67.explosionRadius, d), aliveAtBlast === 0);
      expect(raw, `${name}: the port's blast reaches the body`).not.toBeNull();
      const got = topMountKnock(raw!, topMount, yaw, aliveAtBlast === 0);
      expect(fallRaw, name).toBe('1');
      expect(got.fall, name).toBe('fallBackwards');
      for (let i = 0; i < 3; i++) expect(Math.abs(got.velocity[i]! - measured[i]!), `${name} axis ${i}`).toBeLessThan(2e-3);
      if (aliveAtBlast === 0) dead++; else alive++;
    }
    // Both ways into the replace branch are in the record: dead on the blast row, and alive with a push over 30 u/s.
    expect(dead).toBeGreaterThan(0);
    expect(alive).toBeGreaterThan(0);
  });
});
