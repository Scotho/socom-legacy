// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, SOUND_NEW_PLAY, SOUND_STOP, SOUND_STOP_ON_EXIT, type EffectOp } from '@s2u/scene';
import { heldSlotLoops, heldSlotNames } from '../src/heldSlots';

/**
 * LATER 2025 (2), the held-slot census PART 1 (pilot/reads/held-slot-census-2026-12-04.md; the crane review's F1 input):
 * every map file's `CZANIM` and `MZANIM` programs whose `~` loops take the held-slot path (`heldSlotNames`), one row per
 * map, animation and sound, with the flags of each SOUND (0x80 start, 0x100 stop, 0x200 stop-on-exit, place flags) --
 * printed for the record, and the rows the read names held: MP81's three `sound_hook_N` (`~CRANE`), and every row's loop
 * in the worker's list (`heldSlotLoops`). Part 2 (what the original does at a run's end without 0x200: released to play
 * out, `FUN_0026fd20` D:L118430-118478) is a reading. Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`),
 * skipped -- and said so.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const HAVE_DISC = RUN !== '' && existsSync(RUN) && readdirSync(RUN).some((f) => /\.ZDB$/i.test(f));

interface Row { map: string; member: string; anim: string; sound: string; flags: string[]; stopOnExit: boolean; stops: boolean }

function census(): Row[] {
  const rows: Row[] = [];
  for (const file of readdirSync(RUN).filter((x) => /\.ZDB$/i.test(x)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(RUN, file)));
    const toc = parseZdb(bytes);
    for (const member of ['CZANIM.ZAR', 'MZANIM.ZAR']) {
      let arc;
      try { arc = parseAnimSets(Zar.parse(zdbMember(bytes, toc, member))); } catch { continue; }
      for (const set of arc.sets) for (const anim of set.anims) {
        let program;
        try { program = decodeEffectProgram(anim); } catch { continue; }
        const names = heldSlotNames(program);
        for (const sound of names) {
          const ops = program.sequences.flatMap((q) => q.ops).filter((o): o is Extract<EffectOp, { op: 'sound' }> => o.op === 'sound' && o.sound === sound);
          rows.push({
            map: file.replace(/\.ZDB$/i, ''), member, anim: anim.name, sound,
            flags: ops.map((o) => `0x${(o.flags ?? 0).toString(16).padStart(4, '0')}`),
            stopOnExit: ops.some((o) => o.flags !== undefined && SOUND_NEW_PLAY(o.flags) && (o.flags & SOUND_STOP_ON_EXIT) !== 0),
            stops: ops.some((o) => o.flags !== undefined && (o.flags & SOUND_STOP) !== 0),
          });
          expect(heldSlotLoops([program]).some((l) => l.name === sound)).toBe(true);
        }
      }
    }
  }
  return rows;
}

describe(`the held-slot census, part 1 (LATER 2025 (2))${HAVE_DISC ? '' : ' (no disc: SOCOM_DISC / SOCOM_PC_ROOT unset or empty -- skipped)'}`, () => {
  it.skipIf(!HAVE_DISC)('every map file\'s held-slot programs, printed; MP81\'s three sound_hook_N hold ~CRANE', () => {
    const rows = census();
    for (const r of rows) console.info(`held-slot ${r.map} ${r.member} ${r.anim} ${r.sound} [${r.flags.join(' ')}] stopOnExit=${r.stopOnExit} stops=${r.stops}`);
    console.info(`held-slot census: ${rows.length} rows over ${new Set(rows.map((r) => r.map)).size} map files`);
    const hooks = rows.filter((r) => r.map === 'MP81' && /^sound_hook_[123]$/.test(r.anim) && r.sound === '~CRANE');
    expect(hooks.map((r) => r.anim).sort()).toEqual(['sound_hook_1', 'sound_hook_2', 'sound_hook_3']);
  }, 600_000);
});
