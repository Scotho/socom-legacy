import { expect, it } from 'vitest';
import {
  PRESSURE_ABSENT_WRAPPED, PRESSURE_ABSENT_WRAPPED_OTHER, PRESSURE_SXS_UNREADABLE_STEPS, PRESSURE_SXS_UNREADABLE_SUB, pressureAbsentWords, PRESSURE_NOT_SXS_STEPS, PRESSURE_NOT_SXS_SUB, PRESSURE_REFUSED_STEPS, PRESSURE_SILENT_STEPS,
  PRESSURE_SILENT_WINDOWS, PRESSURE_STATUS_SUB, PRESSURE_SXS_FIX, PRESSURE_UNREADABLE_STEPS, pressureConnectWords, pressureDiagLine,
} from '../../src/console/render/remap';

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): the Connect row's words on Windows, where a
 * DualShock 3 is read only through DsHidMini in SXS mode (the owner's pad, 2026-11-28 and 2026-11-29; research 373), and
 * elsewhere, where the native path stays (untested on hardware).
 */
it('the fix, in DsHidMini Control\'s own words', () => {
  expect(PRESSURE_SXS_FIX).toBe('In DsHidMini Control, select the controller, set HID Device Mode to SXS, choose Apply, and restart Windows if it asks.');
});

it('silent on Windows: a silent native pad means no DsHidMini', () => {
  expect(pressureConnectWords('silent', 'separate', true).about).toBe(PRESSURE_SILENT_WINDOWS);
  expect(PRESSURE_SILENT_WINDOWS).toMatch(/needs DsHidMini/);
  expect(PRESSURE_SILENT_WINDOWS).toMatch(/SXS mode/);
  expect(pressureConnectWords('silent', 'separate', false).about).toBe(PRESSURE_SILENT_STEPS);
});

it('unreadable on Windows: not in SXS mode, said plainly, with the fix', () => {
  const w = pressureConnectWords('unreadable', 'separate', true);
  expect(w.sub).toBe(PRESSURE_NOT_SXS_SUB);
  expect(PRESSURE_NOT_SXS_SUB).toBe('Connected, but not in SXS mode');
  expect(w.about).toBe(PRESSURE_NOT_SXS_STEPS);
  expect(PRESSURE_NOT_SXS_STEPS).toContain(PRESSURE_SXS_FIX);
  const off = pressureConnectWords('unreadable', 'separate', false);
  expect(off.sub).toBe(PRESSURE_STATUS_SUB.unreadable);
  expect(off.about).toBe(PRESSURE_UNREADABLE_STEPS);
});

it('refused: its own line and steps', () => {
  const w = pressureConnectWords('refused', 'separate', true);
  expect(w.sub).toBe(PRESSURE_STATUS_SUB.refused);
  expect(w.about).toBe(PRESSURE_REFUSED_STEPS);
});

it('the wrapped line gives the fix (DsHidMini\'s XInput default)', () => {
  expect(PRESSURE_ABSENT_WRAPPED).toContain(PRESSURE_SXS_FIX);
  expect(PRESSURE_ABSENT_WRAPPED).toMatch(/not in SXS mode/);
});

it('the readout names the mode and, under SXS, the feature report', () => {
  expect(pressureDiagLine('reports', {
    reportId: 0, length: 12, head: '00 00 00 08 80 7c 7b 85', mode: 'sxs', feature: { length: 49, head: '00 3f 00 10 00 00 81 7c', failures: 0 },
  })).toBe('Diagnostics: mode sxs · report ID 0 · 12 bytes · 00 00 00 08 80 7c 7b 85 · feature 0 · 49 bytes · 00 3f 00 10 00 00 81 7c · state reports');
  expect(pressureDiagLine('refused', {
    reportId: -1, length: 0, head: '', mode: 'sxs', feature: { length: 0, head: '', failures: 3 },
  })).toBe('Diagnostics: mode sxs · no report yet · feature 0 · none read · 3 failed · state refused');
  expect(pressureDiagLine('reports', { reportId: 1, length: 48, head: '00 00 10 00 00 80 80 80' })).toBe('Diagnostics: report ID 1 · 48 bytes · 00 00 10 00 00 80 80 80 · state reports');
  expect(pressureDiagLine('waiting', null, 'native')).toBe('Diagnostics: mode native · no report yet · state waiting');
});

it('review F2: unreadable under SXS says so, by the mode -- not "not in SXS mode" -- and asks for the Diagnostics line', () => {
  for (const windows of [true, false]) {
    const w = pressureConnectWords('unreadable', 'separate', windows, 'sxs');
    expect(w.sub).toBe(PRESSURE_SXS_UNREADABLE_SUB);
    expect(w.about).toBe(PRESSURE_SXS_UNREADABLE_STEPS);
  }
  expect(PRESSURE_SXS_UNREADABLE_STEPS).toMatch(/Diagnostics line/);
  expect(PRESSURE_SXS_UNREADABLE_STEPS).not.toMatch(/Not in SXS mode/);
  expect(pressureConnectWords('unreadable', 'separate', true, 'other').sub).toBe(PRESSURE_NOT_SXS_SUB);
  expect(pressureConnectWords('unreadable', 'separate', false, 'other').about).toBe(PRESSURE_UNREADABLE_STEPS);
});

it('review F4: the wrapped line names DsHidMini on Windows only', () => {
  expect(pressureAbsentWords('wrapped', true)).toBe(PRESSURE_ABSENT_WRAPPED);
  expect(pressureAbsentWords('wrapped', false)).toBe(PRESSURE_ABSENT_WRAPPED_OTHER);
  expect(PRESSURE_ABSENT_WRAPPED_OTHER).not.toMatch(/DsHidMini/);
  expect(PRESSURE_ABSENT_WRAPPED_OTHER).toMatch(/Steam Input/);
  expect(PRESSURE_ABSENT_WRAPPED_OTHER).toMatch(/USB/);
  expect(pressureAbsentWords(null, true)).toBe('');
});
