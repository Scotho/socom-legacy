// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simMapFromBytes } from '../src/simMap';
import { probeLiftOf, Walker } from '../src/mover';

/**
 * LATER 2134 on Crossroads' own faces (MP72; the capture STANCE-PLANTER-r0004, the original running, MP72 offline, no
 * memory writes; R788 (3) / R789 (3)): the L roof's two planters -- B1 x 895.9-907.1 z 1533.0-1544.3, B2 x 1005.6-1016.8
 * z 1533.5-1544.8, the TOP y 96.28 (material 7, STONE), the plant's two crossed planes above it (material 23, LEAFY_TREE,
 * VOLUMETRIC: passed over by FUN_005ab590), the RAILING plane z 1531.4, y 92.4-100.9, 2.0 u north (material 36,
 * CHAINLINK_FENCE: counted). The capture's verdicts, as the port's stance gates must give them:
 *   - crouch TAKEN on both tops (the crouch segment at the feet + 7.8 passes over the railing and the plant);
 *   - prone facing the open roof TAKEN; prone facing the railing REFUSED at 4.3 / 8.9 / 9.7 u (B1) and 9.5 u (B2), TAKEN
 *     at 11.25 u (B2).
 * Facing north (toward the railing, -z) is yaw 0 in the mover's frame (`obstacleNear`: forward (-sin, -cos)). Red before
 * the filter: the plant's planes refused both gates. Skipped -- and said -- without the dev disc.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const ZDB = DISC ? join(DISC, 'RUN', 'MP72.ZDB') : '';
const HAVE = !!ZDB && existsSync(ZDB);
const TOP = 96.28, RAIL_Z = 1531.4;

describe.skipIf(!HAVE)(`LATER 2134: MP72's planters, the capture's stance verdicts${HAVE ? '' : ' (no dev disc -- skipped)'}`, () => {
  const grid = HAVE ? simMapFromBytes(new Uint8Array(readFileSync(ZDB)), 'RUN/MP72.ZDB').grid : null;
  const on = (x: number, z: number, yaw: number) => {
    const w = new Walker(grid!);
    w.stance = 'stand';
    w.place(x, TOP + probeLiftOf('stand') + 0.1, z);
    w.state.yaw = yaw;
    for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
    w.state.yaw = yaw;
    return w;
  };
  const B1X = 901.5, B2X = 1011.2;

  it('stands on each top (the walker settles on y 96.28, not the roof)', () => {
    for (const x of [B1X, B2X]) expect(on(x, 1539, 180).state.y).toBeGreaterThan(TOP - 1);
  });
  it('crouch TAKEN on both tops, facing the railing and the open roof', () => {
    for (const [x, z] of [[B1X, 1536], [B1X, 1541], [B2X, 1539]] as const) {
      for (const yaw of [0, 180]) expect(on(x, z, yaw).stanceRefused('stand', 'crouch'), `crouch at ${x},${z} yaw ${yaw}`).toBe(false);
    }
  });
  it('prone facing the open roof TAKEN on both tops (the railing more than 8.0 u BEHIND: the rear segment clear)', () => {
    // The fresh review's F1: at z 1539 the railing is 7.6 u behind, inside the 8.0 u rear segment, so the gate refuses
    // there -- the capture's press for this case is not placed in the record read here; z 1542 puts it 10.6 u behind.
    for (const x of [B1X, B2X]) expect(on(x, 1542, 180).stanceRefused('stand', 'prone')).toBe(false);
  });
  it('prone facing the open roof with the railing 7.6 u BEHIND: REFUSED by the 8.0 u rear segment (the flat-roof capture: refused with an obstacle 3.2-5.2 u behind, taken at 8.6-11.0 u)', () => {
    expect(on(B1X, 1539, 180).stanceRefused('stand', 'prone')).toBe(true);
  });
  it('prone facing the railing REFUSED at 4.3 / 8.9 / 9.7 u (B1) and 9.5 u (B2); TAKEN at 11.25 u (B2)', () => {
    for (const d of [4.3, 8.9, 9.7]) expect(on(B1X, RAIL_Z + d, 0).stanceRefused('stand', 'prone'), `B1 ${d} u`).toBe(true);
    expect(on(B2X, RAIL_Z + 9.5, 0).stanceRefused('stand', 'prone'), 'B2 9.5 u').toBe(true);
    expect(on(B2X, RAIL_Z + 11.25, 0).stanceRefused('stand', 'prone'), 'B2 11.25 u').toBe(false);
  });
}, 300_000);
