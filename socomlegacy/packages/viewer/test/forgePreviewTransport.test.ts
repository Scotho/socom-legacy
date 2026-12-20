import { describe, expect, it, vi } from 'vitest';
import { Matrix4, PerspectiveCamera } from 'three';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { GAME_FRAME_DT } from '@s2u/scene';
import { Effects } from '../src/effects';
import { effectMarker, effectPlayback, mergeMarkers, PREVIEW_SPEEDS } from '../src/forge/previewAssets';

/**
 * The Asset Inspector's playback of an effect (the Forge's owner (crispy, OT.R112), 2026-12-20: "just do 1 and 2 for
 * now" -- play/pause, restart, a game frame's step, speed, loop; a timeline with the effect's steps marked): the preview's
 * own run, replayed exactly (a fixed seed and its own steps) when it is scrubbed.
 */
const prog = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 's0', activation: 1, ops }] });
const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
const sound = (name: string): EffectOp => ({ op: 'sound', sound: name, node: 0, volume: 1, flags: 0, newPlay: true }) as unknown as EffectOp;
const light = { op: 'light', light: { flags: 1516, node: null, atContext: true, offset: [0, 0, 0], rgb: [200, 160, 90], opacity: 64, blend: 72, ranges: [[0, 10, 20]], duration: 0.2 } } as unknown as EffectOp;

const rig = (programs: EffectProgram[]): Effects => {
  const fx = new Effects(Math.random, vi.fn());
  fx.setData({
    archive: 'T', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
    ambient: [], sceneNodes: [], hitAnims: [], missing: [], programs,
  });
  return fx;
};
const programs = [
  prog('fx', [sound('.BANG'), wait(0.5), { op: 'call', anim: 'child' } as EffectOp, wait(0.5)]),
  prog('child', [light, wait(0.2)]),
];
const camera = new PerspectiveCamera();
const play = (fx: Effects, loop = false) => effectPlayback(fx, 'fx', { at: new Matrix4(), travels: false, loop: () => loop, camera })!;

describe('effectMarker: an effect step the timeline marks', () => {
  it('names what each kind of step does, and leaves out the flow', () => {
    expect(effectMarker(sound('.BANG'), 'fx')).toEqual({ kind: 'sound', label: '.BANG', program: 'fx' });
    expect(effectMarker(light, 'fx')).toMatchObject({ kind: 'light' });
    expect(effectMarker({ op: 'particles', source: { name: 'smoke', setActive: true } } as unknown as EffectOp, 'fx')).toMatchObject({ kind: 'particles', label: 'smoke on' });
    expect(effectMarker({ op: 'particles', source: { name: 'smoke', setActive: false } } as unknown as EffectOp, 'fx')).toMatchObject({ kind: 'particles', label: 'smoke off' });
    expect(effectMarker({ op: 'call', anim: 'child' } as EffectOp, 'fx')).toMatchObject({ kind: 'call', label: 'child' });
    expect(effectMarker({ op: 'active', node: -7, on: false } as EffectOp, 'fx')).toMatchObject({ kind: 'model', label: 'model hidden' });
    expect(effectMarker(wait(1), 'fx')).toBeNull();
    expect(effectMarker({ op: 'sound', sound: '.X', node: 0, volume: 1, flags: 0, newPlay: false } as unknown as EffectOp, 'fx')).toBeNull();
  });
  it('one marker a kind and moment, its labels together', () => {
    const m = mergeMarkers([
      { t: 0, kind: 'particles', label: 'a on', program: 'fx' }, { t: 0, kind: 'particles', label: 'b on', program: 'fx' },
      { t: 0, kind: 'sound', label: '.S', program: 'fx' }, { t: 0.5, kind: 'particles', label: 'a off', program: 'fx' },
    ]);
    expect(m.map((x) => [x.t, x.kind, x.labels])).toEqual([[0, 'particles', ['a on', 'b on']], [0, 'sound', ['.S']], [0.5, 'particles', ['a off']]]);
  });
});

describe('effectPlayback: the preview played, paused, stepped, sped and scrubbed', () => {
  it('marks the steps where its run reached them, and knows its length', () => {
    const t = play(rig(programs));
    expect(t.markers.map((m) => m.kind)).toEqual(['sound', 'call', 'light']);
    expect(t.markers[0]!.t).toBe(0);
    for (const m of t.markers.slice(1)) expect(Math.abs(m.t - 0.5)).toBeLessThan(1 / 30);
    expect(t.length()).not.toBeNull();
    expect(Math.abs(t.length()! - 1)).toBeLessThan(1 / 15);
    expect(t.span()).toBe(t.length());
    expect(t.speeds).toEqual(PREVIEW_SPEEDS);
  });
  it('plays at its speed, holds while paused, and steps one game frame', () => {
    const t = play(rig(programs));
    t.tick(0.1, camera);
    expect(t.time()).toBeCloseTo(0.1, 6);
    t.setSpeed(0.5);
    t.tick(0.1, camera);
    expect(t.time()).toBeCloseTo(0.15, 6);
    t.setPlaying(false);
    t.tick(0.1, camera);
    expect(t.time()).toBeCloseTo(0.15, 6);
    t.step();
    expect(t.playing()).toBe(false);
    expect(t.time()).toBeCloseTo(0.15 + GAME_FRAME_DT, 6);
  });
  it('a seek replays the run to that time, the same each time; restart goes back to 0', () => {
    const fx = rig(programs);
    const t = play(fx);
    for (let i = 0; i < 40; i++) t.tick(1 / 60, camera);
    t.setPlaying(false);
    t.seek(0.55);
    expect(t.time()).toBeGreaterThanOrEqual(0.55 - 1e-9);
    expect(t.time()).toBeLessThan(0.55 + 1 / 30);
    const at = { time: t.time(), lights: fx.stats().lights.live, runs: fx.stats().runs };
    expect(at.lights, 'the child\'s light is on at 0.55 s').toBe(1);
    t.seek(0.1);
    expect(fx.stats().lights.live).toBe(0);
    t.seek(0.55);
    expect({ time: t.time(), lights: fx.stats().lights.live, runs: fx.stats().runs }).toEqual(at);
    expect(t.playing(), 'a seek keeps it paused').toBe(false);
    t.restart();
    expect(t.time()).toBe(0);
  });
  it('at its end: again while looping, else it stops there', () => {
    const once = play(rig(programs));
    for (let i = 0; i < 120; i++) once.tick(1 / 60, camera);
    expect(once.playing()).toBe(false);
    expect(once.progress()).toBe(1);
    const looped = play(rig(programs), true);
    for (let i = 0; i < 120; i++) looped.tick(1 / 60, camera);
    expect(looped.playing()).toBe(true);
    expect(looped.time()).toBeLessThan(1);
  });
  it('its loop switched from the timeline over its caller\'s', () => {
    const t = play(rig(programs), true);
    expect(t.looping()).toBe(true);
    t.setLooping(false);
    expect(t.looping()).toBe(false);
    for (let i = 0; i < 120; i++) t.tick(1 / 60, camera);
    expect(t.playing()).toBe(false);
    t.setPlaying(true);
    expect(t.time(), 'Play at its end plays it again from its start').toBe(0);
  });
});

describe('effectPlayback: its sounds follow the timeline (the owner, 2026-12-20: "can we control sound in the slider as well for effects that have sound")', () => {
  const noisy = [prog('fx', [sound('.BANG'), wait(0.5), sound('.LOOP'), wait(0.5)])];
  const voice = () => {
    const calls: string[] = [];
    const offsets: number[] = [];
    return { calls, offsets, play: vi.fn((name: string, _v: number, offset = 0) => { calls.push(`play ${name}`); offsets.push(offset); }), stop: vi.fn(() => { calls.push('stop'); }), loops: (name: string) => name === '.LOOP' };
  };
  const open = (loop = false) => {
    const v = voice();
    const t = effectPlayback(rig(noisy), 'fx', { at: new Matrix4(), travels: false, loop: () => loop, camera, voice: v })!;
    return { t, v };
  };
  const run = (t: ReturnType<typeof open>['t'], seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) t.tick(1 / 60, camera); };
  it('its dry run sounds nothing; played, each sound starts as the playhead reaches its step', () => {
    const { t, v } = open();
    expect(v.calls).toEqual([]);
    run(t, 0.2);
    expect(v.calls).toEqual(['play .BANG']);
    run(t, 0.5);
    expect(v.calls).toEqual(['play .BANG', 'play .LOOP']);
  });
  it('a pause, a step and a seek cut it; played again, each sound its run has begun plays from where the playhead is in it', () => {
    const { t, v } = open();
    run(t, 0.7);
    v.calls.length = 0;
    t.setPlaying(false);
    expect(v.calls).toEqual(['stop']);
    t.step();
    t.seek(0.3);
    t.seek(0.8);
    expect(v.calls.filter((c) => c.startsWith('play'))).toEqual([]);
    v.calls.length = 0; v.offsets.length = 0;
    t.setPlaying(true);
    // The voice is told how far into each it is: a one-shot past its end it leaves silent, a loop it plays on.
    expect(v.calls).toEqual(['play .BANG', 'play .LOOP']);
    expect(v.offsets[0]).toBeCloseTo(0.8, 1);
    expect(v.offsets[1]).toBeCloseTo(0.3, 1);
    v.calls.length = 0; v.offsets.length = 0;
    t.seek(0.1);                                                  // scrubbed back while playing: before the loop began
    expect(v.calls).toEqual(['stop', 'play .BANG']);
    expect(v.offsets[0]).toBeCloseTo(0.1, 1);
  });
  it('a sound plays from the playhead\'s time in it, never before it began', () => {
    const { t, v } = open();
    run(t, 0.2);
    v.calls.length = 0; v.offsets.length = 0;
    t.seek(0.65);
    expect(v.calls).toEqual(['stop', 'play .BANG', 'play .LOOP']);
    expect(v.offsets[0]).toBeCloseTo(0.65, 1);
    expect(v.offsets[1]).toBeCloseTo(0.15, 1);
    for (const o of v.offsets) expect(o).toBeGreaterThanOrEqual(0);
  });
  it('muted, nothing sounds; unmuted while it plays, its looping sounds come back', () => {
    const { t, v } = open();
    t.setMuted(true);
    expect(t.muted()).toBe(true);
    run(t, 0.7);
    expect(v.calls.filter((c) => c.startsWith('play'))).toEqual([]);
    t.setMuted(false);
    expect(v.calls.slice(-2)).toEqual(['play .BANG', 'play .LOOP']);
  });
  it('Restart while it plays, or a scrub back to 0: its start\'s sounds again', () => {
    const { t, v } = open();
    run(t, 0.7);
    v.calls.length = 0;
    t.restart();
    run(t, 0.1);
    expect(v.calls).toEqual(['stop', 'play .BANG']);
    run(t, 0.7);
    v.calls.length = 0;
    t.seek(0);
    run(t, 0.1);
    expect(v.calls).toEqual(['stop', 'play .BANG']);
  });
  it('played again at its end: cut, then its sounds from the start', () => {
    const { t, v } = open(true);
    run(t, 1.3);
    const i = v.calls.lastIndexOf('stop');
    expect(i).toBeGreaterThan(v.calls.indexOf('play .LOOP'));
    expect(v.calls.slice(i)).toEqual(['stop', 'play .BANG']);
  });
});

describe('effectPlayback: an emitter\'s looping (~) sounds on its timeline too (the owner, 2026-12-20: "the sound doesn\'t seem to scrub nicely for emitters")', () => {
  // The map's run leaves its ~ sounds to the audio's emitters (`Effects` `ambient`); the preview has no emitters, so its
  // timeline voices them from the steps themselves.
  const emitter = [prog('falls', [sound('~WATER'), { op: 'loop', count: -1, seconds: null } as EffectOp])];
  const v = () => {
    const calls: string[] = [];
    return { calls, play: vi.fn((name: string) => { calls.push(`play ${name}`); }), stop: vi.fn(() => { calls.push('stop'); }), loops: (n: string) => n.startsWith('~') };
  };
  it('plays as it starts, is cut by a pause, and sounds again as it plays on from a scrub', () => {
    const voice = v();
    const t = effectPlayback(rig(emitter), 'falls', { at: new Matrix4(), travels: false, loop: () => false, camera, voice })!;
    t.tick(1 / 60, camera);
    expect(voice.calls).toEqual(['play ~WATER']);
    t.setPlaying(false);
    t.seek(3);
    t.setPlaying(true);
    expect(voice.calls).toEqual(['play ~WATER', 'stop', 'play ~WATER']);
  });
  it('one whose run starts its loop and ends (a bird\'s call) runs for ever, as its emitter sounds on: never restarted', () => {
    const voice = v();
    const t = effectPlayback(rig([prog('bird', [sound('~BIRD')])]), 'bird', { at: new Matrix4(), travels: false, loop: () => true, camera, voice })!;
    expect(t.length(), 'no end: the loop sounds on').toBeNull();
    for (let i = 0; i < 120; i++) t.tick(1 / 60, camera);
    expect(voice.calls).toEqual(['play ~BIRD']);
    expect(t.playing()).toBe(true);
    expect(t.time()).toBeGreaterThan(1.9);
  });
});
