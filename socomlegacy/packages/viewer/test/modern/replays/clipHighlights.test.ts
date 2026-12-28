import { describe, expect, it } from 'vitest';
import type { ReplayRecord } from '../../../../match/src/replay/format';
import { clipHighlights, mergeClipRanges, killClip, validateClipRange } from '../../../src/modern/replays/clipHighlights';
import { ReplayClient } from '../../../src/replay/replayClient';
import { header } from '../../replayFixture';

const records = [
  { kind: 'players', tick: 0, players: [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Bravo' }] },
  { kind: 'event', tick: 10, event: { type: 'roundStart', round: 1 } },
  { kind: 'event', tick: 40, event: { type: 'kill', killer: 1, victim: 2, weapon: 'M4A1' } },
  { kind: 'event', tick: 60, event: { type: 'kill', killer: 1, victim: 1, weapon: null } },
  { kind: 'players', tick: 80, players: [{ id: 1, name: 'Charlie' }, { id: 3, name: 'Alpha' }, { id: 2, name: 'Bravo' }] },
  { kind: 'event', tick: 100, event: { type: 'roundStart', round: 2 } },
  { kind: 'event', tick: 130, event: { type: 'kill', killer: 3, victim: 2, weapon: 'M60' } },
  { kind: 'event', tick: 140, event: { type: 'kill', killer: 1, victim: 2, weapon: 'M4A1' } },
] as unknown as ReplayRecord[];

describe('REPLAY-CLIPS: recorded kills and selected portions', () => {
  it('uses the roster at the event, not a reused seat or the latest roster', () => {
    const h = clipHighlights(records, { start: 0, end: 200 });
    expect(h.filter(k => k.killer === 'Alpha').map(k => [k.tick, k.round, k.roundTick, k.victim])).toEqual([[40, 1, 30, 'Bravo'], [130, 2, 30, 'Bravo']]);
    expect(h.find(k => k.tick === 140)?.killer).toBe('Charlie');
    expect(h.map(k => [k.killerId, k.victimId])).toEqual([[1, 2], [3, 2], [1, 2]]);
  });
  it('never lists suicides as earned kills and keeps unknown names honest', () => {
    expect(clipHighlights(records, { start: 0, end: 200 })).toHaveLength(3);
    const unknown = [{ kind: 'event', tick: 2, event: { type: 'kill', killer: 5, victim: 9, weapon: null } }] as unknown as ReplayRecord[];
    expect(clipHighlights(unknown, { start: 0, end: 10 })[0]?.killer).toBeNull();
  });
  it('clamps a kill preset to its round and the available recording', () => {
    const h = clipHighlights(records, { start: 0, end: 200 });
    expect(killClip(h[0]!, 30)).toEqual({ start: 10, end: 100 });
    expect(killClip(h[1]!, 30)).toEqual({ start: 100, end: 200 });
  });
  // C98-4 (B5a; REPLAY-TEAM-SWAP): a recording made before the room wrote a roster at a side switch holds only `left` then
  // `joined`; the seek reads the `joined` side (`ReplayClient` `rosterAt`), and so must every later kill's colour
  it('takes a side switch an older recording holds only as left then joined, as the seek path reads it', async () => {
    const seal = { id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 };
    const tango = { id: 2, name: 'Bravo', team: 'terrorist', role: 'player', char: 0 };
    const older = [
      { kind: 'header', header: header({ tickHz: 30 }) },
      { kind: 'players', tick: 0, players: [seal, tango] },
      { kind: 'event', tick: 10, event: { type: 'roundStart', round: 1, seconds: 120, wins: { seal: 0, terrorist: 0 }, rounds: 3, epoch: 1, startTick: 10 } },
      { kind: 'event', tick: 40, event: { type: 'kill', killer: 1, victim: 2, weapon: 'M4A1', how: 'weapon', clip: null } },
      { kind: 'event', tick: 60, event: { type: 'left', id: 1 } },
      { kind: 'event', tick: 60, event: { type: 'joined', id: 1, name: 'Alpha', team: 'terrorist' } },
      { kind: 'event', tick: 70, event: { type: 'joined', id: 9, name: 'Nobody', team: 'seal' } },     // not held: not added
      { kind: 'event', tick: 130, event: { type: 'kill', killer: 2, victim: 1, weapon: 'AK-47', how: 'weapon', clip: null } },
      { kind: 'event', tick: 140, event: { type: 'kill', killer: 9, victim: 2, weapon: 'M60', how: 'weapon', clip: null } },
      { kind: 'end', tick: 200, reason: 'closed' },
    ] as unknown as ReplayRecord[];
    const h = clipHighlights(older, { start: 0, end: 200 });
    expect(h.map(k => [k.tick, k.killerTeam, k.victimTeam])).toEqual([[40, 'seal', 'terrorist'], [130, 'terrorist', 'terrorist'], [140, null, 'terrorist']]);
    const client = new ReplayClient(Promise.resolve({ header: header({ tickHz: 30 }), records: older, truncated: false }), { map: 'MP2', name: 'Watcher', now: () => 0 });
    await client.ready;
    client.seek(130);
    expect(client.roster().map(p => [p.id, p.team])).toEqual([[1, 'terrorist'], [2, 'terrorist']]);
    client.close();
  });
  it('merges overlapping selected portions but retains real gaps', () => {
    expect(mergeClipRanges([{ start: 40, end: 60 }, { start: 10, end: 30 }, { start: 20, end: 40 }, { start: 90, end: 100 }])).toEqual([{ start: 10, end: 60 }, { start: 90, end: 100 }]);
  });
  it('rejects empty, reversed, nonfinite and out-of-recording ranges', () => {
    for (const range of [{ start: 10, end: 10 }, { start: 40, end: 20 }, { start: NaN, end: 50 }, { start: -1, end: 30 }, { start: 0, end: 201 }]) expect(validateClipRange(range, { start: 0, end: 200 })).not.toBeNull();
    expect(validateClipRange({ start: 10, end: 20 }, { start: 0, end: 200 })).toBeNull();
  });
});
