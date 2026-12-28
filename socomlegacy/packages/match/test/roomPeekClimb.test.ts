import { describe, expect, it } from 'vitest';
import { Button, readMotionTable, simClipsFromBytes, type SimClips } from '../../viewer/src/sim';
import { GATE_MOTION_RECORDS } from '../../viewer/test/helpers/gateTable';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { agree, box, floor, ladderPolys, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * HS-153 (reading, pending review): the Action let go under a held peek, through the real room beside the page's predictor,
 * command for command (`./helpers/roomPagePair`). From a peek a step up, a crate, a medium climb and a hang are refused and the
 * press is spent (r0004 `FUN_00586110` D4:L482841, D4:L482885-482951; `FUN_005baf80` D4:L511063-511073); a climb over
 * (`FUN_00586020` D4:L482797-482826) and a ladder (`FUN_005b8920` D4:L509797-509842) work. The viewer's `peekClimb.test.ts`
 * holds the rule case by case.
 *
 * The commands are the pad's with the side held: the Action held reads no side (D4:L494368-494371), its release reads it again.
 *
 * Evidence kind: unit test on synthetic hulls, with the port's fallback clip shapes and, where the committed fixtures are
 * present, their clips; no disc, no capture.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;
const FALLBACK: SimClips = { clips: [], table: readMotionTable(GATE_MOTION_RECORDS), roots: new Map() };
let loaded: SimClips | null = null;

const LEAN = Button.LeanRight;
/** The owner's setting off on every command: the step up waits for the press. */
const MANUAL = { separate: false, manualStepUp: true } as const;

function pair(clips: SimClips, polys: Parameters<typeof simMap>[0], offer: string) {
  const p = roomPagePair(simMap(polys), clips, [0, 10, 24]);
  const log: { room: Seen; page: Seen }[] = [];
  const prompts = () => [p.moves.climbPrompt()?.kind ?? null, p.pageMoves.climbPrompt()?.kind ?? null];
  /** One command on both, the offer the same on both after it. */
  const step = (c: Parameters<typeof p.step>[0] = {}): Seen => {
    const e = p.step({ ...MANUAL, ...c });
    log.push(e);
    const [room, page] = prompts();
    expect(page, `command ${log.length - 1}: the offer, the page against the room`).toBe(room);
    return e.room;
  };
  const toFace = (): void => {
    for (let i = 0; i < 400 && prompts()[0] !== offer; i++) step({ forward: 1 });
    expect(prompts()).toEqual([offer, offer]);
  };
  toFace();
  let at = step({ buttons: LEAN });
  for (let i = 0; i < 10; i++) at = step({ buttons: LEAN });
  expect(at.peek).toBe(1);
  return { p, step, log, prompts, toFace };
}

describe.each([
  { name: 'the fallback shapes', skip: false, clips: (): SimClips => FALLBACK },
  { name: `the fixtures' clips${noData ? ` (${FIXTURES_ABSENT})` : ''}`, skip: noData, clips: (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC!)) },
])('HS-153: the Action from a peek on the wire, $name', ({ skip, clips }) => {
  const ground = floor(-1200, -1200, 1200, 1200, 0);

  it.skipIf(skip).each([
    ['a step up', box(-10, -30, 10, 0, 8, 4), 'step'],
    ['a crate', box(-10, -30, 10, 0, 12, 4), 'low'],
    ['a medium climb', box(-10, -30, 10, 0, 27, 1), 'med'],
    ['a hang', box(-10, -30, 10, 0, 30, 1), 'high'],
  ] as const)('%s, a tap and then a long hold: refused on both, the offer out; the face met again without the side, he climbs', (_name, polys, offer) => {
    const k = pair(clips(), [ground, ...polys], offer);
    const tap = k.step({ buttons: LEAN | Button.Action });
    expect([tap.kind, tap.peek]).toEqual(['none', 0]);
    expect(k.prompts()).toEqual([null, null]);
    for (let i = 0; i < 20; i++) { const at = k.step({ buttons: LEAN }); expect([at.kind, at.peek], `after the tap, ${i}`).toEqual(['none', 1]); }
    k.toFace();
    for (let i = 0; i < 10; i++) k.step({ buttons: LEAN });
    for (let i = 0; i < 40; i++) expect(k.step({ buttons: Button.ActionHeld }).peek, `held ${i}`).toBe(0);
    const long = k.step({ buttons: LEAN | Button.Action });
    expect(long.kind).toBe('none');
    expect(k.prompts()).toEqual([null, null]);
    for (let i = 0; i < 20; i++) expect(k.step({ buttons: LEAN }).kind, `after the hold, ${i}`).toBe('none');
    k.toFace();
    expect(k.step({ buttons: Button.Action }).kind).toBe('climb');
    agree(k.log);
  });

  it.skipIf(skip)('a climb over: started on both on the press, the peek ended; the side still held peeks after it', () => {
    const k = pair(clips(), [ground, ...box(-10, -2, 10, 0, 10, 5, false)], 'over');
    let at = k.step({ buttons: LEAN | Button.Action });
    expect([at.kind, at.peek]).toEqual(['climb', 0]);
    for (let i = 0; i < 600 && at.kind !== 'none'; i++) { at = k.step({ buttons: LEAN }); if (at.kind !== 'none') expect(at.peek).toBe(0); }
    expect(at.kind).toBe('none');
    for (let i = 0; i < 60 && at.peek === 0; i++) at = k.step({ buttons: LEAN });
    expect(at.peek).toBe(1);
    agree(k.log);
  });

  it.skipIf(skip)('a ladder: asked from the peek, granted, and mounted on both on the command that takes it, the peek ended', () => {
    const k = pair(clips(), ladderPolys(), 'ladder');
    const ask = k.step({ buttons: LEAN | Button.Action });
    expect([ask.kind, ask.peek], 'the peek holds while he waits').toEqual(['none', 1]);
    expect(k.p.heard.map((h) => [h.id, h.ladder]), 'the grant').toEqual([[1, 0]]);
    let at = k.step({ buttons: LEAN });
    expect([at.kind, at.peek]).toEqual(['ladderMount', 0]);
    for (let i = 0; i < 60; i++) { at = k.step({ buttons: LEAN }); expect(at.peek, `on the ladder, ${i}`).toBe(0); }
    agree(k.log);
  });
});
