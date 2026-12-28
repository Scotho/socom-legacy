// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { noInput, padInput, type Input } from '../src/gamepad';
import { playerLanes, type LaneParts } from '../src/matchLanes';
import { pressureDetector } from '../src/pressureDetect';
import { PRESSURE_PAD_ID } from '../src/pressurePad';
import { StanceButton, type StanceMode } from '../src/stanceButton';
import { SETUP_KEY, controllerStanceMode, defaultController, setControllerStanceMode, type ControllerConfig } from '../src/startupSettings';
import type { Stance } from '../src/walk';

/**
 * LATER 3598 (the owner, 2026-12-24: "With a pressure controller, combined works like the original's pressure-sensitive
 * triangle, on whichever button the player has assigned. They don't need to assign prone or crouch."): COMBINED on a
 * pressure pad is `FUN_00594cf0`'s press (D:L453331-453428; research 373 s1): 0.3 or more acts at once, under it when the
 * pressure first falls, from prone the light press crouches and the full one stands. A pad without pressure, and a button
 * without it, keep the timed hold. "By default it must play exactly like the original in both stance modes" (the same
 * day): so the match runs the original's stance machine there (SEPARATE's), with no pop and no pop window.
 */
type Btn = { pressed: boolean; value: number };
interface Pad { index: number; id: string; mapping: string; connected: boolean; axes: number[]; buttons: Btn[]; stanceCancelled?: boolean }
const pad = (): Pad => ({ index: 0, id: 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) });
const profileKey = (p: Pad): string => `${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const TRIANGLE = 3, R1 = 5, R3 = 11;

beforeEach(() => { localStorage.clear(); pressureDetector.clear(); });
afterEach(() => { localStorage.clear(); pressureDetector.clear(); });

/** The match's chain over one pad in COMBINED: the reader, the page's binds into the frame's input, the lanes on a stance that changes at once. */
function chain(c: Partial<ControllerConfig> = {}, button = TRIANGLE, mode: StanceMode = 'pop', id = pad().id, hz = 0) {
  const p = { ...pad(), id };
  const bindings = [...defaultController().bindings];
  if (button !== TRIANGLE) { bindings[bindings.indexOf(button)] = -1; bindings[TRIANGLE] = button; }
  localStorage.setItem(profileKey(p), JSON.stringify({ ...defaultController(), bindings, ...c }));
  setControllerStanceMode(mode);
  const input = new ControllerInput();
  input.waitForRest = false;
  input.releaseCrouch = true;
  let now = 0;
  if (hz) input.pressClock = () => now;                     // the match's: the press steps once a 30 Hz game frame
  let stance: Stance = 'stand', armed = false;
  const log: string[] = [];
  const go = (s: Stance): boolean => { stance = s; log.push(s); return true; };
  const l: LaneParts = {
    walk: {
      mode: () => 'walk', isDead: () => false, stance: () => stance, stanceIntent: () => stance, stanceMode: () => (input.stanceByPressure ? 'separate' : controllerStanceMode()),
      jump: () => { log.push('jump'); return true; }, crouch: () => go(stance === 'crouch' ? 'stand' : 'crouch'), setStance: go,
      pronePress: () => { armed = true; return go('prone'); }, disarmPop: () => { armed = false; },
      jumpPress: () => { log.push(armed ? 'pop' : 'jump'); armed = false; return true; },
    },
    firearm: { stepZoom: () => 1, switchFireMode: () => 'auto', viewLanes: () => {}, fire: { reload: () => true } },
    stanceButton: new StanceButton(), shoulder: () => {},
  };
  let before: Input = noInput();
  const src = { getGamepads: () => [p] };
  const frame = (v: number, o: { square?: boolean; cancelled?: boolean; pressed?: boolean } = {}): void => {
    if (hz) now += 1000 / hz;
    p.buttons[button] = { pressed: o.pressed ?? v > 0, value: v };
    p.buttons[2] = { pressed: !!o.square, value: o.square ? 1 : 0 };
    p.stanceCancelled = o.cancelled;
    const i = padInput(input.poll(src));
    if (input.crouch) i.crouch = true;
    if (input.prone) i.prone = true;
    playerLanes(l, before, i, 1 / 60, { walking: true, menu: false });
    before = i;
  };
  const run = (...vs: number[]): string[] => { for (const v of vs) frame(v); return log.splice(0); };
  return { frame, run, log, input, p };
}
const PRESSURE = { nativePressure: true };

describe('LATER 3598: COMBINED on a pressure pad is the original\'s press', () => {
  it('a full press goes prone on the frame it reaches 0.3, not after a hold, and once however long it is held', () => {
    const r = chain(PRESSURE);
    expect(r.run(0, 0, 0.2)).toEqual([]);
    expect(r.run(0.5)).toEqual(['prone']);
    expect(r.run(...Array<number>(60).fill(1), 0.4, 0, 0)).toEqual([]);
  });

  it('a light press crouches as it eases, however long it was held, and is never a prone', () => {
    const r = chain(PRESSURE);
    expect(r.run(0, 0, ...Array<number>(60).fill(0.2))).toEqual([]);
    expect(r.run(0, 0, 0)).toEqual(['crouch']);
  });

  it('prone, crouch, prone, crouch as fast as the press re-arms; from prone the full press stands', () => {
    const r = chain(PRESSURE);
    expect(r.run(0, 0, 0.8, 0, 0, 0.2, 0.1, 0, 0, 0.8, 0, 0, 0.2, 0.1, 0, 0)).toEqual(['prone', 'crouch', 'prone', 'crouch']);
    expect(r.run(0.8, 0, 0, 0.8, 0, 0)).toEqual(['prone', 'stand']);
  });

  // The pad's `pressed` says whether there is a press, as v0.4.45's COMBINED took it (an adaptation: the original's digital bit
  // only arms one, D4:L494269-494283); the pressure only which kind. Chromium sets it over 30 of 255, Firefox over 0.1.
  it('a touch the browser does not call pressed is no press, in either mode', () => {
    for (const mode of ['pop', 'separate'] as const) {
      const r = chain(mode === 'separate' ? { ...PRESSURE, prone: TRIANGLE, crouch: TRIANGLE } : PRESSURE, TRIANGLE, mode);
      for (const v of [0, 0, 0.09, 0.05, 0, 0]) r.frame(v, { pressed: false });
      expect(r.log, mode).toEqual([]);
      expect(r.run(0.12, 0.05, 0, 0), mode).toEqual(['crouch']);
    }
  });

  it('on the button the player assigned: R1 for the stance', () => {
    const r = chain(PRESSURE, R1);
    expect(r.run(0, 0, 0.8, 0, 0, 0.2, 0, 0)).toEqual(['prone', 'crouch']);
  });

  it('a button with no pressure on such a pad (R3) keeps the timed hold', () => {
    const r = chain(PRESSURE, R3);
    expect(r.run(0, 0, ...Array<number>(6).fill(1), 0, 0)).toEqual(['crouch']);
    expect(r.run(...Array<number>(40).fill(1), 0, 0)).toEqual(['prone']);
  });

  it('a pad without pressure keeps the timed hold', () => {
    const r = chain({ nativePressure: false });
    expect(r.run(0, 0, ...Array<number>(6).fill(1), 0, 0)).toEqual(['crouch']);
    expect(r.run(...Array<number>(40).fill(1), 0, 0)).toEqual(['prone']);
  });

  // The review of 1bf14771d3 (F1): the rule changed on the frame the button was let go, so this press was lost in
  // COMBINED, and in SEPARATE it was a tap and a light press, crouch and stand again.
  it.each([['COMBINED', 'pop', {}], ['SEPARATE, one button for both', 'separate', { prone: TRIANGLE, crouch: TRIANGLE }], ['SEPARATE, nothing bound', 'separate', {}]] as const)(
    '%s: the pad found to have pressure in the middle of a press: that press is one timed press, the next goes by pressure', (_name, mode, c) => {
      const r = chain(c, TRIANGLE, mode);
      expect(r.run(0, 0, 1, 0.6, 0.5, 0, 0, 0)).toEqual(['crouch']);
      expect(r.run(0.2, 0.8, 0, 0)).toEqual(['prone']);
      pressureDetector.clear();
      const held = chain(c, TRIANGLE, mode);
      expect(held.run(0, 0, 1, 0.6, ...Array<number>(40).fill(1), 0.5, 0, 0, 0)).toEqual(['prone']);
    });

  // The second review (R2): the button let go on a picture that steps no game frame left the press in the pressure reader,
  // which called it a light one at the next step: a tap's crouch, then stand again, off one press.
  it.each([['COMBINED', 'pop', {}], ['SEPARATE, one button for both', 'separate', { prone: TRIANGLE, crouch: TRIANGLE }]] as const)(
    '%s: on the match\'s clock too, at 60 and 144 pictures a second, wherever that first press begins and ends', (_name, mode, c) => {
      for (const hz of [60, 144]) for (let phase = 0; phase < Math.ceil(hz / 30); phase++) for (let n = 2; n < 2 + Math.ceil(hz / 30); n++) for (const first of [1, 0.03]) {
        pressureDetector.clear();
        const r = chain(c, TRIANGLE, mode, undefined, hz), rest = Array<number>(Math.ceil(hz / 6)).fill(0);
        const at = `${hz} a second, phase ${phase}, ${n} pictures, from ${first}`;
        r.run(...rest, ...Array<number>(phase).fill(0));
        expect(r.run(first, ...Array<number>(n).fill(0.2), ...rest), at).toEqual(['crouch']);
        expect(r.run(...Array<number>(Math.ceil(hz / 15)).fill(0.2), ...rest), `${at}: the next press, a light one`).toEqual(['stand']);
      }
    });

  it('a pad that drops out in a firm press and comes back with it held: no second press', () => {
    const r = chain(PRESSURE);
    expect(r.run(0, 0, 0.8, 0.8)).toEqual(['prone']);
    r.p.connected = false; r.frame(0.8); r.p.connected = true;
    expect(r.run(...Array<number>(60).fill(0.8), 0, 0)).toEqual([]);
    expect(r.run(0.2, 0, 0)).toEqual(['crouch']);
  });

  it('a DualShock 3 over WebHID: its very first press already goes by pressure when its first report is between off and full', () => {
    for (const mode of ['pop', 'separate'] as const) {
      const c = mode === 'separate' ? { prone: TRIANGLE, crouch: TRIANGLE } : {};
      expect(chain(c, TRIANGLE, mode, PRESSURE_PAD_ID).run(0, 0, 0.1, 0.2, 0, 0), mode).toEqual(['crouch']);
      expect(chain(c, TRIANGLE, mode, PRESSURE_PAD_ID).run(0, 0, 0.2, 0.8), mode).toEqual(['prone']);
    }
  });

  // A worn button rests at 1 or 2 of 255. Whether it is down is the pad's `pressed`, so its rest, whatever it is or becomes, is
  // no press and hides none; nothing is remembered of it.
  const MODES = [['COMBINED', 'pop', {}], ['SEPARATE', 'separate', { prone: TRIANGLE, crouch: TRIANGLE }]] as const;
  const PADS = [['the WebHID DualShock 3', PRESSURE_PAD_ID], ['a listed pad', pad().id]] as const;
  for (const [name, mode, c] of MODES) for (const [padName, id] of PADS) {
    const start = () => {
      pressureDetector.clear();
      const r = chain({ ...PRESSURE, ...c }, TRIANGLE, mode, id);
      const at = (v: number, pressed: boolean, n = 4): void => { for (let i = 0; i < n; i++) r.frame(v, { pressed }); };
      const took = (): string[] => r.log.splice(0);
      return { r, at, took };
    };
    it(`${name}, ${padName}: resting at 0, 1 or 2 of 255, every press counts and the rest is none`, () => {
      for (const rest of [0, 1 / 255, 2 / 255]) {
        const { at, took } = start(), label = `rests at ${rest * 255}`;
        at(rest, false, 8);
        for (const v of [2, 1, 2, 0, 1, 0, 0, 1]) at(v / 255, false, 1);               // the rest's own flicker, 0 now and then
        expect(took(), label).toEqual([]);
        at(0.2, true); at(0.05, false, 1); at(rest, false);
        at(0.8, true); at(0.35, false, 1); at(rest, false);                            // let go, the pressure still falling
        at(0.2, true); at(rest, false);
        expect(took(), label).toEqual(['crouch', 'prone', 'crouch']);
      }
    });
    it(`${name}, ${padName}: a button that begins to rest at 1 during the evening, and one that touches 0 by chance before its second press`, () => {
      const a = start();
      a.at(0, false); a.at(0.8, true); a.at(0, false); a.at(0.2, true); a.at(1 / 255, false, 8);
      expect(a.took()).toEqual(['prone', 'crouch']);
      a.at(0.8, true); a.at(1 / 255, false); a.at(0.2, true); a.at(2 / 255, false);
      expect(a.took()).toEqual(['prone', 'crouch']);
      const b = start();
      b.at(1 / 255, false, 8); b.at(0.2, true); b.at(1 / 255, false, 2); b.at(0, false, 1); b.at(1 / 255, false, 8);
      b.at(0.8, true); b.at(1 / 255, false); b.at(0.2, true); b.at(1 / 255, false);
      expect(b.took()).toEqual(['crouch', 'prone', 'crouch']);
    });
    it(`${name}, ${padName}: first seen in the middle of a press, then two quick presses with no 0 read between them`, () => {
      const { at, took } = start();
      at(0.1, false, 2); at(0.05, false, 1); at(1 / 255, false, 3);                   // a browser may show a pad only in a press
      at(0.8, true, 2); at(3 / 255, false, 3); at(0.2, true, 2); at(3 / 255, false, 3); at(0.8, true, 2); at(0, false, 3);
      expect(took()).toEqual(['prone', 'crouch', 'prone']);
    });
    it(`${name}, ${padName}: a second pad of the same model at the same place starts from nothing`, () => {
      const worn = start();
      worn.at(1 / 255, false, 8); worn.at(0.8, true); worn.at(1 / 255, false); worn.at(0.8, true); worn.at(1 / 255, false);
      expect(worn.took()).toEqual(['prone', 'stand']);
      const r = worn.r;
      r.p.connected = false; r.frame(0); r.p.connected = true;
      expect(r.run(0, 0, 0.2, 0.1, 0, 0, 0.8, 0, 0)).toEqual(['crouch', 'prone']);
    });
  }
  it('the mode changed and the stance moved to another button in the middle of a session: the new one plays from its first press', () => {
    for (const id of [PRESSURE_PAD_ID, pad().id]) {
      const r = chain(PRESSURE, TRIANGLE, 'pop', id);
      expect(r.run(0, 0, 0.8, 0, 0)).toEqual(['prone']);
      setControllerStanceMode('separate');
      expect(r.run(0.2, 0.1, 0, 0, 0.8, 0, 0)).toEqual(['crouch', 'prone']);
      const bindings = [...defaultController().bindings]; bindings[bindings.indexOf(R1)] = -1; bindings[TRIANGLE] = R1;
      localStorage.setItem(profileKey(r.p), JSON.stringify({ ...defaultController(), bindings, ...PRESSURE }));
      setControllerStanceMode('pop');
      const press = (v: number): void => { r.p.buttons[R1] = { pressed: v > 0, value: v }; r.frame(0); };
      for (const v of [0, 0, 0.2, 0.1, 0, 0, 0.8, 0, 0]) press(v);
      expect(r.log.splice(0)).toEqual(['crouch', 'prone']);
    }
  });

  it('a pad of another layout read after a pressure pad does not inherit its rule', () => {
    const r = chain(PRESSURE);
    r.run(0, 0, 0.2, 0, 0);
    expect(r.input.stanceByPressure).toBe(true);
    r.p.mapping = ''; r.frame(0);
    expect(r.input.stanceByPressure).toBe(false);
  });

  it('the jump press inside the drop is the native jump, as in the original: no pop, whatever the mode', () => {
    for (const mode of ['pop', 'separate'] as const) {
      const r = chain(PRESSURE, TRIANGLE, mode);
      expect(r.run(0, 0, 0.35, 0.45, 0.7, 1), mode).toEqual(['prone']);
      r.frame(1, { square: true });
      expect(r.log.splice(0), mode).toEqual(['jump']);
    }
    const d = chain({ nativePressure: false });              // without pressure COMBINED keeps its pop (OT.R76)
    expect(d.run(0, 0, ...Array<number>(40).fill(1))).toEqual(['prone']);
    d.frame(1, { square: true });
    expect(d.log).toEqual(['pop']);
  });

  it('a cancelled frame drops the press undecided; the next one counts after a rest', () => {
    const r = chain(PRESSURE);
    r.run(0, 0, 0.2);
    r.frame(0, { cancelled: true });
    expect(r.run(0.2, 0, 0)).toEqual([]);
    expect(r.run(0.8, 0)).toEqual(['prone']);
  });
});

describe('LATER 3598: a pad that only ever sends off and full never loses crouch or prone', () => {
  const tap = [0, 0, ...Array<number>(6).fill(1), 0, 0], hold = [...Array<number>(40).fill(1), 0, 0];
  const both = { prone: TRIANGLE, crouch: TRIANGLE };
  it.each([
    ['COMBINED', 'pop', {}], ['COMBINED, the profile says pressure', 'pop', PRESSURE],
    ['SEPARATE with nothing bound', 'separate', {}], ['SEPARATE with nothing bound, the profile says pressure', 'separate', PRESSURE],
    ['SEPARATE as a pressure pad left it: one button for both', 'separate', both], ['the same, the profile says pressure', 'separate', { ...both, ...PRESSURE }],
    ['the same, the profile says none', 'separate', { ...both, nativePressure: false }],
  ] as const)('%s: a tap crouches, a hold goes prone', (_name, mode, c) => {
    const r = chain(c, TRIANGLE, mode);
    expect(r.run(...tap)).toEqual(['crouch']);
    expect(r.run(...hold)).toEqual(['prone']);
    expect(r.run(...tap)).toEqual([mode === 'pop' ? 'stand' : 'crouch']);
  });
});

describe('LATER 3598: SEPARATE on a pressure pad, held against FUN_00594cf0 (D:L453331-453428)', () => {
  const sep = (c: Partial<ControllerConfig> = { prone: TRIANGLE, crouch: TRIANGLE }) => chain({ ...PRESSURE, ...c }, TRIANGLE, 'separate');
  it('the light press acts on the frame it is decided (D:L453343-453369), not a frame later', () => {
    const r = sep();
    expect(r.run(0, 0, 0.1, 0.2)).toEqual([]);
    expect(r.run(0.15)).toEqual(['crouch']);
  });
  it('exactly 0.3 is the full press, and just under it the light one (D:L453339, D:L453351)', () => {
    expect(sep().run(0, 0, 0.3)).toEqual(['prone']);
    expect(sep().run(0, 0, 0.299, 0.2)).toEqual(['crouch']);
  });
  it('the light press: stand to crouch, crouch to stand, prone to crouch (D:L453362-453369)', () => {
    expect(sep().run(0, 0, 0.2, 0, 0, 0.2, 0, 0, 0.8, 0, 0, 0.2, 0, 0)).toEqual(['crouch', 'stand', 'prone', 'crouch']);
  });
  it('the full press: stand and crouch to prone, prone to stand (D:L453416-453425)', () => {
    expect(sep().run(0, 0, 0.8, 0, 0, 0.8, 0, 0, 0.2, 0, 0, 0.8, 0, 0)).toEqual(['prone', 'stand', 'crouch', 'prone']);
  });
  it('the press re-arms after one idle frame past the release, not on the release (D:L453332-453333)', () => {
    expect(sep().run(0, 0, 0.8, 0, 0.8, 0)).toEqual(['prone']);
    expect(sep().run(0, 0, 0.8, 0, 0, 0.8, 0)).toEqual(['prone', 'stand']);
  });
  it('with no Prone bound, Triangle is read the same way', () => {
    expect(sep({}).run(0, 0, 0.8, 0, 0, 0.2, 0, 0)).toEqual(['prone', 'crouch']);
  });
});
