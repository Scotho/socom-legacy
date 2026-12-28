import { expect, it } from 'vitest';
import { HudState } from '../src/hudState';
import { BAKED_LOADOUT } from '../src/loadout';
import { walkingHud } from '../src/xboxPrototype/walkingHud';
import type { WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import type { PlaySnapshot } from '../src/mover';
import type { ServerEvent } from '../src/net/protocol';
import { slotRecord } from '../src/loadout';
import type { FireState } from '../src/fireCore';
import { THREAT_ALPHA_SCALE_READING } from '../src/reticle';
import { THREAT_BITMAP, ThreatLay } from '../src/xboxPrototype/reticleFrame';

class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 } }; }
}
const snapshot = { yaw: 0, stance: 'stand', feet: [0, 0, 0] } as PlaySnapshot;
function setup() {
  const hud = new TestHud(), panel = walkingHud(hud, { arsenal: null } as unknown as WalkingMap, () => 7, () => BAKED_LOADOUT);
  panel.event({ type: 'welcome', name: 'PLAYER' } as ServerEvent, 0);
  panel.event({ type: 'spawn', id: 7 } as ServerEvent, 0);
  panel.event({ type: 'roundStart', seconds: 360 } as ServerEvent, 0);
  const frame = (now: number) => { panel.frame(snapshot, now, false); hud.layoutFrame({ width: 640, height: 448 }, 0); return panel.report(); };
  return { panel, frame };
}

it('subtracts a hostage penalty from the existing deadline, preserving elapsed time', () => {
  const { panel, frame } = setup();
  expect(frame(120000).timer).toBe(240);
  panel.event({ type: 'roundTime', seconds: 300 }, 120000);
  expect(frame(120000).timer).toBe(180);
});

it("PLANT-CLOCK: tells the round's seconds left, unrounded, for the bomb's plant; null with no running clock", () => {
  const { panel } = setup();
  expect(panel.timeLeft(359_100)).toBeCloseTo(0.9, 9);
  expect(panel.timeLeft(400_000)).toBe(0);
  panel.event({ type: 'roundOver' } as ServerEvent, 400_000);
  expect(panel.timeLeft(400_000)).toBeNull();
});

it('does not show ammunition for a resumed combat seat whose current magazine is unknown', () => {
  const { panel, frame } = setup();
  panel.event({ type: 'resume', id: 7, weapon: 1, rounds: [[2, 30], [1, 12]], health: [100, 100, 100, 100, 100, 100], armour: [] } as unknown as ServerEvent, 1000);
  expect(frame(1000).visible).toBe(false);
});

it('feeds actual firearm state through shots, reloads, and switching instead of the spawn magazine', () => {
  const { panel, frame } = setup();
  const record = slotRecord(null, BAKED_LOADOUT, 1);
  const state = { magazine: { rounds: 4, capacity: 12, spare: 2, reloading: true } } as FireState;
  panel.combat({ weapon: 1, record, state, mode: 1 });
  expect(frame(1000)).toMatchObject({ rounds: 4, capacity: 12 });
  state.magazine.rounds = 12;
  state.magazine.reloading = false;
  panel.combat({ weapon: 1, record, state, mode: 1 });
  expect(frame(2000).rounds).toBe(12);
});

it.each([
  { type: 'kill', victim: 7 } as ServerEvent,
  { type: 'deadAtLoad', id: 7 } as ServerEvent,
  { type: 'abandoned' } as ServerEvent,
])('hides the incomplete walking presentation after $type until a new spawn', event => {
  const { panel, frame } = setup();
  expect(frame(0).visible).toBe(true);
  panel.event(event, 1000);
  expect(frame(1000).visible).toBe(false);
  panel.event({ type: 'spawn', id: 7 } as ServerEvent, 2000);
  panel.event({ type: 'roundStart', seconds: 360 } as ServerEvent, 2000);
  expect(frame(2000).visible).toBe(true);
  expect(frame(2000).health).toBe(1);
});

it('HUD-ROUND-SCORE (OT.R237 (3)): the in-round score by this browser\'s setting, in a match of more than one round only', () => {
  const told = (setting: boolean | undefined, rules: 'classic' | 'respawn', rounds: number) => {
    const hud = new TestHud(), panel = walkingHud(hud, { arsenal: null } as unknown as WalkingMap, () => 7, () => BAKED_LOADOUT, setting);
    panel.event({ type: 'welcome', name: 'PLAYER', rules, rounds } as ServerEvent, 0);
    panel.event({ type: 'roundStart', seconds: 360, rounds } as ServerEvent, 0);
    return hud.state().model.roundScore;
  };
  expect(told(true, 'classic', 11)).toBe(true);
  expect([told(true, 'classic', 1), told(true, 'respawn', 1), told(false, 'classic', 11), told(undefined, 'classic', 11)]).toEqual([false, false, false, false]);
});

// Review F3 (#1043): the full page's marks' gate is the reticle's but the death (`../src/matchFirearm` `showReticle`:
// `reticleShown({ ..., dead: false, ... })`, THREAT_DEAD_FADE_READING, research 321) -- a local kill hides quads 0-3 only
// and 4-7 fade on. The fork's gate (`threatShown`, what the runtime hands `ThreatLay`) must stay open across that death,
// though the walking HUD's own readiness closes.
it('THREAT-MARKS: a local death keeps the marks\' gate open, so quads 4-7 fade on and 0-3 hide; the screens still close it', () => {
  const { panel, frame } = setup();
  const alive = { walking: true, scoreboard: false, screenUp: false };
  expect(frame(0).visible).toBe(true); expect(panel.threatShown(alive)).toBe(true);
  panel.event({ type: 'kill', victim: 7 } as ServerEvent, 1000);
  expect(frame(1000).visible).toBe(false);                     // the HUD's readiness, as before
  expect(panel.threatShown(alive)).toBe(true);                 // the marks' gate: not the death's
  expect(panel.threatShown({ ...alive, scoreboard: true })).toBe(false);
  expect(panel.threatShown({ ...alive, screenUp: true })).toBe(false);
  expect(panel.threatShown({ ...alive, walking: false })).toBe(false);
  const mark = { width: 32, height: 16 }, rifle = { width: 16, height: 32 };
  const bitmap = (name: string) => name === THREAT_BITMAP ? mark : name.startsWith('ret_rifle') ? rifle : null;
  const lay = new ThreatLay(), at = (alpha: number[], dead: boolean) => lay.lay({ width: 1280, height: 896 },
    { aim: [0.5, 0.5], size: 20, offset: [0, 0], threat: { values: { breadth: new Array<number>(8).fill(1), alpha }, shown: panel.threatShown(alive), dead } },
    1, 1, bitmap);
  expect(at(new Array<number>(8).fill(40), false)).toHaveLength(8);
  const fading = [new Array<number>(8).fill(30), new Array<number>(8).fill(20)];
  for (const alpha of fading) {
    const marks = at(alpha, true);
    expect(marks.map(m => m.opacity)).toEqual(alpha.slice(4).map(a => a / THREAT_ALPHA_SCALE_READING));
  }
});
