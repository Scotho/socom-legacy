/**
 * LATER 1798 stage 1 (the leaderboards refactor; product track, OT.R53, a browser adaptation): the one typed client of
 * central's public `/api/ladder/*` routes (`central/src/leaderboardHttp.ts`). It builds the same URLs the page asked
 * before, refuses an answer that is not a 200 JSON object (the page then shows its error state), and reads `/find`'s
 * 404 as "no ranked player" rather than a failure. Fixtures only: no player is named.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  boardUrl, clansUrl, findUrl, LadderAnswerError, ladderClient, LADDER_API_BASE_ADAPTATION, leadersUrl, weaponsUrl, type LadderFetch,
} from '../../src/leaderboard/api';

const row = { pos: 1, name: 'Fixture One', clan: null, medal: 1, score: 10, kills: 5, deaths: 2, kd: 2.5, hsPct: 10, hitPct: 20,
  plants: 0, defuses: 0, rescues: 0, objectives: 0, assists: 0, assistGames: 1, timeSec: 60, games: 1, respawnKills: 0, roundsWon: 1, roundsLost: 0,
  wins: 3, losses: 1, wl: 3 };

function stub(answers: Record<string, { status: number; body: unknown }>): LadderFetch & { calls: string[] } {
  const calls: string[] = [];
  const f = vi.fn(async (url: string) => {
    calls.push(url);
    const a = answers[url];
    if (!a) throw new Error(`unexpected ${url}`);
    return a;
  });
  return Object.assign(f, { calls });
}

describe('the ladder URLs', () => {
  it('are the routes the page asked before the refactor', () => {
    expect(LADDER_API_BASE_ADAPTATION).toBe('/api/');
    expect(boardUrl('kd', 'week', 4)).toBe('/api/ladder/board?by=kd&period=week&from=4&count=25');
    expect(boardUrl('kills', 'all', 1, 3, 'M4A1 & co')).toBe('/api/ladder/board?by=kills&period=all&from=1&count=3&weapon=M4A1%20%26%20co');
    expect(leadersUrl('day')).toBe('/api/ladder/leaders?period=day');
    expect(weaponsUrl('all')).toBe('/api/ladder/weapons?period=all');
    expect(findUrl('a b/c')).toBe('/api/ladder/find?name=a%20b%2Fc');
    // LATER 1798 stage 6: the Wins and W/L boards, and the clans' board paged as /page
    expect(boardUrl('wl', 'day', 1)).toBe('/api/ladder/board?by=wl&period=day&from=1&count=25');
    expect(clansUrl(26)).toBe('/api/ladder/clans?from=26&count=25');
    expect(clansUrl(1, 10)).toBe('/api/ladder/clans?from=1&count=10');
  });
});

describe('ladderClient', () => {
  it('board: asks the board URL and returns its typed answer', async () => {
    const answer = { by: 'score', period: 'all', total: 1, from: 1, qualifier: null, assistsSince: null, at: 5, rows: [row] };
    const f = stub({ [boardUrl('score', 'all', 1, 25)]: { status: 200, body: answer } });
    const got = await ladderClient(f).board({ by: 'score', period: 'all', from: 1 });
    expect(got.rows[0]!.name).toBe('Fixture One');
    expect(f.calls).toEqual(['/api/ladder/board?by=score&period=all&from=1&count=25']);
  });

  it('board: passes count and weapon through', async () => {
    const answer = { by: 'kills', period: 'week', total: 0, from: 1, qualifier: null, assistsSince: null, rows: [], weapon: 'X', weaponSince: null };
    const f = stub({ [boardUrl('kills', 'week', 1, 3, 'X')]: { status: 200, body: answer } });
    const got = await ladderClient(f).board({ by: 'kills', period: 'week', from: 1, count: 3, weapon: 'X' });
    expect(got.weapon).toBe('X');
  });

  it('leaders and weapons: typed answers', async () => {
    const leaders = { period: 'all', qualifier: 100, at: 1, boards: { score: row, kills: row, kd: null, hs: null, objectives: null }, top3: [] };
    const weapons = { period: 'all', at: 1, weaponSince: null, weapons: [{ weapon: 'X', kills: 3 }] };
    const f = stub({ [leadersUrl('all')]: { status: 200, body: leaders }, [weaponsUrl('all')]: { status: 200, body: weapons } });
    const c = ladderClient(f);
    expect((await c.leaders('all')).boards.kd).toBeNull();
    expect((await c.weapons('all')).weapons[0]!.kills).toBe(3);
  });

  it('a non-200 or a body that is not an object is a LadderAnswerError carrying the status', async () => {
    const f = stub({
      [leadersUrl('all')]: { status: 429, body: { error: 'slow down' } },
      [leadersUrl('week')]: { status: 200, body: null },
      [leadersUrl('day')]: { status: 200, body: 'text' },
    });
    const c = ladderClient(f);
    await expect(c.leaders('all')).rejects.toMatchObject({ name: 'LadderAnswerError', status: 429 });
    await expect(c.leaders('week')).rejects.toBeInstanceOf(LadderAnswerError);
    await expect(c.leaders('day')).rejects.toBeInstanceOf(LadderAnswerError);
  });

  it('find: the position on a 200, null on a 404, an error otherwise or on a position that is not a whole number >= 1', async () => {
    const f = stub({
      [findUrl('here')]: { status: 200, body: { pos: 30, from: 26 } },
      [findUrl('gone')]: { status: 404, body: { error: 'not found' } },
      [findUrl('bad')]: { status: 200, body: { pos: 0, from: 1 } },
      [findUrl('down')]: { status: 500, body: { error: 'internal' } },
    });
    const c = ladderClient(f);
    expect(await c.find('here')).toEqual({ pos: 30, from: 26 });
    expect(await c.find('gone')).toBeNull();
    await expect(c.find('bad')).rejects.toBeInstanceOf(LadderAnswerError);
    await expect(c.find('down')).rejects.toMatchObject({ status: 500 });
  });

  it('LATER 1798 stage 6: board carries wins, losses, wl and winsSince as served', async () => {
    const answer = { by: 'wl', period: 'all', total: 1, from: 1, qualifier: 25, assistsSince: null, winsSince: 7, at: 5, rows: [row] };
    const f = stub({ [boardUrl('wl', 'all', 1, 25)]: { status: 200, body: answer } });
    const got = await ladderClient(f).board({ by: 'wl', period: 'all', from: 1 });
    expect([got.winsSince, got.qualifier, got.rows[0]!.wins, got.rows[0]!.losses, got.rows[0]!.wl]).toEqual([7, 25, 3, 1, 3]);
  });

  it('LATER 1798 stage 6: clans asks /api/ladder/clans and returns its typed page; a non-200 is a LadderAnswerError', async () => {
    const page = { total: 2, from: 1, count: 25, rows: [{ pos: 1, tag: 'FX', name: 'Fixture Clan', members: 4, score: 900 }, { pos: 2, tag: null, name: 'Other Fixture', members: 1, score: 10 }] };
    const f = stub({ [clansUrl(1)]: { status: 200, body: page }, [clansUrl(26, 5)]: { status: 500, body: { error: 'internal' } } });
    const c = ladderClient(f);
    const got = await c.clans({ from: 1 });
    expect(got.rows.map((r) => [r.pos, r.tag, r.name, r.members, r.score])).toEqual([[1, 'FX', 'Fixture Clan', 4, 900], [2, null, 'Other Fixture', 1, 10]]);
    await expect(c.clans({ from: 26, count: 5 })).rejects.toMatchObject({ name: 'LadderAnswerError', status: 500 });
    expect(f.calls).toEqual(['/api/ladder/clans?from=1&count=25', '/api/ladder/clans?from=26&count=5']);
  });

  it('LATER 1894: clansUrl writes by= only when not Score, after the period; the client passes the ask\'s by', async () => {
    expect(clansUrl(1, 25, '/api/', 'all', 'score')).toBe('/api/ladder/clans?from=1&count=25');
    expect(clansUrl(1, 25, '/api/', 'all', 'wins')).toBe('/api/ladder/clans?from=1&count=25&by=wins');
    expect(clansUrl(26, 25, '/api/', 'week', 'wl')).toBe('/api/ladder/clans?from=26&count=25&period=week&by=wl');
    const page = { by: 'wl', total: 1, from: 1, count: 25, qualifier: 10, winsSince: 7, rows: [{ pos: 1, tag: 'FX', name: 'Fixture Clan', members: 4, score: 900, wins: 9, losses: 3, wl: 3, games: 12 }] };
    const f = stub({ [clansUrl(1, 25, '/api/', 'day', 'wl')]: { status: 200, body: page } });
    const got = await ladderClient(f).clans({ from: 1, period: 'day', by: 'wl' });
    expect([got.by, got.qualifier, got.winsSince, got.rows[0]!.wins, got.rows[0]!.losses, got.rows[0]!.wl, got.rows[0]!.games]).toEqual(['wl', 10, 7, 9, 3, 3, 12]);
  });

  it('a thrown fetch stays a rejection (the page shows its error state)', async () => {
    const f: LadderFetch = async () => { throw new Error('offline'); };
    await expect(ladderClient(f).leaders('all')).rejects.toThrow('offline');
  });

  it('another API base prefixes every URL', async () => {
    const f = stub({ ['/b/api/ladder/leaders?period=all']: { status: 200, body: { period: 'all', qualifier: 100, boards: {}, top3: [] } } });
    await ladderClient(f, '/b/api/').leaders('all');
    expect(f.calls).toEqual(['/b/api/ladder/leaders?period=all']);
  });
});
