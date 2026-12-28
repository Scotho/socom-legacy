import { describe, expect, it } from 'vitest';
import { SWITCH_SCRIPT_STEPS_MAX, type ScriptStep } from '@s2u/creator-contracts';
import { emptyLayout, serializeLayout } from '../../src/forge/layout';
import { parseForgeLayout } from '../../src/forge/rulesAuthoring';
import { blockEndAt, branchEndAt, fitScriptSteps, programFits, roomForSteps, SCRIPT_VALVE_NAME, writtenLength } from '../../src/forge/scriptFit';

/**
 * A program's writer keeps the file readable (the Forge review of 2026-12-22, rows 11 and 12; the editor's own, a
 * browser adaptation). Each case failed first (the module did not exist): the page's writer left a block open at the
 * 64th command, which the layout's check refuses, and left out an If whose valve name the file does not take while
 * still writing its body.
 */
describe('rows 11 and 12: a program written for a file is one the file takes', () => {
  /** Does the layout's reader take this program as the map's own? */
  const saves = (steps: ScriptStep[]): boolean => {
    const l = emptyLayout({ kind: 'blank', library: 'floor' });
    l.mapScript = { steps };
    try { parseForgeLayout(serializeLayout(l)); return true; } catch { return false; }
  };
  const wait: ScriptStep = { do: 'wait', seconds: 1 };
  const IF: ScriptStep = { do: 'if', flag: 'a', equals: 1 };
  const waits = (n: number): ScriptStep[] => Array.from({ length: n }, () => wait);

  it('row 12, the fault: an If and 63 commands cut at 64 leaves the If open, and the file is refused', () => {
    expect(saves([IF, ...waits(63)])).toBe(false);
    expect(saves([IF, ...waits(62), { do: 'end' }])).toBe(true);
  });

  it('row 12: an If, 63 commands and its End fit a file, the End kept', () => {
    const out = fitScriptSteps([IF, ...waits(63), { do: 'end' }]);
    expect(out).toHaveLength(SWITCH_SCRIPT_STEPS_MAX);
    expect(out[0]).toEqual(IF);
    expect(out[out.length - 1]).toEqual({ do: 'end' });
    expect(saves(out)).toBe(true);
  });

  it('row 12: blocks inside blocks each keep their End, and a block is not opened where its End would not fit', () => {
    const deep = fitScriptSteps([IF, { do: 'while' }, ...waits(70), { do: 'endWhile' }, { do: 'end' }]);
    expect(deep).toHaveLength(SWITCH_SCRIPT_STEPS_MAX);
    expect(deep.slice(-2)).toEqual([{ do: 'endWhile' }, { do: 'end' }]);
    expect(saves(deep)).toBe(true);
    const late = fitScriptSteps([...waits(63), IF, wait, { do: 'end' }]);
    expect(late).toEqual(waits(63));                             // the If and its End would be 65: not opened
    expect(saves(late)).toBe(true);
    const edge = fitScriptSteps([...waits(62), IF, wait, { do: 'end' }]);
    expect(edge).toEqual([...waits(62), IF, { do: 'end' }]);     // opened and closed, its body left out
    expect(saves(edge)).toBe(true);
  });

  it('row 12: a program that fits is written as it is; a block left open is closed; a stray End is dropped', () => {
    const whole: ScriptStep[] = [IF, wait, { do: 'else' }, wait, { do: 'end' }, { do: 'while' }, wait, { do: 'endWhile' }];
    expect(fitScriptSteps(whole)).toEqual(whole);
    expect(fitScriptSteps([IF, { do: 'while' }, wait])).toEqual([IF, { do: 'while' }, wait, { do: 'endWhile' }, { do: 'end' }]);
    expect(fitScriptSteps([wait, { do: 'end' }, { do: 'endWhile' }, wait])).toEqual([wait, wait]);
    expect(fitScriptSteps(waits(200))).toHaveLength(SWITCH_SCRIPT_STEPS_MAX);
  });

  it('row 12: Add a command is told whether its commands fit (an If with its End if is two)', () => {
    expect(roomForSteps(62, 2)).toBe(true);
    expect(roomForSteps(63, 2)).toBe(false);
    expect(roomForSteps(63, 1)).toBe(true);
    expect(roomForSteps(64, 1)).toBe(false);
  });

  it('row 12, the readers\' point: what a program needs in the file counts the Ends still owed, not the commands alone', () => {
    expect(writtenLength(['wait', 'wait'])).toBe(2);
    expect(writtenLength(['if', 'wait', 'end'])).toBe(3);
    expect(writtenLength(['if', 'wait']), 'its End if is owed').toBe(3);
    expect(writtenLength(['if', 'while', 'wait']), 'both Ends owed').toBe(5);
    expect(writtenLength(['wait', 'end', 'endWhile']), 'an End with nothing to close is not written').toBe(1);
    expect(writtenLength(['wait', 'else', 'elseif']), 'an Otherwise or an Else if with no If is not written').toBe(1);
    expect(writtenLength(['if', 'else', 'else', 'end']), 'a second Otherwise is not written').toBe(3);
    // The case: 63 commands, one of them made an If. The list is still 63 long, and the file needs 64.
    const one = [...Array<string>(62).fill('wait'), 'if'];
    expect(one).toHaveLength(63);
    expect(writtenLength(one)).toBe(SWITCH_SCRIPT_STEPS_MAX);
    expect(programFits(one)).toBe(true);
    // The old check counted the commands alone, so it took a Wait added, and a second If made: the writer then left
    // out the last command without a word, where the writer before it refused the whole save.
    expect(roomForSteps(one.length, 1), 'the old check: there is room').toBe(true);
    expect(programFits([...one, 'wait']), 'a Wait added: 65 with the End owed').toBe(false);
    expect(programFits(['if', ...one.slice(1)]), 'a second command made an If: 65').toBe(false);
    expect(programFits(['wait', ...one.slice(1)]), 'a Wait made a Wait: as before').toBe(true);
  });

  it('row 12: what is counted is what the writer writes -- a program that fits loses nothing, one that does not is cut', () => {
    const step = (k: string): ScriptStep => (k === 'if' ? IF : k === 'while' ? { do: 'while' } : k === 'end' ? { do: 'end' } : k === 'endWhile' ? { do: 'endWhile' } : k === 'else' ? { do: 'else' } : wait);
    /** A balanced list as the page's writer hands it to the fit: every block left open closed. */
    const closed = (kinds: string[]): ScriptStep[] => {
      const out = kinds.map(step); const open: string[] = [];
      for (const k of kinds) { if (k === 'if' || k === 'while') open.push(k); else if (k === 'end' || k === 'endWhile') open.pop(); }
      while (open.length) out.push({ do: open.pop() === 'while' ? 'endWhile' : 'end' });
      return out;
    };
    for (const kinds of [['wait'], ['if', 'wait'], ['if', 'while', 'wait', 'endWhile'], [...Array<string>(62).fill('wait'), 'if'], [...Array<string>(59).fill('wait'), 'if', 'while', 'wait']]) {
      expect(programFits(kinds), kinds.slice(-4).join(',')).toBe(true);
      expect(fitScriptSteps(closed(kinds))).toHaveLength(writtenLength(kinds));
      expect(saves(fitScriptSteps(closed(kinds)))).toBe(true);
    }
    for (const kinds of [[...Array<string>(63).fill('wait'), 'if'], [...Array<string>(62).fill('wait'), 'if', 'wait'], ['if', ...Array<string>(61).fill('wait'), 'if']]) {
      expect(programFits(kinds), kinds.slice(-3).join(',')).toBe(false);
      expect(fitScriptSteps(closed(kinds)).length, 'the fit cuts it').toBeLessThan(writtenLength(kinds));
    }
  });

  it('row 11: a valve name the fields keep is one the file takes, and one they refuse the file refuses', () => {
    for (const name of ['a', 'bomb_planted', 'Door2', 'x'.repeat(32)]) {
      expect(SCRIPT_VALVE_NAME.test(name), name).toBe(true);
      expect(saves([{ do: 'set', flag: name, value: 1 }]), name).toBe(true);
    }
    for (const name of ['bomb planted', '', '2doors', 'a-b', 'x'.repeat(33)]) {
      expect(SCRIPT_VALVE_NAME.test(name), name).toBe(false);
      expect(saves([{ do: 'set', flag: name, value: 1 }]), name).toBe(false);
    }
  });

  it('row 11: a block is found through its own End, blocks inside it counted', () => {
    const list = [{ do: 'if' }, { do: 'wait' }, { do: 'while' }, { do: 'if' }, { do: 'end' }, { do: 'endWhile' }, { do: 'else' }, { do: 'wait' }, { do: 'end' }, { do: 'wait' }];
    expect(blockEndAt(list, 0)).toBe(8);
    expect(blockEndAt(list, 2)).toBe(5);
    expect(blockEndAt(list, 3)).toBe(4);
    expect(blockEndAt([{ do: 'if' }, { do: 'wait' }], 0)).toBe(1);   // never closed: through the list's end
  });

  it('row 11: an Else if is found through the last command of its own branch', () => {
    const list = [{ do: 'if' }, { do: 'wait' }, { do: 'elseif' }, { do: 'wait' }, { do: 'if' }, { do: 'else' }, { do: 'end' }, { do: 'elseif' }, { do: 'wait' }, { do: 'else' }, { do: 'wait' }, { do: 'end' }];
    expect(branchEndAt(list, 2)).toBe(6);                        // through the If inside it, its Otherwise not taken for this one's
    expect(branchEndAt(list, 7)).toBe(8);
    expect(branchEndAt([{ do: 'if' }, { do: 'elseif' }, { do: 'wait' }], 1)).toBe(2);
  });
});
