import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SYSTEM_TUNERS, UiVarManager } from '@s2u/ui';
import { TUNER_VARS, tunersOfVars } from '../src/audio';

/**
 * H114 (the owner's answer of 2026-12-13, R2503: "the idea was for those that are shared should update in both spots. but
 * options has things pause menus values don't have, so we should read all from options"): a round's four option masters
 * (SOUND, MUSIC, DIALOG, HEADSET; research 233 §1.3) are the OPTIONS screen's values on the full pages and the
 * production lightweight match (not the standalone renderer's round, viewer `xboxPrototype/main.ts`, which binds no
 * Options store), and
 * `SOUND_TUNER_SOURCE_PLACEHOLDER` is retired. The original's in-round START menu (`CZPauseTest`, research 266 §8) has no
 * audio row, and the Options opened over a match are the OPTIONS dialogs on the same store, so one value per master is
 * edited in either spot and read by the round. The case the placeholder still named -- a page with no card -- plays the
 * OPTIONS screen's own starting values, `InitSystemTuners`' (`FUN_0038a7a0`, ui `SYSTEM_TUNERS`).
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = (file: string): string => readFileSync(resolve(here, '../src', file), 'utf8');

describe('H114: a round reads all four audio masters from the OPTIONS screen\'s values', () => {
  it('the placeholder is retired: audio.ts no longer names SOUND_TUNER_SOURCE_PLACEHOLDER (the owner ruled the source)', () => {
    expect(src('audio.ts')).not.toMatch(/\bSOUND_TUNER_SOURCE_PLACEHOLDER\b/);
  });

  it('a page with no card plays what a fresh OPTIONS screen holds: InitSystemTuners\' four starting values', () => {
    const fresh = Object.fromEntries(SYSTEM_TUNERS.filter((t) => t.default !== null).map((t) => [t.name, t.default]));
    const none = tunersOfVars(null);
    expect([none.sound, none.music, none.dialog, none.headset])
      .toEqual([fresh[TUNER_VARS.sound], fresh[TUNER_VARS.music], fresh[TUNER_VARS.dialog], fresh[TUNER_VARS.headset]]);
    // and a value the OPTIONS screen moved is the round's at once (a real var, as the sliders write it)
    const vars = new UiVarManager();
    vars.set(vars.add(TUNER_VARS.dialog, null, 3), { type: 'real', value: 0.25 });
    expect(tunersOfVars(vars).dialog).toBe(0.25);
  });

  it('the menu match: the round\'s audio and the Options over the match read one manager, the session\'s (source inspection)', () => {
    const fe = src('frontEnd.ts');
    expect(fe).toContain('frontEndMatchSound({ out: webOut, vars: () => session_?.uiVars');
    expect(fe).toMatch(/connectNativeOptions\(pageCard, \{\s*valves: this\.opener\.valves, uiVars: this\.uiVars,/);
    expect(fe).toContain('game.setTunerVars(o.vars);');
  });

  it('/testroom and the Forge: the Options over the match once open, else the card\'s stored OPTIONS (source inspection)', () => {
    expect(src('main.ts')).toContain('audio.setTunerVars(() => pageOptions?.uiVars ?? cardReads.tuners());');
    const ps = src('playerSettings.ts');
    expect(ps).toContain('const liveTuners = (): TunerVars | null => pageOptions?.uiVars ?? tuners;');
    expect(ps).toContain('game.setTunerVars?.(liveTuners);');
  });
});
