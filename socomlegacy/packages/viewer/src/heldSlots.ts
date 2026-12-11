import { SOUND_NEW_PLAY, SOUND_STOP, type EffectOp, type EffectProgram } from '@s2u/scene';

/**
 * LATER 2025 (2): which `~` loops a scene program holds as a slot (`FUN_0026e7c0` D:L117649-117695), shared by the world
 * (`./worldState`, its `soundSlot` hook) and the worker's loop list (`./soundData` `ambienceLoops`: a page made without
 * `inline` plays only the loops the worker rendered -- the crane review's F1, seat-door 2026-12-04).
 */
/** `SOUND`'s place flags: 2 the node, 4 the offset, 8 the context's point (`FUN_002659c0` D:L112377-112408, D:L112423-112450). */
export const SOUND_PLACES = 0x2 | 0x4 | 0x8;
/** `SOUND`'s flag 1 (+4 bit 0): the command takes no name slot (`FUN_002659c0` D:L112350-112355: `FUN_0026e7c0` only when clear). */
const SOUND_NO_SLOT = 0x1;

/** The `~` names each program holds a slot for (`heldSlotNames`), built once a program. */
const heldSlots = new WeakMap<EffectProgram, ReadonlySet<string>>();
/**
 * LATER 2025 (2) (the crane-sound read s4 item 2): the `~` loops a program both starts (0x80) and later acts on without a
 * new play -- re-places (a place flag) or stops (`SOUND_STOP`) -- which the world holds as a slot, one per run and name, as
 * `FUN_0026e7c0` keeps one (D:L117649-117695): MP81's `sound_hook_N` (`~CRANE`: 0x0282, 0x0002, 0x0102). A program with
 * no such later command keeps the one-shot `sound` hook (MP71's gulls, the doors', the gates' and the effects' sounds),
 * as does every `.` one-shot.
 */
export function heldSlotNames(program: EffectProgram): ReadonlySet<string> {
  let names = heldSlots.get(program);
  if (names) return names;
  const ops = program.sequences.flatMap((q) => q.ops).filter((o): o is Extract<EffectOp, { op: 'sound' }> =>
    o.op === 'sound' && o.flags !== undefined && (o.flags & SOUND_NO_SLOT) === 0 && o.sound.startsWith('~'));
  const started = new Set(ops.filter((o) => SOUND_NEW_PLAY(o.flags!)).map((o) => o.sound));
  names = new Set(ops.filter((o) => !SOUND_NEW_PLAY(o.flags!) && (o.flags! & (SOUND_PLACES | SOUND_STOP)) !== 0 && started.has(o.sound)).map((o) => o.sound));
  heldSlots.set(program, names);
  return names;
}

/**
 * Every held-slot loop of `programs` at the volume each starts it at (`FUN_002659c0`'s new play, 0x80, at the command's
 * volume, D:L112458-112462): the sounds the worker must render for a page made without `inline` to play them.
 */
export function heldSlotLoops(programs: Iterable<EffectProgram>): { name: string; volume: number }[] {
  const out: { name: string; volume: number }[] = [];
  for (const program of programs) {
    const names = heldSlotNames(program);
    if (names.size === 0) continue;
    for (const q of program.sequences) for (const o of q.ops) {
      if (o.op !== 'sound' || o.flags === undefined || !names.has(o.sound) || !SOUND_NEW_PLAY(o.flags)) continue;
      const volume = (o as Extract<EffectOp, { op: 'sound' }>).volume ?? 1;
      if (!out.some((l) => l.name === o.sound && l.volume === volume)) out.push({ name: o.sound, volume });
    }
  }
  return out;
}
