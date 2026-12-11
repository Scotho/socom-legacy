import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD, LivePadReader, liveScriptText, type PadSnapshot } from '../eph/live';
import { AXIS_SCALE, NATIVE_STICK_BINDS, PREPARED, pad1Lines, replacePad1 } from '../eph/padIni';
import { PageTranslator } from '../eph/pageMap';
import { HELP, pageBrightnessExpression, pageBrightnessFactor, parseRunArgs } from '../eph/run';
import { parseScript, type ScriptEvent } from '../eph/script';
import { checkPrepared } from '../eph/padIni';
import { readFileSync } from 'node:fs';

/**
 * The live session's analog sticks and the page's brightness (the owner, 2026-11-28, in seat 38704ca9, during a live
 * session: "the client seems to be missing controller turn speed. please fix this, i can't turn slowly" and "please
 * start the brightness of the client at max when doing these tests"). Harness affordances (product track, OT.R53):
 * nothing in the game changes.
 */
const pad = (axes: number[]): PadSnapshot => ({
  buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
  axes,
});
const strip = (e: readonly ScriptEvent[]) => e.map(({ input, pressure }) => ({ input, pressure }));

describe('live analog sticks: PCSX2 reads the pad itself, the page takes the axis value', () => {
  it("binds the eight stick halves to XInput pad 0 as the desktop's own PCSX2.ini does; buttons stay on keys", () => {
    const lines = pad1Lines(PREPARED, 'xinput');
    for (const l of ['LUp = XInput-0/-LeftY', 'LRight = XInput-0/+LeftX', 'LDown = XInput-0/+LeftY', 'LLeft = XInput-0/-LeftX',
      'RUp = XInput-0/-RightY', 'RRight = XInput-0/+RightX', 'RDown = XInput-0/+RightY', 'RLeft = XInput-0/-RightX']) {
      expect(lines).toContain(l);
    }
    expect(lines).toContain('Triangle = Keyboard/I');
    expect(lines.filter((l) => /^[LR](Up|Down|Left|Right) = Keyboard\//.test(l))).toEqual([]);
    expect(Object.keys(NATIVE_STICK_BINDS.xinput).sort()).toEqual(['ldown', 'lleft', 'lright', 'lup', 'rdown', 'rleft', 'rright', 'rup']);
  });

  it('keeps the keyboard sticks without the option (every script run), and replacePad1 carries the choice', () => {
    expect(pad1Lines()).toContain('RLeft = Keyboard/F');
    const ini = '[Pad1]\nType = DualShock2\nRLeft = Keyboard/F\n\n[UI]\nX = 1\n';
    expect(replacePad1(ini, PREPARED, 'xinput')).toContain('RLeft = XInput-0/-RightX\n');
    expect(replacePad1(ini)).toContain('RLeft = Keyboard/F\n');
  });

  it("reads a stick half as its axis times PCSX2's AxisScale, in 1/128 steps, clamped at 1, following it while held", () => {
    const r = new LivePadReader(undefined, undefined, { analogScale: AXIS_SCALE });
    expect(strip(r.read(pad([0, 0, -0.3, 0]), 0))).toEqual([{ input: 'rleft', pressure: Math.round(0.3 * AXIS_SCALE * 128) / 128 }]);
    expect(strip(r.read(pad([0, 0, -0.5, 0]), 10))).toEqual([{ input: 'rleft', pressure: Math.round(0.5 * AXIS_SCALE * 128) / 128 }]);
    expect(strip(r.read(pad([0, 0, -0.9, 0]), 20))).toEqual([{ input: 'rleft', pressure: 1 }]);
    expect(r.read(pad([0, 0, -0.95, 0]), 30)).toEqual([]);
    expect(strip(r.read(pad([0, 0, 0.2, 0]), 40))).toEqual([{ input: 'rleft', pressure: 0 }, { input: 'rright', pressure: Math.round(0.2 * AXIS_SCALE * 128) / 128 }]);
  });

  it('stays digital without the option (STICK_ON_AT), as before', () => {
    const r = new LivePadReader();
    expect(strip(r.read(pad([0, 0, -0.3, 0]), 0))).toEqual([]);
    expect(strip(r.read(pad([0, 0, -0.6, 0]), 1))).toEqual([{ input: 'rleft', pressure: 1 }]);
  });

  it('the page side gets the partial value as its axis', () => {
    const t = new PageTranslator({ leadFrames: 3 }, 'live');
    const out = t.push({ t: 0, input: 'rleft', pressure: 0.5, line: 1 });
    expect(out).toEqual([expect.objectContaining({ kind: 'axis', index: 2, value: -0.5 })]);
  });

  it('parses --sticks (xinput by default; digital the old on/off) and --brightness (max by default; off)', () => {
    expect(parseRunArgs(['--live', '--map', 'M51'])).toMatchObject({ sticks: 'xinput', brightness: 1 });
    expect(parseRunArgs(['--live', '--map', 'M51', '--sticks', 'digital', '--brightness', 'off'])).toMatchObject({ sticks: 'digital', brightness: null });
    expect(parseRunArgs(['--live', '--map', 'M51', '--brightness', '0.75'])).toMatchObject({ brightness: 0.75 });
    expect(() => parseRunArgs(['--live', '--map', 'M51', '--sticks', 'sdl'])).toThrow(/--sticks/);
    expect(() => parseRunArgs(['--live', '--map', 'M51', '--brightness', '2'])).toThrow(/--brightness/);
  });
});

describe("the page's brightness (the original's BRIGHTNESS pass, research 358; viewer brightness.ts restated)", () => {
  it('is 1 + 102/128 at the slider top, none at 0.5, 1 - 102/128 at the bottom', () => {
    expect(pageBrightnessFactor(1)).toBe(1 + 102 / 128);
    expect(pageBrightnessFactor(0.5)).toBe(1);
    expect(pageBrightnessFactor(0)).toBe(1 - 102 / 128);
  });

  it("lays the factor on the test room's #view as an !important style rule (the page's per-frame setBrightness clears an inline filter)", () => {
    const head: { id: string; textContent: string }[] = [];
    const doc = {
      getElementById: (id: string) => (id === 'view' ? {} : head.find((e) => e.id === id) ?? null),
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: (e: { id: string; textContent: string }) => { head.push(e); return e; } },
    };
    const run = (b: number, d: unknown = doc) => new Function('document', `return ${pageBrightnessExpression(b)}`)(d);
    expect(run(1)).toBe(true);
    expect(head).toEqual([{ id: 'eph-brightness', textContent: '#view { filter: brightness(1.796875) !important; }' }]);
    // cx-ephlive P2: 0.5 PINS factor 1 (an empty rule would let the page's own Options brightness show while record.json says 1)
    expect(run(0.5)).toBe(true);
    expect(head).toHaveLength(1);
    expect(head[0]!.textContent).toBe('#view { filter: brightness(1) !important; }');
    expect(run(1, { ...doc, getElementById: () => null })).toBe(false);
  });
});

describe('ephlive F2: what is said of replaying a live.script with analog sticks (padIni pressureKey refuses a partial push)', () => {
  const flat = HELP.replace(/\s+/g, ' ');
  it('the help names the refusal under xinput, not digital, and --live no longer promises a replay of every session', () => {
    expect(flat).not.toContain('(replay it with --script)');
    expect(flat).toMatch(/live\.script \(a --script replay of it is refused while it holds an analog stick push, --sticks xinput's; digital's replays\)/);
    const xin = flat.slice(flat.indexOf('--sticks <xinput|digital>'), flat.indexOf('digital -- each stick half'));
    expect(xin).toMatch(/live\.script then holds analog pressures a --script replay refuses \(never rounded\)/);
    expect(flat.slice(flat.indexOf('digital -- each stick half'), flat.indexOf('--brightness'))).not.toMatch(/refuses/);
  });

  it("the help names F4: the rule replaces the page's whole #view filter for the session", () => {
    expect(flat).toMatch(/replaces #view's whole CSS filter for the session/);
  });

  it("live.script's header says replayable only when every pressure is a prepared one", () => {
    const partial: ScriptEvent[] = [{ t: 0, input: 'rleft', pressure: 0.5, line: 1 }];
    expect(() => checkPrepared(partial)).toThrow();
    const analog = liveScriptText(partial, DEFAULT_CHORD);
    expect(analog.split('\n')[0]).toBe('# EPH live session: a person on one pad, recorded by the harness (not replayable with --script: it holds an analog stick push no [Pad1] key plays, never rounded).');
    expect(parseScript(analog).map(({ t, input, pressure }) => ({ t, input, pressure }))).toEqual([{ t: 0, input: 'rleft', pressure: 0.5 }]);
    const keys = liveScriptText([{ t: 0, input: 'rleft', pressure: 1, line: 1 }], DEFAULT_CHORD);
    expect(keys.split('\n')[0]).toBe('# EPH live session: a person on one pad, recorded by the harness (replay it with --script).');
  });

  it("live.ts's header and pageMap's live note no longer say every session replays", () => {
    expect(readFileSync(new URL('../eph/live.ts', import.meta.url), 'utf8')).not.toContain("player's session replays as an automated run.");
    expect(readFileSync(new URL('../eph/pageMap.ts', import.meta.url), 'utf8')).not.toContain('taken from its replayed live.script)');
  });
});
