import { SWITCH_SCRIPT_STEPS_MAX, type ScriptStep } from '@s2u/creator-contracts';

/**
 * What a program's writer needs to keep a file readable (the Forge review of 2026-12-22, rows 11 and 12; browser
 * adaptations, the editor's own -- the limits and the names are the file's, `creator-contracts` `switchScriptOk`).
 * Plain functions over plain lists, so each is tested without the page.
 */

/** A valve's name as a file takes it: a letter, then letters, digits or `_`, 32 at most (the file's own rule). */
export const SCRIPT_VALVE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** What the Valve fields say of a name they do not keep. */
export const VALVE_NAME_WORDS = 'A valve name is a letter, then letters, digits or _ (32 at most)';

const OPENS = new Set(['if', 'while']);
const CLOSES = new Set(['end', 'endWhile']);

/**
 * The place of the End that closes the block opened at `i` (an If's End if, a While's End while), blocks inside it
 * counted; the list's last place where it is never closed. Row 11: a block whose test cannot be written is left out
 * WHOLE, through this End -- it was left out alone, so its body, and its Otherwise body, ran every time.
 */
export function blockEndAt(list: readonly { do: string }[], i: number): number {
  let depth = 0;
  for (let k = i; k < list.length; k++) {
    const d = list[k]!.do;
    if (OPENS.has(d)) depth++;
    else if (CLOSES.has(d) && --depth === 0) return k;
  }
  return list.length - 1;
}

/**
 * The last place of the branch that starts at `i` (an Else if): the one before the next Else if, Otherwise or End of
 * ITS If, blocks inside it passed over whole. Row 11: an Else if whose test cannot be written is left out with its
 * body -- it was left out alone, so its body joined the branch before it.
 */
export function branchEndAt(list: readonly { do: string }[], i: number): number {
  let depth = 0;
  for (let k = i + 1; k < list.length; k++) {
    const d = list[k]!.do;
    if (depth === 0 && (d === 'elseif' || d === 'else' || d === 'end')) return k - 1;
    if (OPENS.has(d)) depth++;
    else if (CLOSES.has(d)) depth = Math.max(0, depth - 1);
  }
  return list.length - 1;
}

/**
 * A written program cut to what a file holds (`SWITCH_SCRIPT_STEPS_MAX`), every block it opens closed. Row 12: the
 * writer stopped at the 64th command and added the missing Ends only while there was room, so a block still open at the
 * 64th was never closed, the layout's check refused the file and the autosave stopped. Room is kept for each open
 * block's End: a command goes in only while it, and every End still owed, fits; a block is not opened where its End
 * would not. `steps`: balanced or not -- an End with nothing to close is dropped, a block left open is closed.
 */
export function fitScriptSteps(steps: readonly ScriptStep[], max: number = SWITCH_SCRIPT_STEPS_MAX): ScriptStep[] {
  const out: ScriptStep[] = [];
  const open: ('if' | 'while')[] = [];
  for (const st of steps) {
    if (st.do === 'end' || st.do === 'endWhile') {
      if (open[open.length - 1] !== (st.do === 'end' ? 'if' : 'while')) continue;
      open.pop(); out.push(st);                                  // its room was kept when its block was opened
      continue;
    }
    const opens = st.do === 'if' || st.do === 'while';
    if (out.length + 1 + open.length + (opens ? 1 : 0) > max) break;
    out.push(st);
    if (st.do === 'if' || st.do === 'while') open.push(st.do);
  }
  while (open.length) out.push({ do: open.pop() === 'while' ? 'endWhile' : 'end' });
  return out;
}

/**
 * How many commands the writer writes for a list of these kinds (`ScriptStep['do']`, in order): each command it keeps
 * and an End for every If and While still open at the list's end. As the writer does, an End with nothing to close,
 * an Else if or an Otherwise outside an If, and a second Otherwise are not written. The second reader's point on row
 * 12: the room check counted the commands alone, so with 63 commands and one of them an If (64 in the file) it took one
 * more, and the writer then left out the last command without a word, where the writer before it refused the save.
 */
export function writtenLength(kinds: readonly string[]): number {
  const open: ('if' | 'else' | 'while')[] = [];
  let n = 0;
  for (const k of kinds) {
    const top = open[open.length - 1];
    if (k === 'if' || k === 'while') { open.push(k); n++; }
    else if (k === 'end') { if (top === 'if' || top === 'else') { open.pop(); n++; } }
    else if (k === 'endWhile') { if (top === 'while') { open.pop(); n++; } }
    else if (k === 'elseif') { if (top === 'if') n++; }
    else if (k === 'else') { if (top === 'if') { open[open.length - 1] = 'else'; n++; } }
    else n++;
  }
  return n + open.length;
}

/** Whether a list of these kinds fits a file whole, its owed Ends counted (`writtenLength`): nothing is left out at the save. */
export const programFits = (kinds: readonly string[], max: number = SWITCH_SCRIPT_STEPS_MAX): boolean => writtenLength(kinds) <= max;

/**
 * Whether `adding` more commands fit a list of `length` (the Add a command row: an If comes with its End if, a While
 * with its End while, and an Otherwise may come first). Row 12: an add past the limit was taken and then lost at the
 * save without a word.
 */
export const roomForSteps = (length: number, adding: number, max: number = SWITCH_SCRIPT_STEPS_MAX): boolean => length + adding <= max;
