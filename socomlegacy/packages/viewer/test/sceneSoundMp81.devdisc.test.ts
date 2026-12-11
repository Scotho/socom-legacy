// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, type EffectOp, type EffectProgram, type ZAnimAnimation } from '@s2u/scene';
import { EffectRun, type EffectHost } from '../src/effectRunner';
import { valveApply, valveTest } from '../src/doors';
import { heldSlotNames } from '../src/worldState';

/**
 * LATER 2025 (2) / 1347 (the crane-sound read s1, the while-census s3.1 / s3.4; reading, pending review): MP81 Chain
 * Reaction's scene programs off the dev disc, through the repository's readers (`parseZdb`, `parseAnimSets`,
 * `decodeEffectProgram`). MP81 only -- the census of every map is the read's (pilot/reads/while-census), not re-walked
 * here. It pins: the three `sound_hook_N` decode alike, naming `hookN` and `hookN_moving`; the programs holding a
 * conditional WHILE outside `objectives` and the camera-state scripts are exactly those three (the one family the gate's
 * drop changes on an MP map); only they hold a sound slot (`heldSlotNames`); `crane_onoff_N` writes the same valve; the
 * timeless bits `ZANIM_TIMELESS_STEP_READING` leans on; and the runner's cadence on the disc's own program.
 * Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const MP81 = DISC ? join(DISC, 'RUN', 'MP81.ZDB') : '';
const HAVE_MP81 = MP81 !== '' && existsSync(MP81);

function animsOf(member: string): ZAnimAnimation[] {
  const bytes = new Uint8Array(readFileSync(MP81));
  const toc = parseZdb(bytes);
  let zar: Uint8Array;
  try { zar = zdbMember(bytes, toc, member); } catch { return []; }   // a member the file lacks: none
  return parseAnimSets(Zar.parse(zar)).sets.flatMap((s) => s.anims);
}

/** A program's ops with every sequence's, as JSON, the hook's number written `N`. */
const shape = (p: EffectProgram, n: number): string => JSON.stringify(p).replaceAll(`hook${n}`, 'hookN').replaceAll(`_${n}"`, '_N"');

const conditionalWhile = (p: EffectProgram): boolean =>
  p.sequences.some((q) => q.ops.some((o) => o.op === 'while' && !o.forever && (o.conditions?.length ?? 0) > 0));

describe.skipIf(!HAVE_MP81)(`MP81's sound_hook_N off the disc${HAVE_MP81 ? '' : ' (SOCOM_DISC with RUN/MP81.ZDB absent: skipped)'}`, () => {
  const mission = HAVE_MP81 ? animsOf('MZANIM.ZAR') : [];
  const common = HAVE_MP81 ? animsOf('CZANIM.ZAR') : [];
  const programs = new Map(mission.map((a) => [a.name.toLowerCase(), decodeEffectProgram(a)]));

  it('the three decode alike, rooted at hookN, testing and writing hookN_moving, the one slot each ~CRANE', () => {
    const hooks = [1, 2, 3].map((n) => programs.get(`sound_hook_${n}`)!);
    expect(hooks.every(Boolean)).toBe(true);
    expect(hooks.map((p, i) => shape(p, i + 1))).toEqual(new Array(3).fill(shape(hooks[0]!, 1)));
    hooks.forEach((p, i) => {
      const n = i + 1;
      expect(p).toMatchObject({ root: 1, flags: 34, nodes: ['NA', `hook${n}`] });
      expect(p.sequences.map((q) => [q.name, q.activation])).toEqual([['callbeast', 1], ['track_sound', 2]]);
      const valves = new Set(p.sequences.flatMap((q) => q.ops).flatMap((o) =>
        o.op === 'valve' ? [o.valve] : o.op === 'if' || o.op === 'while' ? (o.conditions ?? []).flatMap((c) => (c.kind === 'valve' ? [c.valve] : [])) : []));
      expect([...valves]).toEqual([`hook${n}_moving`]);
      const sounds = p.sequences.flatMap((q) => q.ops).filter((o): o is Extract<EffectOp, { op: 'sound' }> => o.op === 'sound');
      expect(sounds.map((o) => [o.sound, o.flags, o.node])).toEqual([['~CRANE', 0x0282, -7], ['~CRANE', 0x0002, -7], ['~CRANE', 0x0102, -7]]);
      expect([...heldSlotNames(p)]).toEqual(['~CRANE']);
    });
  });

  it("crane_onoff_N writes hookN_moving 0 on the pause branch and 1 on the resume (the name the page writes, `readCranes`)", () => {
    for (const n of [1, 2, 3]) {
      const p = programs.get(`crane_onoff_${n}`)!;
      const writes = p.sequences.flatMap((q) => q.ops).flatMap((o) => (o.op === 'valve' && !o.context ? [[o.valve, o.operation, o.operand]] : []));
      expect(writes, `crane_onoff_${n}`).toEqual([[`hook${n}_moving`, 11, 0], [`hook${n}_moving`, 11, 1]]);
    }
  });

  it('outside objectives and the camera-state scripts, the conditional WHILEs are sound_hook_1/2/3 alone; only they hold a slot', () => {
    const decoded = [...mission, ...common].map((a) => decodeEffectProgram(a));
    const other = decoded.filter((p) => conditionalWhile(p) && p.name.toLowerCase() !== 'objectives' && !/^check_camera_inside_state/i.test(p.name));
    expect(other.map((p) => p.name).sort()).toEqual(['sound_hook_1', 'sound_hook_2', 'sound_hook_3']);
    expect(decoded.filter((p) => heldSlotNames(p).size > 0).map((p) => p.name).sort()).toEqual(['sound_hook_1', 'sound_hook_2', 'sound_hook_3']);
  });

  it('ZANIM_TIMELESS_STEP_READING: every track_sound command carries the timeless bit; callbeast\'s VALVE and crane_onoff\'s writes do not', () => {
    for (const n of [1, 2, 3]) {
      const a = mission.find((x) => x.name === `sound_hook_${n}`)!;
      const seq = (name: string) => a.sequences.find((q) => q.name === name)!.commands;
      expect(seq('track_sound').map((c) => c.timeless)).toEqual(new Array(12).fill(true));
      expect(seq('callbeast').map((c) => [c.cmd, c.timeless])).toEqual([[61, false], [50, true]]);
      const onoff = mission.find((x) => x.name === `crane_onoff_${n}`)!;
      const valves = onoff.sequences.flatMap((q) => q.commands).filter((c) => c.set === 0 && c.cmd === 61);
      expect(valves.map((c) => c.timeless)).toEqual([false, false, false, false]);
    }
  });

  it("the runner on the disc's sound_hook_1, the valve held 1 for 600 ticks: one 0x0282, then one 0x0002 a tick; 0: one 0x0102 two ticks after", () => {
    const valves = new Map<string, number>([['hook1_moving', 1]]);
    const log: number[] = [];
    const host: EffectHost = {
      begin: (op) => {
        if (op.op === 'sound') log.push(op.flags ?? -1);
        if (op.op === 'valve' && !op.context) valves.set(op.valve, valveApply(valves.get(op.valve) ?? 0, op.operation, op.operand));
      },
      test: (c) => c.kind === 'valve' && valveTest(valves.get(c.valve) ?? 0, c.operation, c.operand),
      random: () => 0.5,
    };
    const run = new EffectRun(programs.get('sound_hook_1')!, host);
    run.update(0);
    for (let i = 0; i < 600; i++) run.update(1 / 60);
    expect(log[0]).toBe(0x0282);
    expect(log.filter((f) => f === 0x0282)).toHaveLength(1);
    expect(log.slice(1)).toEqual(new Array(601).fill(0x0002));
    log.length = 0;
    valves.set('hook1_moving', 0);
    run.update(1 / 60);
    expect(log).toEqual([]);
    run.update(1 / 60);
    expect(log).toEqual([0x0102]);
    for (let i = 0; i < 60; i++) run.update(1 / 60);
    expect(log).toEqual([0x0102]);
  });
});
