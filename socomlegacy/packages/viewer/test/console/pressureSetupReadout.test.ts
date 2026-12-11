// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME_FRAME_DT } from '@s2u/scene';
import { StancePress } from '../../src/controllerInput';
import { pressureSetupLive, pressureSetupTick, resetPressureSetupReadout } from '../../src/console/render/pressureSetup';
import { pressurePad, type PressureLinkStatus } from '../../src/pressurePad';
import type { PadLike } from '../../src/gamepad';

/**
 * DS3-SXS UI review F4 (OT.R177's readout): the Test step's "Last press" steps its `StancePress` on the match's game frame
 * -- `GAME_FRAME_DT` through the same `GameFrameAccumulator` `ControllerInput.pressSteps` uses -- not once per reader
 * frame; it is forgotten when the pad disconnects and when the screen is opened again. Synthetic frames only.
 */
let tri = 0;
let status: PressureLinkStatus = 'pressure';
const frame = (): PadLike => ({ id: 'x', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 3 && tri > 0, value: i === 3 ? tri : 0 })) });
function rig() {
  vi.spyOn(pressurePad, 'status').mockImplementation(() => status);
  vi.spyOn(pressurePad, 'mode').mockReturnValue('sxs');
  vi.spyOn(pressurePad, 'peek').mockImplementation(() => (status === 'none' ? null : frame()));
  resetPressureSetupReadout();
}
afterEach(() => { vi.restoreAllMocks(); status = 'pressure'; tri = 0; resetPressureSetupReadout(); });
const last = (): string | null => pressureSetupLive({}).lastPress;

describe('the readout steps on the game frame', () => {
  it('one second of 60 Hz page frames is thirty presses\' steps, not sixty', () => {
    rig();
    const step = vi.spyOn(StancePress.prototype, 'step');
    let now = 1000;
    for (let i = 0; i < 60; i++) pressureSetupTick(now += 1000 / 60);
    expect(step.mock.calls.length).toBeGreaterThanOrEqual(29);
    expect(step.mock.calls.length).toBeLessThanOrEqual(31);
    expect(Math.round(1 / GAME_FRAME_DT)).toBe(30);
  });
  it('two ticks inside one game frame step once (a draw that reads it again steps nothing)', () => {
    rig();
    const step = vi.spyOn(StancePress.prototype, 'step');
    pressureSetupTick(1000);
    const after = step.mock.calls.length;
    pressureSetupTick(1000 + 5);
    pressureSetupLive({});
    expect(step.mock.calls.length).toBe(after);
  });
  it('a quick light press read on the game frame says Crouch (light)', () => {
    rig();
    let now = 1000;
    for (const v of [0, 0, 0, 0.1, 0.2, 0.1, 0, 0, 0]) { tri = v; pressureSetupTick(now += GAME_FRAME_DT * 1000); }
    expect(last()).toBe('light');
  });
});

describe('the readout\'s resets', () => {
  it('the pad disconnecting forgets the last press', () => {
    rig();
    let now = 1000;
    for (const v of [0, 0, 0.5, 0.8, 0.5, 0, 0]) { tri = v; pressureSetupTick(now += GAME_FRAME_DT * 1000); }
    expect(last()).toBe('full');
    status = 'none';
    pressureSetupTick(now += GAME_FRAME_DT * 1000);
    expect(last()).toBeNull();
  });
  it('resetPressureSetupReadout (the screen opened again) forgets it too', () => {
    rig();
    let now = 1000;
    for (const v of [0, 0, 0.1, 0.2, 0.1, 0, 0]) { tri = v; pressureSetupTick(now += GAME_FRAME_DT * 1000); }
    expect(last()).toBe('light');
    resetPressureSetupReadout();
    expect(last()).toBeNull();
  });
});
