import { describe, expect, it } from 'vitest';
import { parseReplayStart } from '../../src/replay/linkTime';
import { REPLAY_SHARE_LINK_ADAPTATION, replayShareLink } from '../../src/replay/shareLink';

/**
 * REPLAY-SHARE (a browser adaptation, product track): the replay viewer's Share copies the replay page's address
 * (`/replay/<id>[?match=]`, the leaderboard's and the match page's form), with `t=` the match clock when asked -- so a
 * replay watched from the launcher's /watch list can be linked at a time. Generated values only.
 */
describe('REPLAY-SHARE: the replay page address the viewer copies', () => {
  const ID = '02e58c8298d7f675';

  it('links a precise half-open range and a recorded player on the existing readable Watch route', () => {
    const link = replayShareLink({ origin: 'https://site.test', base: '/nightly', id: ID, matchId: 'm/1', seconds: 63.17,
      clip: { start: 1895, end: 2100 }, follow: 7 })!;
    expect(link).toBe(`https://site.test/nightly/replay/${ID}?match=m%2F1&t=1m03s&tick=1895&out=2100&follow=7`);
    expect(parseReplayStart(new URL(link).search)).toEqual({ tick: 1895, out: 2100, follow: 7 });
    expect(parseReplayStart('?match=m&t=1m03s&out=2100&follow=7')).toEqual({ seconds: 63, out: 2100, follow: 7 });
    expect(parseReplayStart('?tick=10&out=10&follow=-2')).toEqual({ tick: 10 });
    expect(parseReplayStart('?tick=10&out=9007199254740992&follow=1e2')).toEqual({ tick: 10 });
    expect(parseReplayStart('?out=500&follow=1')).toEqual({});
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID, clip: { start: 9, end: 9 } })).toBeNull();
  });

  it('is labelled as an adaptation', () => {
    expect(REPLAY_SHARE_LINK_ADAPTATION).toMatch(/adaptation|share/i);
  });

  it('the replay page under the base, with the match when known', () => {
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID })).toBe(`https://site.test/replay/${ID}`);
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID, matchId: '6173-4-1796582375727' }))
      .toBe(`https://site.test/replay/${ID}?match=6173-4-1796582375727`);
    expect(replayShareLink({ origin: 'https://site.test', base: '/nightly', id: ID })).toBe(`https://site.test/nightly/replay/${ID}`);
  });

  it('the match id encoded; an empty one left out', () => {
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID, matchId: 'a b&c' })).toBe(`https://site.test/replay/${ID}?match=a%20b%26c`);
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID, matchId: '' })).toBe(`https://site.test/replay/${ID}`);
  });

  it('t= in the readable form the page reads back, after the match', () => {
    const link = replayShareLink({ origin: 'https://site.test', base: '/', id: ID, matchId: 'm-1', seconds: 743.9 })!;
    expect(link).toBe(`https://site.test/replay/${ID}?match=m-1&t=12m23s`);
    expect(parseReplayStart(new URL(link).search)).toEqual({ seconds: 743 });
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: ID, seconds: 5 })).toBe(`https://site.test/replay/${ID}?t=5s`);
  });

  it('no address for an id the page would refuse', () => {
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: 'not-a-replay' })).toBeNull();
    expect(replayShareLink({ origin: 'https://site.test', base: '/', id: '02E58C8298D7F675' })).toBeNull();
  });
});
