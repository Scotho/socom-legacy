import { describe, expect, it } from 'vitest';
import { sortRows } from '../src/roundScreens';

/**
 * LATER 1974 ASSIST-SCORE-PLUS-ONE (the owner's intentional divergence, R427 / MISSION OT.R186): an assist's +1 can make a
 * tie on score; what breaks a tie is UNCHANGED by it. The round screens' lists (`sortRows`, `FUN_00225f30` /
 * `FUN_00225e70` D:L77014-77068): score, then kills, then the name in reverse strcmp order. The in-game board keeps the
 * rows' given (join) order on a tie (`scoreboard.ts` `teamRows`, a stable sort; pinned by `scoreboard.test.ts` "ties in
 * the given order"), and the room sends its rows in join order whatever the scores (`match/test/roomAssistScore.test.ts`).
 * Names and counts invented.
 */

describe('LATER 1974: a tie on score made by assist points sorts as any tie', () => {
  it('a killer (2 kills, one suicide: 2) and an assister (two assists: 2) tie: the kills break it, the killer first', () => {
    const killer = { name: 'K', score: 2, kills: 2 }, assister = { name: 'A', score: 2, kills: 0 };
    expect(sortRows([assister, killer]).map((r) => r.name)).toEqual(['K', 'A']);
    expect(sortRows([killer, assister]).map((r) => r.name)).toEqual(['K', 'A']);
  });

  it("two assisters tied on score and kills: the name in reverse strcmp order, whatever the rows' order", () => {
    const a = { name: 'ALPHA', score: 1, kills: 0 }, b = { name: 'BRAVO', score: 1, kills: 0 };
    expect(sortRows([a, b]).map((r) => r.name)).toEqual(['BRAVO', 'ALPHA']);
    expect(sortRows([b, a]).map((r) => r.name)).toEqual(['BRAVO', 'ALPHA']);
  });
});
