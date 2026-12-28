import { describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE } from '@s2u/scene';
import { pickContext } from '../src/actionContext';
import { actionInputs, ActionWiring } from '../src/actionWiring';
import { FireCore } from '../src/fireCore';
import { noInput, type Input } from '../src/gamepad';
import { PrototypeCombatInput } from '../src/xboxPrototype/combatInput';

describe('prototype combat browser input boundary', () => {
  const setup = () => {
    const actions = { trigger: vi.fn(), reload: vi.fn(), select: vi.fn(), stepZoom: vi.fn(), switchFireMode: vi.fn() };
    return { actions, input: new PrototypeCombatInput(actions) };
  };
  it('releases on a gate and requires the held pad to be released before another shot', () => {
    const { input, actions } = setup();
    input.frame({ ...noInput(), fire: true }, true);
    input.frame({ ...noInput(), fire: true }, false);
    input.frame({ ...noInput(), fire: true }, true);
    expect(actions.trigger.mock.calls).toEqual([[true], [false]]);
    input.frame(noInput(), true);
    input.frame({ ...noInput(), fire: true }, true);
    expect(actions.trigger.mock.calls).toEqual([[true], [false], [true]]);
  });
  it('merges mouse and pad without releasing another held source', () => {
    const { input, actions } = setup();
    input.pointer(true, true);
    input.frame({ ...noInput(), fire: true }, true);
    input.pointer(false, true);
    expect(actions.trigger.mock.calls).toEqual([[true]]);
    input.frame(noInput(), true);
    expect(actions.trigger.mock.calls).toEqual([[true], [false]]);
  });
  it('does not run reload or select behind a gate, or repeat a held pad press', () => {
    const { input, actions } = setup();
    expect(input.key('KeyR', false)).toBe(false);
    input.frame({ ...noInput(), reload: true, swap2: true }, false);
    input.frame({ ...noInput(), reload: true, swap2: true }, true);
    expect(actions.reload).not.toHaveBeenCalled(); expect(actions.select).not.toHaveBeenCalled();
    input.frame(noInput(), true);
    input.frame({ ...noInput(), reload: true, swap2: true }, true);
    expect(actions.reload).toHaveBeenCalledTimes(1); expect(actions.select).toHaveBeenCalledWith('pistol');
    expect(input.key('Digit3', true)).toBe(false);
  });
  it('keeps zoom, reload and shoulders held through a lost poll disarmed until physical release', () => {
    const { input, actions } = setup();
    const held = { ...noInput(), zoom: true, reload: true, swap1: true };
    input.frame(held, true, 0.02);
    expect(actions.stepZoom).toHaveBeenCalledTimes(1);
    input.frame(noInput(), false, 0.02); // unfocused poll does not report the physical hold
    input.frame(held, true, 0.02);
    expect(actions.stepZoom).toHaveBeenCalledTimes(1); expect(actions.reload).toHaveBeenCalledTimes(1);
    expect(actions.select).toHaveBeenCalledTimes(1);
    input.frame(noInput(), true, 0.02); input.frame(held, true, 0.02);
    expect(actions.stepZoom).toHaveBeenCalledTimes(2);
  });
  it('uses the shared default fire-mode double-tap consumer and direct keyboard B adaptation', () => {
    const { input, actions } = setup(), down = { ...noInput(), fireMode: true };
    input.frame(down, true, 0.02); input.frame(noInput(), true, 0.02);
    expect(actions.switchFireMode).not.toHaveBeenCalled();
    input.frame(down, true, 0.02); expect(actions.switchFireMode).toHaveBeenCalledTimes(1);
    input.frame(noInput(), false, 0.02); input.frame(down, true, 1);
    expect(actions.switchFireMode).toHaveBeenCalledTimes(1);
    input.frame(noInput(), true, 0.02); input.frame(down, true, 0.02);
    expect(actions.switchFireMode).toHaveBeenCalledTimes(1); // The gated hold was not a first tap.
    expect(input.key('KeyB', false)).toBe(false); expect(input.key('KeyB', true)).toBe(true);
    expect(actions.switchFireMode).toHaveBeenCalledTimes(2);
  });
  it('does not treat missing controller polls as physical releases while the canvas stays focused', () => {
    const { input, actions } = setup(), held = { ...noInput(), fire: true, zoom: true };
    input.frame(held, true, 0.02, true); input.suspend();
    input.frame(noInput(), true, 0.02, false); input.frame(noInput(), true, 0.02, false);
    input.frame(held, true, 0.02, true);
    expect(actions.trigger.mock.calls).toEqual([[true], [false]]); expect(actions.stepZoom).toHaveBeenCalledTimes(1);
    input.frame(noInput(), true, 0.02, true); input.frame(held, true, 0.02, true);
    expect(actions.trigger.mock.calls).toEqual([[true], [false], [true]]); expect(actions.stepZoom).toHaveBeenCalledTimes(2);
  });
  // OT.R210 (2), "Use wins" (a browser adaptation): COD Modern's one reload/use press is the use alone while one is
  // offered, as the standard page's `../src/matchLanes` `playerLanes` (`LaneParts.useOffered`, test/matchLanes.test.ts).
  describe("COD Modern reload/use on one button: use wins (OT.R210 (2))", () => {
    const rig = (offered: () => boolean, withOffer = true) => {
      const actions = { trigger: vi.fn(), reload: vi.fn(), select: vi.fn(), stepZoom: vi.fn(), switchFireMode: vi.fn(),
        ...(withOffer ? { useOffered: vi.fn(offered) } : {}) };
      return { actions, input: new PrototypeCombatInput(actions) };
    };
    const paired = { ...noInput(), action: true, reload: true, pairedReload: true };
    it("an action on offer: the press is the use alone, no reload", () => {
      const { input, actions } = rig(() => true);
      input.frame(paired, true); input.frame(paired, true); input.frame(noInput(), true);
      expect(actions.reload).not.toHaveBeenCalled();
    });
    it("nothing on offer: the press reloads, once", () => {
      const { input, actions } = rig(() => false);
      input.frame(paired, true); input.frame(paired, true); input.frame(noInput(), true);
      expect(actions.reload).toHaveBeenCalledTimes(1);
    });
    it("no offer reader (absent): the paired press reloads as before", () => {
      const { input, actions } = rig(() => true, false);
      input.frame(paired, true); expect(actions.reload).toHaveBeenCalledTimes(1);
    });
    it("separate buttons (an original layout): Reload reloads even with an action on offer", () => {
      const { input, actions } = rig(() => true);
      input.frame({ ...noInput(), reload: true }, true); input.frame(noInput(), true);
      expect(actions.reload).toHaveBeenCalledTimes(1);
      input.frame({ ...noInput(), action: true, reload: true }, true); input.frame(noInput(), true);   // two buttons, one frame
      expect(actions.reload).toHaveBeenCalledTimes(2);
      input.frame({ ...noInput(), action: true }, true); input.frame(noInput(), true);                // the use's own button
      expect(actions.reload).toHaveBeenCalledTimes(2);
    });
    it("the edge is the press: a hold across the offer coming or going fires no late reload on the release", () => {
      let offered = false;
      const { input, actions } = rig(() => offered);
      input.frame(paired, true); expect(actions.reload).toHaveBeenCalledTimes(1);   // nothing on offer at the press: the reload
      offered = true; input.frame(paired, true); input.frame(paired, true); input.frame(noInput(), true);
      expect(actions.reload).toHaveBeenCalledTimes(1);
      input.frame(paired, true); expect(actions.reload).toHaveBeenCalledTimes(1);   // on offer at the press: the use alone
      offered = false; input.frame(paired, true); input.frame(paired, true); input.frame(noInput(), true);
      expect(actions.reload).toHaveBeenCalledTimes(1);
    });
  });
});

describe('paired reload/use with a pickup and a spent magazine', () => {
  const paired = { ...noInput(), action: true, reload: true, pairedReload: true };
  const rig = (initialOffer = true) => {
    const fire = new FireCore({ grid: () => null, aim: () => null }, HELD_RIFLE);
    fire.takeWeapon(HELD_RIFLE, [1, HELD_RIFLE.magazine]);
    let offered = initialOffer, actionWasDown = false;
    // The same reload predicate WalkMode.actionGateShut reads; use the real
    // firearm and shared action lifecycle so starting Reload can lose the claim.
    const pick = () => pickContext(actionInputs({ canAct: () => true, mounted: () => false, locked: () => false,
      door: () => false, switch: () => false, bombPrompt: () => null, c4: () => false, turret: () => false,
      traversal: () => false, pickup: () => offered, gateShut: () => fire.reloadLocked() }));
    const pickup = vi.fn(() => true), reload = vi.fn(() => { fire.reload(); });
    const wiring = new ActionWiring({ pick, cancel() {}, fire: { pickup,
      door: () => false, switch: () => false, bombDrop: () => false, c4: () => false, turret: () => false } });
    const actions = { trigger() {}, select() {}, reload, useOffered: () => pick() !== null };
    const input = new PrototypeCombatInput(actions);
    const frame = (next: Input) => {
      // walkingRuntime runs objectives.input before inputCombat.frame.
      if (next.action && !actionWasDown) wiring.press();
      else if (!next.action && actionWasDown) wiring.release();
      wiring.hold(1 / 60); input.frame(next, true, 1 / 60); wiring.endFrame(); actionWasDown = next.action;
    };
    return { frame, input, fire, pickup, reload, offer: (value: boolean) => { offered = value; } };
  };

  it('keeps the offered pickup alive through the paired press and claims it once on release', () => {
    const h = rig();
    try {
      h.frame(paired); h.frame(paired); expect(h.pickup).not.toHaveBeenCalled();
      h.frame(noInput());
      expect(h.pickup).toHaveBeenCalledOnce(); expect(h.reload).not.toHaveBeenCalled();
      expect(h.fire.reloadLocked()).toBe(false); expect(h.fire.state().magazine.rounds).toBe(1);
    } finally { h.fire.dispose(); }
  });

  it('reloads once on the paired press when there is no action to use', () => {
    const h = rig(false);
    try {
      h.frame(paired); h.frame(paired); h.frame(noInput());
      expect(h.reload).toHaveBeenCalledOnce(); expect(h.fire.reloadLocked()).toBe(true);
      expect(h.pickup).not.toHaveBeenCalled();
    } finally { h.fire.dispose(); }
  });

  it('does not turn a disappearing offer into a delayed reload, but a fresh press without an offer reloads', () => {
    const h = rig();
    try {
      h.frame(paired); h.offer(false); h.frame(paired); h.frame(noInput());
      expect(h.reload).not.toHaveBeenCalled(); expect(h.pickup).not.toHaveBeenCalled();
      h.frame(paired); expect(h.reload).toHaveBeenCalledOnce();
    } finally { h.fire.dispose(); }
  });

  it.each(['pad', 'keyboard'] as const)('keeps separate %s reload available even when a pickup is offered', source => {
    const h = rig();
    try {
      if (source === 'pad') h.frame({ ...noInput(), reload: true }); else h.input.key('KeyR', true);
      expect(h.reload).toHaveBeenCalledOnce(); expect(h.fire.reloadLocked()).toBe(true);
      expect(h.pickup).not.toHaveBeenCalled();
    } finally { h.fire.dispose(); }
  });
});
