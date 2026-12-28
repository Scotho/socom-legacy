import { describe, expect, it } from 'vitest';
import { Button, simClipsFromBytes, type SimClips } from '../../viewer/src/sim';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { agree, ladderPolys, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * HS-077 (research 86 s2.11): the ladder's new heights in the room and on the page together -- the mount's end, the climb
 * off's start and the step off fall on the same command with the same feet (`./helpers/roomPagePair.ts`; the fixtures'
 * clips). The rules' own numbers are viewer `ladderHead.test.ts`'s. Unit test; skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

describe.skipIf(noData)(`HS-077: the ladder's head and foot, the room beside the page${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const pair = (): ReturnType<typeof roomPagePair> => roomPagePair(simMap(ladderPolys()), (loaded ??= simClipsFromBytes(PACK!, READERC)), [0, 10, 24]);
  type Pair = ReturnType<typeof pair>;
  type Log = { room: Seen; page: Seen }[];

  function mounted(p: Pair, log: Log): void {
    for (let i = 0; i < 400 && p.moves.climbPrompt()?.kind !== 'ladder'; i++) p.step({ forward: 1 });
    log.push(p.step({ buttons: Button.Action }));
    for (let i = 0; i < 400 && p.moves.state().kind !== 'ladder'; i++) log.push(p.step({}));
    expect(p.moves.state().kind).toBe('ladder');
  }

  it('climbs off from the same feet on the same command', () => {
    const p = pair(), log: Log = [];
    mounted(p, log);
    expect(log.at(-1)!.room.feet[1]).toBeCloseTo(-0.28, 1);
    for (let i = 0; i < 400 && p.moves.state().kind !== 'none'; i++) log.push(p.step({ forward: 1 }));
    agree(log);
    const off = log.findIndex((e) => e.room.kind === 'ladderOffTop');
    expect(off).toBeGreaterThan(0);
    expect(log[off]!.room.feet[1]).toBeGreaterThan(40 - 23.404 - 0.01);
    expect(log[off]!.room.feet[1]).toBeLessThan(40 - 23.404 + 0.225 + 0.01);
    expect(log.at(-1)!.room.feet[1]).toBeCloseTo(40, 4);
  });

  it('steps off on the same command when the stick is pulled back at once', () => {
    const p = pair(), log: Log = [];
    mounted(p, log);
    const from = log.length;
    for (let i = 0; i < 200 && p.moves.state().kind !== 'none'; i++) log.push(p.step({ forward: -1 }));
    agree(log);
    expect(log.findIndex((e) => e.room.kind === 'ladderOffBottom') - from).toBe(13);
  });
});
