import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { M67 } from '@s2u/scene';
import { blastKnock, fragmentDamage } from '../src/sim';
import { blastPoint } from '../src/net/blast';

/**
 * LATER 1690 BLAST-KNOCK-HORIZONTAL, layer (b) of the capture-test rule: the port's knock scored against the
 * bottom-exit rounds of BLAST-LADDER-EXIT-r0004 (measured, one console, a PC run). The record is EXTERNAL, never in
 * git: set S2U_BLAST_LADDER_EXIT_RECORD to the unzipped record's folder (the one holding RECORD.md; zip sha256
 * 0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2). Without it this file SKIPS, and a skip is not a
 * pass. Every set-aside round (blend 44 / 45: no top-mount clause, the r0001 law) that wrote a knock is scored: its rest
 * point, the body on the snapshot row, row 2 of the matrix (the port's yaw), dead on the blast row, the measured
 * knock_vec and fall_dir_raw 0 (`Fall forward`). The tolerance is 0.25 u/s an axis on the room's own geometry: the
 * residual is the root height in that pose and GetDamage's distance node, not the scale (`knockSpeed.test.ts`).
 */
const RECORD_DIR = process.env.S2U_BLAST_LADDER_EXIT_RECORD;
const RECORD = RECORD_DIR ? join(RECORD_DIR, 'RECORD.md') : null;
const present = RECORD !== null && existsSync(RECORD);
if (!present) console.warn('knockSpeed.capture: SKIPPED -- S2U_BLAST_LADDER_EXIT_RECORD is not set to the record (BLAST-LADDER-EXIT-r0004)');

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
function lastTriple(cell: string): [number, number, number] {
  const all = [...cell.matchAll(/\(\s*([-+]?[\d.]+),\s*([-+]?[\d.]+),\s*([-+]?[\d.]+)\s*\)/g)];
  if (all.length === 0) throw new Error(`no triple in "${cell}"`);
  const m = all[all.length - 1]!;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

describe.skipIf(!present)('LATER 1690 against BLAST-LADDER-EXIT-r0004 (capture-scored; external record)', () => {
  it('every set-aside round that wrote a knock: the port gives the measured knock within 0.25 u/s an axis, and Fall forward', () => {
    const md = readFileSync(RECORD!, 'utf8');
    const rounds = table(md, 'THE PER-ROUND TABLE');
    const knocks = table(md, 'The knock vector against row 2');
    const scored: string[] = [];
    for (const k of knocks.values()) {
      const name = k[0]!;
      if (!k[1]!.startsWith('set aside') || name.startsWith('BP-')) continue;     // the BP rounds' blast row was not read
      const measured = lastTriple(k[2]!);
      if (measured.every((v) => v === 0)) continue;                                  // no knock written
      const r = rounds.get(name)!;
      const rest = lastTriple(r[7]!), body = lastTriple(r[8]!), row2 = lastTriple(k[5]!);
      const aliveCell = r.find((c) => /^[01] \/ [01] \/ [01];/.test(c))!;
      const dead = Number(aliveCell.split(';')[0]!.split('/')[1]!.trim()) === 0;
      expect(dead, `${name}: dead on the blast row`).toBe(true);
      expect(k[k.length - 1], `${name}: fall_dir_raw`).toBe('0');
      const yaw = (Math.atan2(row2[0], row2[2]) * 180) / Math.PI;
      const d = Math.hypot(body[0] - rest[0], body[1] - rest[1], body[2] - rest[2]);
      const got = blastKnock({ feet: body, posture: 'stand', yaw }, blastPoint(rest), M67, fragmentDamage(M67.explosionDamage, M67.explosionRadius, d), dead);
      expect(got, name).not.toBeNull();
      for (let i = 0; i < 3; i++) expect(Math.abs(got!.velocity[i]! - measured[i]!), `${name} axis ${i}: ${got!.velocity[i]} vs ${measured[i]}`).toBeLessThan(0.25);
      expect(got!.fall, name).toBe('fallForward');
      scored.push(name);
    }
    expect(scored).toEqual(['BX50-1', 'BX50-2', 'BX120-3', 'BX120-4']);
  });
});
