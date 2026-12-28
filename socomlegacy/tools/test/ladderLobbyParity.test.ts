import { describe, expect, it } from 'vitest';
import { ladderMedal, ladderTier, readPlayerRecord } from '@s2u/ui';
import { medalOf, tierOf } from '../../packages/central/src/ladder';
import { decodeAccountStats, encodeAccountStats } from '../../packages/central/src/stats/accountStatsCodec';
import { defaultAccountStats } from '../../packages/match/src/stats/accountStats';

/**
 * ONL-30a (web research 269 §2.2, §2.3): the page and the services read the same two things, each the client's own --
 * the medal and the tier (`FUN_002eaee0` D:L188934-188970, `FUN_002eae20` D:L188898-188931), which the page computes
 * for every ladder row (the rows carry none) and the server for SVC-14's gate and SEAT-TOLD; and the stats record PLAYER
 * INFO reads, which the server writes through the one codec (W18.R2). Two transcriptions of one function, held equal
 * here so neither drifts: the page's `ladderMedal` / `ladderTier` against `ladder.ts`'s `medalOf` / `tierOf`, and the
 * page's `readPlayerRecord` against `accountStatsCodec.ts`'s encode of the same record.
 */
describe('the page\'s medal and tier are the server\'s (one function, two transcriptions)', () => {
  it('equal at every position of every total from 0 to 300, and at the boundaries of 1,000 and 100,000', () => {
    for (let total = 0; total <= 300; total++) {
      for (let p = 1; p <= Math.max(1, total); p++) {
        expect(ladderMedal(p, total), `${p}/${total}`).toBe(medalOf(p, total));
        expect(ladderTier(p, total), `${p}/${total}`).toBe(tierOf(p, total));
      }
    }
    for (const total of [1000, 100_000]) for (const p of [1, 10, 11, 49, 50, 51, 299, 300, 301, 849, 850, 851, total]) {
      expect(ladderMedal(p, total)).toBe(medalOf(p, total));
      expect(ladderTier(p, total)).toBe(tierOf(p, total));
    }
  });
});

describe('the page reads the record the server writes (PLAYER INFO\'s fields, `FUN_002f0020`)', () => {
  it('every field PLAYER INFO prints, from the codec\'s encode of a full record', () => {
    const r = {
      ...defaultAccountStats(), rating: -5, ladderPosition: 77, minutesOnline: 0xfffffffe, secondsPlayed: 0x80000001, roundsWon: 12, roundsLost: 9, kills: 345,
      games: 0x3fffff, bonusObjectives: 1023, hostagesRescued: 65535, vipsRescued: 2, vipsKilled: 3, deaths: 400, suicides: 5, bombsPlanted: 6, bombsDefused: 7,
      headShots: 8, hitPercent: 127, clanLeader: 1, clanTag: 'TAG', clanName: 'The Clan', hometown: 'Coronado', description: 'Words here',
    };
    const hex = Buffer.from(encodeAccountStats(r)).toString('hex');
    const page = readPlayerRecord(hex);
    const server = decodeAccountStats(Buffer.from(hex, 'hex'));
    for (const k of ['rating', 'ladderPosition', 'minutesOnline', 'secondsPlayed', 'roundsWon', 'roundsLost', 'kills', 'games', 'bonusObjectives', 'hostagesRescued',
      'vipsRescued', 'vipsKilled', 'deaths', 'suicides', 'bombsPlanted', 'bombsDefused', 'headShots', 'hitPercent', 'clanTag', 'clanName', 'hometown', 'description'] as const) {
      expect(page[k], k).toBe(server[k]);
    }
    expect(page.clanLeader).toBe(server.clanLeader === 1);
  });

  it('a record that is not E: both read the default (the rating 1000)', () => {
    const b = new Uint8Array(256);
    b[0] = 0x44;
    const hex = Buffer.from(b).toString('hex');
    expect([readPlayerRecord(hex).rating, readPlayerRecord(hex).kills]).toEqual([decodeAccountStats(b).rating, decodeAccountStats(b).kills]);
  });
});
