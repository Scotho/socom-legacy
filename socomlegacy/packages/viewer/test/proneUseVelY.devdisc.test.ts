import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRdr, rdrGet, Zar, type RdrNode } from '@s2u/archive';

/**
 * R0004-MOVER row 2 (e) (research 391 section 9.5; a dev-disc reading test): the walk-off probe's second gate,
 * `r0004:0x005806f0` (D4:L479737-479748), answers for a top motion whose `motion.rdr` record carries the flag `UseVelY`
 * (the loader sets `+0x4a` bit 4 from it: r0004 D4:L139152-139157, string 0x41ada0; r0001 D:L131390-131396, 0x3ef9f0).
 * Read here from the disc's `RUN/READERC.ZAR` through the repository's readers (the loader `FUN_002889b0` sets the bit
 * from the field's presence, an empty list): 28 of the 398 records carry it -- the climbs, hangs and ladders and BOTH
 * knock falls (`seal_fallforward01`, `seal_fallbackwards01`) -- and none of the 34 prone records or any stance
 * transition, so the probe and the push run under them (the reader sees the flag where it is). The reverses (prone to
 * crouch or stand) are no records of their own: the forward clips played back. Skipped without the disc (`SOCOM_DISC`
 * or `SOCOM_PC_ROOT`).
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const READERC = DISC === '' ? '' : join(DISC, 'RUN', 'READERC.ZAR');
const HAVE_DISC = READERC !== '' && existsSync(READERC);

function motionRecords(): Map<string, RdrNode> {
  const zar = Zar.parse(new Uint8Array(readFileSync(READERC)));
  const key = zar.root.children.find((k) => k.name.toLowerCase() === 'motion.rdr');
  if (!key) throw new Error('READERC.ZAR has no motion.rdr');
  const animations = rdrGet(parseRdr(zar.data(key)), 'animations');
  if (!Array.isArray(animations)) throw new Error('motion.rdr has no animations');
  const out = new Map<string, RdrNode>();
  for (const record of animations) {
    if (!Array.isArray(record)) continue;
    const name = rdrGet(record, 'anim_name');
    if (typeof name === 'string') out.set(name, record);
  }
  return out;
}

describe.skipIf(!HAVE_DISC)('motion.rdr: UseVelY on the prone clips (r0004:0x005806f0\'s gate)', () => {
  it('the stance transitions and the 34 prone records carry no UseVelY; 28 of 398 do, the climbs, ladders and both knock falls; no reverse records', () => {
    const records = motionRecords();
    const useVelY = (name: string): boolean => {
      const record = records.get(name);
      expect(record, `${name} is a record`).toBeDefined();
      return rdrGet(record!, 'UseVelY') !== undefined;
    };
    for (const name of [
      'seal_stand2prone', 'seal_p_stand2prone', 'seal_crouch2prone', 'seal_stand2crouch', 'seal_p_stand2crouch',
      'seal_prone', 'seal_p_prone', 'seal_prone_crawl', 'seal_prone_turn', 'seal_prone_lstrafe', 'seal_prone_rstrafe',
    ]) expect(useVelY(name), name).toBe(false);
    for (const name of ['seal_step_up', 'seal_climb_over', 'seal_stand2ladder', 'seal_stand2hang', 'seal_fallforward01', 'seal_fallbackwards01']) expect(useVelY(name), name).toBe(true);
    const prone = [...records.keys()].filter((n) => n.includes('prone'));
    expect(prone).toHaveLength(34);
    expect(prone.filter((n) => useVelY(n))).toEqual([]);
    expect(records.size).toBe(398);
    for (const name of ['seal_prone2stand', 'seal_prone2crouch', 'seal_crouch2stand']) expect(records.has(name), name).toBe(false);
    expect([...records.values()].filter((r) => rdrGet(r, 'UseVelY') !== undefined)).toHaveLength(28);
  });
});
