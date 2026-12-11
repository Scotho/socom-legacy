import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiCellOf } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import type { AiMaps } from '@s2u/scene';
import { doorPick, kickPresserCell, type DoorSpec } from '../src/doors';
import { simMapFromBytes } from '../src/simMap';

/**
 * H345 / LATER 362c (reading, pending review, beside the capture DOOR-KICK-SIDE-r0004): Sandstorm's doors as the port reads
 * them off the disc (`readDoors`, the markers bound at load by `bindDoorMarkers`), against the capture's numbers (RECORD.md
 * R8 and the per-round table, measured on one console, r0004): each door's bound marker cell and its word +0x04, the
 * presser's AI cell on the row before the press from its (x, z), and the animation index the press played. Reads
 * `SOCOM_DISC`/RUN/MP73.ZDB and MP83.ZDB (not fixtures) and skips without them. A map with no kickable door (Requiem
 * MP83; MP71, the committed fixture) never kicks, from any cell round any door.
 */
const disc = process.env.SOCOM_DISC;
const MP73_PATH = disc ? join(disc, 'RUN', 'MP73.ZDB') : '';
const MP73 = MP73_PATH && existsSync(MP73_PATH) ? new Uint8Array(readFileSync(MP73_PATH)) : null;

const HARD = 0.9908, LIGHT = 0.3442;   // the release rows' pressure word, not the pick's (research 92 section 6)
const door = (doors: readonly DoorSpec[], node: string): DoorSpec => {
  const d = doors.find((s) => s.node.toLowerCase() === node);
  if (!d) throw new Error(`no ${node}`);
  return d;
};

describe.skipIf(!MP73)(`MP73 (dev-disc): the kick by the bound marker's side${MP73 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  const map = MP73 ? simMapFromBytes(MP73, 'RUN/MP73.ZDB') : null;
  const doors = map?.doors ?? [];

  it("RED: each door's bound marker -- the cell and word +0x04 the capture read at run time (R8)", () => {
    // The word's id (bits 4-19) is the disc's 0xffff in the port's copy; the run-time id is the binding's `action`.
    const seen = (n: string) => {
      const m = door(doors, n).marker;
      return m ? { cell: `${m.loc.map}:${m.loc.x}:${m.loc.z}`, word: (m.word & ~0xffff0) >>> 0, id: m.action, flags: m.flags >>> 0 } : null;
    };
    const read = (cell: string, word: number, flags: number) => ({ cell, word: (word & ~0xffff0) >>> 0, id: (word >>> 4) & 0xffff, flags });
    expect(seen('door_ft7')).toEqual(read('0:112:129', 0x00800072, 0x00010008));   // bytes +8..+b 08 00 01 00
    expect(seen('door_ft1')).toEqual(read('0:118:116', 0x00800012, 0x00000008));
    expect(seen('door_ft6')).toEqual(read('0:100:115', 0x00800066, 0x00000008));
    expect(seen('door_ft3')).toEqual(read('0:86:132', 0x40800030, 0x4f495448));    // 48 54 49 4f
    // Sandstorm 6 of 7 bound (door_ft2 none: R8; the DOOR-KICK-SIDE disc pass), each of type 1.
    expect(doors.length).toBe(7);
    expect(doors.filter((d) => d.marker && ((d.marker.word >>> 23) & 0x1f) === 1).map((d) => d.node.toLowerCase()).sort())
      .toEqual(['door_ft1', 'door_ft3', 'door_ft4', 'door_ft5', 'door_ft6', 'door_ft7']);
  });

  // The presser's (x, z) on the row before the press, its recorded cell, and the index played (the capture's rows).
  const ROUNDS: [string, string, number, number, string, number, number][] = [
    ['A-hard-1', 'door_ft7', 1064.62, 1241.66, '0:110:129', HARD, 1],
    ['A-hard-2', 'door_ft7', 1067.43, 1243.61, '0:110:129', HARD, 1],
    ['A-obl-S60', 'door_ft7', 1074.33, 1254.97, '0:111:130', HARD, 1],
    ['A-obl-N60', 'door_ft7', 1072.14, 1220.52, '0:111:127', HARD, 1],
    ['B-hard-1b', 'door_ft7', 1107.77, 1239.96, '0:114:129', HARD, 0],
    ['B-obl-S45', 'door_ft7', 1097.15, 1250.56, '0:113:130', HARD, 0],
    ['B-obl-N45', 'door_ft7', 1093.87, 1226.20, '0:113:127', HARD, 0],
    ['D-light-1', 'door_ft7', 1064.61, 1241.67, '0:110:129', LIGHT, 0],
    ['D2-A-hard-1', 'door_ft1', 1126.33, 1121.75, '0:116:117', HARD, 1],
    ['D6-E-hard-1', 'door_ft6', 975.82, 1104.67, '0:101:115', HARD, 1],
    ['D6-W-hard-1', 'door_ft6', 940.27, 1100.31, '0:98:115', HARD, 0],
    ['D3-S-hard-1', 'door_ft3', 818.86, 1275.14, '0:85:132', HARD, 0],
    ['D3-N-hard-1', 'door_ft3', 819.68, 1240.32, '0:86:129', HARD, 0],
  ];
  it.each(ROUNDS)('RED: %s -- %s from (%f, %f), cell %s, press %f: index %i', (_t, node, x, z, cell, press, index) => {
    const d = door(doors, node);
    const sub = map!.ai!.maps[0]!;
    const c = aiCellOf(sub, x, z);
    expect(c && `${c.map}:${c.x}:${c.z}`).toBe(cell);              // the port's cell is the one the capture read (+0xe8)
    expect(doorPick(d, press, kickPresserCell(map!.ai, [x, 60, z], null), 0)).toBe(index);   // review F3: +0xe8
  });

  it('RED: door_ft7 open (C2-hard-1, CLOSE DOOR at 0:111:129): no kick', () => {
    expect(doorPick(door(doors, 'door_ft7'), HARD, kickPresserCell(map!.ai, [1074.02, 60, 1240.33], null), 1)).toBe(0);
  });
});

/** Every door of `map` pressed hard, shut, from every AI cell within 12 of its leaf's sweep centre: the picks made. */
function picks(doors: readonly DoorSpec[], cell: readonly number[], ai: AiMaps | undefined): number {
  let kicks = 0, tried = 0;
  for (const d of doors) {
    const hx = (d.sweep.minX + d.sweep.maxX) / 2, hz = (d.sweep.minZ + d.sweep.maxZ) / 2;
    for (let dx = -12; dx <= 12; dx++) for (let dz = -12; dz <= 12; dz++) {
      kicks += doorPick(d, 1, kickPresserCell(ai, [hx + dx * cell[0]!, 0, hz + dz * cell[1]!], null), 0);
      tried++;
    }
  }
  expect(tried).toBeGreaterThan(0);
  return kicks;
}

// Guidance (MP82): 9 of 9 doors bound to a type-1 marker (the DOOR-KICK-SIDE disc pass; reading, pending review).
const MP82_PATH = disc ? join(disc, 'RUN', 'MP82.ZDB') : '';
const MP82 = MP82_PATH && existsSync(MP82_PATH) ? new Uint8Array(readFileSync(MP82_PATH)) : null;
describe.skipIf(!MP82)(`MP82 (dev-disc): every door bound${MP82 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('9 doors, each bound to a type-1 marker', () => {
    const doors = simMapFromBytes(MP82!, 'RUN/MP82.ZDB').doors ?? [];
    expect(doors.length).toBe(9);
    expect(doors.filter((d) => d.marker && ((d.marker.word >>> 23) & 0x1f) === 1).length).toBe(9);
  });
});

// A map with no kickable door: Requiem (MP83) holds the kick's animations on its doors but no AI marker binds them
// (H345; LATER 362), and MP71's doors (the committed fixture) carry one animation each.
const MP83_PATH = disc ? join(disc, 'RUN', 'MP83.ZDB') : '';
const MP83 = MP83_PATH && existsSync(MP83_PATH) ? new Uint8Array(readFileSync(MP83_PATH)) : null;
describe.skipIf(!MP83)(`MP83 (dev-disc): no door kicks${MP83 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('RED: two-animation doors, none bound: a hard press, the door shut, from every cell round each: always the open', () => {
    const map = simMapFromBytes(MP83!, 'RUN/MP83.ZDB');
    expect((map.doors ?? []).some((d) => d.programs.length >= 2)).toBe(true);
    expect(picks(map.doors ?? [], map.ai?.maps[0]?.cellSize ?? [10, 10], map.ai)).toBe(0);
  });
});

const MP71 = fixture('RUN/MP71.ZDB');
describe.skipIf(!MP71)(`MP71: no door kicks${MP71 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('a hard press, the door shut, from every cell round each door: always the open', () => {
    const map = simMapFromBytes(MP71!, 'RUN/MP71.ZDB');
    expect(picks(map.doors ?? [], map.ai?.maps[0]?.cellSize ?? [10, 10], map.ai)).toBe(0);
  });
});
