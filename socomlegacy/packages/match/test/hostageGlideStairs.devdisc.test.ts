// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEAL_TUNING, segmentHits, surfaceWord } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../../viewer/src/sim';
import { AI_HULL_READING, BODY_RADIUS, Walker } from '../../viewer/src/mover';

/**
 * R0004-MOVER row 7 (`ResolveBodyProbeHits`, r0004 `FUN_0054cf30`; simulation track; reading, pending review) on the
 * disc's stairs: the AI glide (`Walker.glideAi`, the hostage follower's move) takes the nearest PASSING hit on its centre
 * line (D4:L453605-453651), so a stair's own slope crossed first no longer hides the wall beside it. Two spots the
 * lane's census found on the AI maps' traversable ground (every 4 u, 16 headings, the follower's game-frame move): an
 * indoor stair beside a wall on MP6 (`building_wc2/di_stair_floor2`, normal y 0.80, then the wall `fl2di1`), and an
 * escort map's stairway beside a wall on MP52 (`stairway_7/g2490_6`, normal y 0.82, then `g2342_1`). At each, one glide
 * a game frame at the hostage's forward top speed (65 u/s x 525/15734 s) up the stair toward the wall: r0001's pick took
 * the stair's face (floor-like) and dropped it, so the move went on into the wall; r0004's meets the wall and the move
 * loses its part along the wall's normal. MP6 is the repository's fixture (`npm run extract-maps`), MP52 the dev disc
 * (`SOCOM_DISC`, or `SOCOM_PC_ROOT`'s game/disc); each case is skipped without its file -- a skip is not a pass.
 */

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP52.ZDB')));
const MP6 = fixture('RUN/MP6.ZDB');
const MP52 = DISC ? new Uint8Array(readFileSync(join(DISC, 'RUN/MP52.ZDB'))) : null;
const GAME_FRAME_MOVE = 65 * 525 / 15734;

interface Spot { feet: [number, number, number]; heading: number; stair: string; wall: string }
function glideAt(bytes: Uint8Array, stem: string, spot: Spot) {
  const map = simMapFromBytes(bytes, `RUN/${stem}.ZDB`);
  const w = new Walker(map.grid);
  const [x, y, z] = spot.feet;
  expect(w.place(x, y + 1, z), 'a floor at the spot').toBe(true);
  expect(w.state.y).toBeCloseTo(y, 1);
  const h = spot.heading * Math.PI / 180, dx = Math.sin(h) * GAME_FRAME_MOVE, dz = -Math.cos(h) * GAME_FRAME_MOVE;
  // The line the glide asks (`glideAi`: the feet + step_height, the move plus the radius x 1.4 ahead), as the case's record.
  const reach = GAME_FRAME_MOVE + BODY_RADIUS * AI_HULL_READING.ahead, at = w.state.y + SEAL_TUNING.stepHeight;
  const line = segmentHits(map.grid, [x, at, z], [x + Math.sin(h) * reach, at, z - Math.cos(h) * reach], (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2);
  const before = { x: w.state.x, z: w.state.z };
  w.glideAi(dx, dz, undefined, map.defaultMaterial ?? '');
  return { w, line, before, dx, dz };
}

function holds(bytes: Uint8Array | null, stem: string, spot: Spot, across: 'x' | 'z') {
  const { w, line, before, dx, dz } = glideAt(bytes!, stem, spot);
  expect(line[0]?.poly.path, "the line's nearest crossing is the stair's face").toBe(spot.stair);
  expect(line[0]!.normal[1], 'floor-like: r0001 took it and dropped it').toBeGreaterThan(AI_HULL_READING.slope);
  expect(line.some((h) => h.poly.path === spot.wall), 'the wall lies further on the line').toBe(true);
  expect(w.wallHits().map((h) => h.poly.path), 'r0004: the wall is met').toEqual([spot.wall]);
  const d = across === 'x' ? dx : dz, moved = across === 'x' ? w.state.x - before.x : w.state.z - before.z;
  expect(Math.abs(moved), "the move's part across the wall is taken off").toBeLessThan(Math.abs(d) * 0.05);
}

describe.skipIf(!MP6)(`R0004-MOVER row 7: MP6's indoor stair beside a wall (fixture)${MP6 ? '' : ` -- ${FIXTURES_ABSENT}`}`, () => {
  it('up the stair toward the wall (heading 315): the wall behind the stair\'s face is met', () => {
    holds(MP6, 'MP6', { feet: [1540, 40, 1656], heading: 315, stair: 'worldmodel/building_wc2/di_stair_floor2', wall: 'worldmodel/building_wc2/fl2di1' }, 'z');
  });
});

describe.skipIf(!MP52)(`R0004-MOVER row 7: MP52's stairway beside a wall (dev disc)${MP52 ? '' : ' -- SOCOM_DISC absent'}`, () => {
  it('up stairway_7 toward the wall (heading 135): the wall behind the stair\'s face is met', () => {
    holds(MP52, 'MP52', { feet: [3592, -27.97, 2472], heading: 135, stair: 'worldmodel/stairway_7/g2490_6', wall: 'worldmodel/g2342_1' }, 'z');
  });
});
