// @vitest-environment jsdom
// BXR-4: browser adaptation. Use the real recording clock and seek fold under the shared marks.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReplayClient } from '../../../src/replay/replayClient';
import { WorldClient } from '../../../src/modern/replays/worldStage';
import { mountReplayEvents } from '../../../src/modern/replays/events';
import { mountReplayClips, type ReplayClips } from '../../../src/modern/replays/clips';
import { exportReplayClips } from '../../../src/modern/replays/clipExport';
import { fixtureRecords, header } from '../../replayFixture';
vi.mock('../../../src/modern/replays/clipExport', async original => ({ ...await original<object>(), exportReplayClips: vi.fn() }));

let mounted: ReplayClips | undefined;
afterEach(() => {
  mounted?.dispose(); mounted = undefined;
  document.body.replaceChildren(); vi.unstubAllGlobals(); vi.mocked(exportReplayClips).mockReset();
});

async function setup(origin = 0, highlight = false) {
  let wall = 0;
  const h = header({ tickHz: 25, snapshotHz: 10 });
  const records = fixtureRecords(h).map(r => r.kind === 'header' ? r : { ...r, tick: r.tick + origin });
  if (highlight) {
    const at = records.findIndex(r => r.kind !== 'header' && r.tick > origin + 225);
    records.splice(at, 0, { kind: 'event', tick: origin + 225,
      event: { type: 'kill', killer: 1, victim: 2, weapon: null, how: 'fall', clip: null } });
  }
  const make = () => new ReplayClient(Promise.resolve({ header: h, records, truncated: false }), { map: h.map, name: 'Watcher', now: () => wall });
  const c = new WorldClient(), first = make();
  c.take(first); await c.ready;
  const wraps = vi.fn(), votes: number[] = [], seek = vi.fn();
  c.on(e => { if (e.type === 'votes') votes.push(e.count); }); c.onSeek(seek);
  vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
  const rail = document.createElement('div');
  const clips = mounted = mountReplayClips(document, { client: c, persona: null, map: h.map, capture: vi.fn(), onWrap: wraps, timeline: rail });
  document.body.append(rail, clips.el, clips.toggle);
  clips.render();
  return { c, clips, first, rail, make, votes, wraps, seek, elapse: (ms: number) => { wall += ms; }, advance: (ms: number) => { wall += ms; c.advance(); } };
}

describe('BXR-4: one replay selection', () => {
  it('clips and shifts exact integer ticks over a long recording offset, with no implicit marks or capture', async () => {
    const origin = 1_000_000_000;
    const { clips, c } = await setup(origin);
    clips.setOpen(true); clips.setLoop(true);
    expect(clips.range()).toBeNull(); expect(clips.looping()).toBe(false);
    clips.selectRange({ start: 0, end: origin + 7.1 });
    expect(clips.range()).toEqual({ start: origin, end: origin + 7 });
    clips.setOpen(false);
    clips.shiftRange(10_000);
    expect(clips.range()).toEqual({ start: origin + 493, end: origin + 500 });
    clips.shiftRange(-2); expect(clips.range()).toEqual({ start: origin + 491, end: origin + 498 });
    clips.shiftRange(-1_000);
    const copy = clips.range()!; copy.end = 0;
    expect(clips.range()).toEqual({ start: origin, end: origin + 7 });
    expect(c.serverTick()).toBe(origin);
    expect(exportReplayClips).not.toHaveBeenCalled();
  });

  it('bounds an already primed POV and its interpolated positions when Out is armed in place', async () => {
    let wall = 0;
    const h = header({ tickHz: 25 }), records = fixtureRecords(h);
    for (const r of records) if (r.kind === 'snap') r.bodies[0]!.clock = r.tick & 15;
    const client = new ReplayClient(Promise.resolve({ header: h, records, truncated: false }),
      { map: h.map, name: 'Watcher', now: () => wall });
    await client.ready;
    try {
      client.seek(299);
      client.setCommandClockBody(1, true);
      expect(client.commandClock()).not.toBeNull();
      client.setReplayLoop({ start: 250, end: 300, once: true });
      wall += 20; // 299.5, immediately before Out
      expect(client.placeAt(1, client.serverTick())?.[0]).toBe(298);
      expect(client.bodies()[0]?.feet[0]).toBe(298);
      client.setReplayLoop(null);
      expect(client.bodies()[0]?.feet[0]).toBeCloseTo(299.5);
      client.setReplayLoop({ start: 250, end: 300, once: true });
      wall += 20; // Out, before the next advance
      expect(client.bodies()[0]?.feet[0]).toBe(298);
      client.advance();
      expect(client.bodies()[0]?.feet[0]).toBe(298);
      client.toggle();
      expect(client.bodies()[0]?.feet[0]).toBeCloseTo(300);
    } finally { client.close(); }
  });

  it('never borrows a first snapshot at Out when the recording starts before it', async () => {
    const h = header();
    const records = fixtureRecords(h).filter(r => r.kind !== 'snap' || r.tick > 0);
    for (const r of records) if (r.kind === 'snap' && r.tick === 2) { r.doors = []; r.cranes = []; }
    const client = new ReplayClient(Promise.resolve({ header: h, records, truncated: false }),
      { map: h.map, name: 'Watcher', now: () => 0 });
    await client.ready;
    try {
      client.beginPlayback({ start: 0, end: 2, once: true });
      expect(client.bodies()).toEqual([]);
      expect(client.placeAt(1, 0)).toBeNull();
      expect(client.doors()).toBeUndefined();
      expect(client.cranes()).toBeUndefined();
      client.seek(2);
      expect(client.bodies()[0]?.feet[0]).toBe(2);
      expect(client.doors()).toEqual([]);
      expect(client.cranes()).toEqual([]);
    } finally { client.close(); }
  });

  it('folds through the client before an event at Out and dispatches the preceding events only once', async () => {
    const { clips, c, wraps, votes, seek, advance } = await setup();
    clips.selectRange({ start: 95, end: 200 }); clips.setLoop(true);
    expect(c.serverTick()).toBe(95); seek.mockClear();
    advance(4200);
    expect(votes).toEqual([100]); expect(c.serverTick()).toBe(95);
    expect(seek).toHaveBeenCalledExactlyOnceWith({ from: 200, to: 95, folded: true, wrap: true });
    expect(wraps).toHaveBeenCalledExactlyOnceWith(1);
    expect(seek.mock.invocationCallOrder[0]!).toBeLessThan(wraps.mock.invocationCallOrder[0]!);
    advance(200); expect(votes).toEqual([100, 100]);
  });

  it.each([true, false])('holds Out and keeps its events pending across rebuilds (advanced %s)', async advanced => {
    const { c, make, votes, seek, advance, elapse } = await setup();
    c.setReplayLoop({ start: 95, end: 200, once: true });
    advance(1000);
    expect(votes).toEqual([100]);
    if (advanced) advance(4000); else elapse(4000);
    seek.mockClear();
    for (let i = 0; i < 2; i++) {
      const next = make(); c.take(next); await next.ready;
      advance(5000);
      expect([c.serverTick(), c.playing(), c.replayLoop]).toEqual([200, false, null]);
      expect(votes).toEqual([100]);
    }
    expect(seek).not.toHaveBeenCalled();
    expect(c.toggle()).toBe(true);
    advance(500);
    expect(votes).toEqual([100, 200]);
    expect(c.playbackRange).toBeNull();
  });

  it('restores the roster before Out and applies its change only on Resume', async () => {
    const { c, make, advance } = await setup();
    c.setReplayLoop({ start: 250, end: 300, once: true });
    advance(2500);
    expect(c.roster()).toHaveLength(2);
    const next = make(); c.take(next); await next.ready;
    expect(c.roster()).toHaveLength(2);
    c.toggle();
    expect(c.roster()).toHaveLength(1);
  });

  it.each([0, 102.5])('plays In and the included part of a wrap exactly once (overshoot %s)', async overshoot => {
    const { c, advance, votes, seek } = await setup();
    c.seek(120);
    const onWrap = vi.fn();
    c.setReplayLoop({ start: 100, end: 400, onWrap });
    seek.mockClear();
    advance((280 + overshoot) * 40);
    expect(c.serverTick()).toBeCloseTo(100 + overshoot);
    expect(votes).toEqual(overshoot ? [200, 100, 200] : [200, 100]);
    expect(onWrap).toHaveBeenCalledExactlyOnceWith(1);
    expect(seek).toHaveBeenCalledExactlyOnceWith({ from: 400, to: 100 + overshoot, folded: true, wrap: true });
    advance(40);
    expect(votes).toEqual(overshoot ? [200, 100, 200] : [200, 100]);
  });

  it.each(['row', 'next'])('plays a selected event loop from In on its first pass (%s)', async via => {
    const { c, clips, votes, advance, wraps } = await setup(0, true);
    c.toggle(); // paused, before the first event
    const events = mountReplayEvents(document.body, c, { modes: [], current: () => 'pov', set: vi.fn() }, clips);
    try {
      events.render();
      if (via === 'row') {
        document.querySelector<HTMLButtonElement>('[data-events-action="events"]')!.click();
        document.querySelector<HTMLButtonElement>('[data-event-id]')!.click();
      } else events.next();
      expect(clips.range()).toEqual({ start: 100, end: 300 });
      expect(c.serverTick()).toBe(100);
      advance(1000);
      expect(votes).toEqual([]);
      expect(c.startPending).toBe(true);
      c.toggle();
      expect(votes).toEqual([100]);
      advance(8000);
      expect(votes).toEqual([100, 200, 100]);
      expect(wraps).toHaveBeenCalledExactlyOnceWith(1);
    } finally { events.dispose(); }
  });

  it('plays the tail, every full repeat and the final partial pass in order, excluding Out', async () => {
    const { c, votes, advance } = await setup();
    const onWrap = vi.fn();
    c.seek(120);
    c.setReplayLoop({ start: 100, end: 400, onWrap });
    advance((280 + 2 * 300 + 102.5) * 40);
    expect(c.serverTick()).toBeCloseTo(202.5);
    expect(onWrap).toHaveBeenCalledExactlyOnceWith(3);
    expect(votes).toEqual([200, 100, 200, 100, 200, 100, 200]);
    advance(0);
    expect(votes).toHaveLength(7);
  });

  it('bounds catch-up work, preserves fractional time and resumes outstanding repeats after a pause', async () => {
    const { c, votes, advance, first, make } = await setup();
    let wraps = 0;
    c.beginPlayback({ start: 100, end: 400, onWrap: passes => { wraps += passes; } });
    const total = 55;
    advance((total * 300 + 3.5) * 40);
    expect(c.serverTick()).toBeCloseTo(103.5);
    expect(wraps).toBeGreaterThan(0);
    expect(wraps).toBeLessThan(total);
    first.pause();
    const heard = votes.length;
    const replacement = make();
    c.take(replacement);
    await replacement.ready;
    advance(2000);
    expect(c.playing()).toBe(false);
    expect(votes).toHaveLength(heard);
    replacement.play();
    for (let i = 0; i < total; i++) advance(0);
    expect(wraps).toBe(total);
    expect(votes).toEqual([...Array.from({ length: total }, () => [100, 200]).flat(), 100]);
    expect(c.serverTick()).toBeCloseTo(103.5);
  });

  it('keeps the remaining events and POV turns when the world is rebuilt during catch-up', async () => {
    const { c, votes, advance, make } = await setup();
    let wraps = 0;
    c.beginPlayback({ start: 100, end: 101, onWrap: n => { wraps += n; } });
    advance(9 * 40);
    expect(wraps).toBeLessThan(9);
    const next = make();
    c.take(next);
    await next.ready;
    for (let i = 0; i < 4; i++) advance(0);
    expect(wraps).toBe(9);
    expect(votes).toEqual(Array(10).fill(100));
    expect(c.serverTick()).toBe(100);
  });

  // C98-2 (B5a): the rebuild comes BETWEEN frames -- no advance has counted the passes that elapsed since the last one
  it('keeps the passes elapsed since the last frame when the world is rebuilt before the next one', async () => {
    const { c, votes, advance, elapse, make } = await setup();
    let wraps = 0;
    c.beginPlayback({ start: 100, end: 101, onWrap: n => { wraps += n; } });
    advance(0);
    expect(votes).toEqual([100]);
    elapse(9 * 40);                                        // nine whole passes, no frame
    const next = make();
    c.take(next);
    await next.ready;
    for (let i = 0; i < 4; i++) advance(0);
    expect(wraps).toBe(9);
    expect(votes).toEqual(Array(10).fill(100));
    expect(c.serverTick()).toBe(100);
  });

  it('a rebuild between frames tells the tail, each elapsed repeat and the final partial pass, as the frame would have', async () => {
    const { c, votes, advance, elapse, make } = await setup();
    const onWrap = vi.fn();
    c.seek(120);
    c.setReplayLoop({ start: 100, end: 400, onWrap });
    advance(0);
    elapse((280 + 300 + 102.5) * 40);                      // across Out twice before the next frame: 202.5
    expect(c.serverTick()).toBeCloseTo(202.5);
    const next = make();
    c.take(next);
    await next.ready;
    advance(0);
    expect(onWrap).toHaveBeenCalledExactlyOnceWith(2);
    expect(votes).toEqual([200, 100, 200, 100, 200]);
    expect(c.serverTick()).toBeCloseTo(202.5);
  });

  it('drops stale catch-up work after a manual seek within the loop', async () => {
    const { c, votes, advance } = await setup();
    c.beginPlayback({ start: 100, end: 400 });
    advance(55 * 300 * 40);
    c.seek(175);
    votes.length = 0;
    advance(25 * 40);
    expect(votes).toEqual([200]);
    expect(c.serverTick()).toBe(200);
  });

  it('starts a one-shot link with no outstanding repeats and leaves Out for Resume', async () => {
    const { c, votes, advance } = await setup();
    c.beginPlayback({ start: 100, end: 400 });
    advance(55 * 300 * 40);
    votes.length = 0;
    c.beginPlayback({ start: 95, end: 200, once: true });
    advance(0);
    expect(c.serverTick()).toBe(95);
    expect(votes).toEqual([]);
    advance(4200);
    expect(c.playing()).toBe(false);
    expect(votes).toEqual([100]);
    c.toggle();
    expect(votes).toEqual([100, 200]);
  });

  it('plays In on entry from outside the loop, but never replays it on a rebuild or normal seek', async () => {
    const { c, votes, make, advance } = await setup();
    c.setReplayLoop({ start: 100, end: 200 });
    advance(0);
    expect(votes).toEqual([100]);
    const next = make(); c.take(next); await next.ready;
    advance(0);
    expect(votes).toEqual([100]);
    advance(4000);
    expect(votes).toEqual([100, 100]);
    c.setReplayLoop(null); c.seek(100); advance(40);
    expect(votes).toEqual([100, 100]);
  });

  it('keeps In quiet during setup and catches up on pause if the first playing frame is delayed', async () => {
    const { c, first, votes, advance, elapse } = await setup();
    first.pause();
    c.beginPlayback({ start: 100, end: 400, once: true });
    advance(1000);
    expect(votes).toEqual([]);
    first.play();
    elapse(4500);
    first.pause();
    expect(votes).toEqual([100, 200]);
  });

  it('keeps fractional overshoot at recording end through a dropped frame, rate and pause changes', async () => {
    const { clips, c, wraps, first, advance, elapse } = await setup(45);
    clips.selectRange({ start: 535, end: 545 }); clips.setLoop(true); c.speed(4);
    advance(325); expect(c.serverTick()).toBeCloseTo(537.5); expect(c.ended()).toBe(false);
    expect(wraps).toHaveBeenCalledExactlyOnceWith(3);
    expect(first.dtScale()).toBe(0);
    elapse(85); c.toggle(); expect(c.serverTick()).toBeCloseTo(536);
    advance(10_000); expect(c.serverTick()).toBeCloseTo(536);
    c.toggle(); elapse(110); c.slower(); expect(c.serverTick()).toBeCloseTo(537);
    expect(c.rate()).toBe(2); expect(c.playing()).toBe(true);
    advance(20); expect(c.serverTick()).toBeCloseTo(538);
    expect(wraps.mock.calls).toEqual([[3], [1], [1]]);
  });

  it('reports a tick inside the loop between frames and continues from that tick when looping stops', async () => {
    const { clips, c, wraps, elapse, advance } = await setup();
    clips.selectRange({ start: 490, end: 500 }); clips.setLoop(true);
    elapse(450); expect(c.serverTick()).toBeCloseTo(491.25);
    expect(wraps).not.toHaveBeenCalled(); // a read must not pump events
    clips.setLoop(false); expect(c.serverTick()).toBeCloseTo(491.25);
    advance(40); expect(c.serverTick()).toBeCloseTo(492.25);
    expect(c.ended()).toBe(false);
  });

  it('keeps a one-tick loop through a world rebuild and trimming, and releases it on an outside seek or step', async () => {
    const { clips, c, first, rail, make, wraps, advance } = await setup();
    clips.selectRange({ start: 98, end: 99 }); clips.setLoop(true);
    first.close(); const next = make(); c.take(next); await next.ready;
    advance(90); expect(c.serverTick()).toBeCloseTo(98.25);
    expect(wraps).toHaveBeenCalledExactlyOnceWith(2);
    clips.setOpen(true);
    rail.querySelector<HTMLButtonElement>('[data-clip-handle=end]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(clips.range()).toEqual({ start: 98, end: 100 }); expect(clips.looping()).toBe(true);
    expect(c.playing()).toBe(false); expect(c.serverTick()).toBe(99);
    c.seek(98); expect(clips.looping()).toBe(true);
    c.step(1); expect(clips.looping()).toBe(false);
    for (const tick of [97, 100, 500]) {
      clips.setLoop(true); expect(c.serverTick()).toBe(98); expect(c.playing()).toBe(false);
      c.seek(tick); expect(clips.looping()).toBe(false);
      expect(clips.range()).toEqual({ start: 98, end: 100 });
    }
    clips.setLoop(true); clips.selectRange(null);
    expect(clips.looping()).toBe(false); expect(clips.range()).toBeNull();
  });

  it.each([true, false])('freezes the selection during capture and restores looping (failure %s)', async fail => {
    const { clips, c } = await setup();
    const range = { start: 10, end: 20 };
    clips.selectRange(range); clips.setOpen(true); clips.setLoop(true);
    vi.mocked(exportReplayClips).mockImplementationOnce(async () => {
      if (fail) throw new Error('Failed capture');
      return { blob: new Blob(['data']), extension: 'mp4' };
    });
    clips.el.querySelector<HTMLButtonElement>('[data-clip-action=record]')!.click();
    expect(clips.busy).toBe(true); expect(clips.looping()).toBe(false);
    clips.selectRange(null); clips.shiftRange(1); clips.setLoop(true);
    expect(clips.looping()).toBe(false);
    expect(vi.mocked(exportReplayClips).mock.calls[0]![0].ranges).toEqual([range]);
    await vi.waitFor(() => expect(clips.busy).toBe(false));
    expect(clips.pending).toBe(!fail); expect(clips.looping()).toBe(true);
    expect(clips.range()).toEqual(range); expect(c.serverTick()).toBe(10);
    clips.dispose(); expect(c.replayLoop).toBeNull();
  });
});
