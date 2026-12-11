// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_PAD_BINDS, FEATURE_BINDS_KEY, PAGE_FEATURES, featureKeys, profileKeys, storedFeatureBinds, type PadBinds } from '../src/padExtras';
import { FEATURE_BIND_BASE, PadBinding } from '../src/padBinding';
import { ScoreboardKeys } from '../src/scoreboardKeys';
import { boundKeys } from '../src/controllerInput';
import { readPreference } from '../src/startupSettings';

/**
 * The fresh review of the pad batch (e8dcf57e84), SF-2 (product track; a browser adaptation, OT.R28 / OT.R169; MISSION
 * OT.R192): the Damage report's default D yields (`DAMAGE_REPORT_DEFAULT_YIELDS_ADAPTATION`) to a D held in the chosen pad
 * profile's KEY slots -- an action's primary key or its second slot -- not only to one in another page feature's slot.
 * Button mapping then shows the row unbound (`PadBinding.features()`), and with the board held D does not flip the panel
 * (`ScoreboardKeys`, whose report key the match's pad reader's profile keys reach as data, `profileKeys`).
 */
const pad = (id = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)') => ({
  index: 0, id, connected: true, mapping: 'standard',
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
});
const withKey = (code: string, slot: 'primary' | 'second', action = 2): PadBinds => ({
  ...EMPTY_PAD_BINDS,
  primaryKeys: EMPTY_PAD_BINDS.primaryKeys.map((k, i) => (slot === 'primary' && i === action ? { kind: 'key', code } : k)),
  second: EMPTY_PAD_BINDS.second.map((k, i) => (slot === 'second' && i === action ? { kind: 'key', code } : k)),
});
function machine(b?: PadBinds): PadBinding {
  const p = pad();
  const m = new PadBinding({ pads: { getGamepads: () => [p] }, now: () => 5000, holdMs: 0 });
  m.frame(5000);
  if (b) m.input.saveBinds(b);
  m.frame(5016);
  return m;
}
const key = (type: 'keydown' | 'keyup', code: string): KeyboardEvent => new KeyboardEvent(type, { code, bubbles: true });

// `profileKeys` is module state the pad reader writes: reset around each test (guarded, so a build without it fails the asserts, not the hook).
const resetProfileKeys = (): void => { if (profileKeys as typeof profileKeys | undefined) profileKeys.codes = []; };
beforeEach(() => { localStorage.clear(); resetProfileKeys(); });
afterEach(() => { localStorage.clear(); resetProfileKeys(); });

describe('SF-2: D held in the pad profile\'s key slots', () => {
  for (const slot of ['primary', 'second'] as const) {
    it(`D on an action's ${slot} key slot: Button mapping reads the Damage report row unbound`, () => {
      const m = machine(withKey('KeyD', slot));
      expect(m.features().damageReport).toEqual([null, null]);
      expect(m.slotTrigger(FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === 'damageReport'), 0)).toBeNull();
    });
  }

  it('with no D in the profile the default D stands; another key there changes nothing', () => {
    expect(machine().features().damageReport).toEqual([{ kind: 'key', code: 'KeyD' }, null]);
    expect(machine(withKey('KeyF', 'primary')).features().damageReport).toEqual([{ kind: 'key', code: 'KeyD' }, null]);
  });

  it('the profile read by the pad reader reaches the stored binds\' readers as data: the report key unbound', () => {
    machine(withKey('KeyD', 'primary'));
    expect(featureKeys(storedFeatureBinds(), 'damageReport')).toEqual([]);
    localStorage.clear();                                               // the profile's binds gone
    machine();
    expect(featureKeys(storedFeatureBinds(), 'damageReport')).toEqual([{ kind: 'key', code: 'KeyD' }]);
  });

  it('with the board held, D in the profile does not flip the panel; without it, D does', () => {
    const run = (): boolean => {
      const target = new EventTarget();
      const s = new ScoreboardKeys(() => true);
      s.bindKey(target);
      target.dispatchEvent(key('keydown', 'Tab'));
      target.dispatchEvent(key('keydown', 'KeyD'));
      const report = s.hold().report;
      s.unbindKey();
      return report;
    };
    machine(withKey('KeyD', 'second', 5));
    expect(run(), 'D is the action\'s key: no report').toBe(false);
    localStorage.clear();                                               // the profile's binds gone
    machine();
    expect(run(), 'D is the default').toBe(true);
  });
});

/**
 * The delta review of aa57ac6f9b, S2 (product track; a browser adaptation): the yield is a view, never written. Binding
 * another page feature's row writes that row only -- the others as stored, an absent row left absent -- so the damage
 * report's default D comes back once the profile no longer holds D.
 */
describe('S2a: the yield is never frozen into the record', () => {
  it('D on an action\'s key slot, Streamer mode bound, D taken off the action: Damage report reads D again; no damageReport stored', () => {
    const m = machine(withKey('KeyD', 'primary'));
    expect(m.features().damageReport, 'yielded').toEqual([null, null]);
    const streamer = FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === 'streamer');
    expect(m.listen(streamer, 1)).toBe(true);
    boundKeys.capture!(key('keydown', 'KeyM'));
    expect(m.features().streamer[1]).toEqual({ kind: 'key', code: 'KeyM' });
    const slots = (JSON.parse(readPreference(FEATURE_BINDS_KEY)!) as { slots: Record<string, unknown> }).slots;
    expect(slots, 'only the row set').not.toHaveProperty('damageReport');
    m.input.saveBinds(EMPTY_PAD_BINDS);                                 // D taken off the action
    expect(m.features().damageReport, 'the default back').toEqual([{ kind: 'key', code: 'KeyD' }, null]);
  });
});

/**
 * The delta review of aa57ac6f9b, S2 (stale): the profile's key codes handed to the stored binds' readers are the chosen
 * pad's only while one is chosen -- a pad lost, they are emptied, so the damage report's default D is back.
 */
describe('S2b: the profile\'s key codes go with the pad', () => {
  it('a pad whose profile holds D disconnects: the D default is back', () => {
    let list = [pad()];
    const m = new PadBinding({ pads: { getGamepads: () => list }, now: () => 5000, holdMs: 0 });
    m.frame(5000);
    m.input.saveBinds(withKey('KeyD', 'primary'));
    m.frame(5016);
    expect(featureKeys(storedFeatureBinds(), 'damageReport'), 'yielded while the pad is chosen').toEqual([]);
    list = [];
    m.frame(5032);
    expect(m.input.raw).toBeNull();
    expect(profileKeys.codes).toEqual([]);
    expect(featureKeys(storedFeatureBinds(), 'damageReport'), 'the default back').toEqual([{ kind: 'key', code: 'KeyD' }]);
  });
});
