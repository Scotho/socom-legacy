import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import { orderFollow } from '../e2e/sceneRoundRig';
import { HOSTAGE_FOLLOW_STATE, ORDER_FOLLOW, yawToward, type V3 } from '../e2e/hostageRoundOps';
import { turnOf } from '../e2e/turnWithinLaw';

/**
 * #1092 (LATER 2495; product track, the e2e harness -- no page's game behaviour changes): the shared rig's order
 * (`../e2e/sceneRoundRig.ts` `orderFollow`, which deathTrapRound, desertGloryRound and fishHookRound tap FOLLOW! with).
 * The shard-6 red at 094f390f7f: "FOLLOW! not offered on hostage 241 ... from [1083.0, 152.07, 1621.3]: 0: null no pick |
 * -3: null no pick | ..." -- the same 'no pick' at EVERY pitch, 13.2 u off. R4P-301's foot plant slides the feet on a
 * standing turn (`../e2e/turnWithinLaw` `turnToward`'s doc: a half turn 1.4-2.8 u), so a yaw taken once from the feet
 * BEFORE the turn sweeps its pitches beside the body after it; `hostageOrder.spec.ts` and `handsonActionOrder.spec.ts`
 * re-take the aim after the turn (`turnToward`), the rig did not.
 *
 * Held here on a stand-in page (as `e2eGameRow.test.ts` stands one in): its `evaluate` runs the read against a stubbed
 * `window.__viewer`; its body turns as `setCamera` asks and slides its feet as `turnToward.test.ts`'s fake body does --
 * 0.012 u a degree turned (`SLIDE_PER_DEG`: ~2.2 u for a half turn, inside the 1.4-2.8 u the runs saw), sideways along the
 * right of the facing the turn began from (a turn begins where `turnTo` reads the `pose`); its offer is FOLLOW! when the
 * look from the feet where they now stand meets the hostage's body -- within its half width (`HALF_WIDTH`: ~3.4 degrees
 * at 25 u, `turnWithinLaw`'s `AIM_SETTLED_DEG` doc) and between its top and its feet -- else 'no pick', as the page's
 * `HostagePage` says it; X let go with FOLLOW! offered makes the hostage follow this seat. The page's waits advance a
 * fake clock (`Date` only), so the turns run at the law's rate without sleeping.
 */
const SLIDE_PER_DEG = 0.012;       // turnToward.test.ts's: per degree of a standing turn, along the starting facing's right
const HALF_WIDTH = 25 * Math.tan((3.4 * Math.PI) / 180);   // ~1.49 u
const BODY_TOP = 10;               // a kneeling hostage's top over its feet (the instrument's own)
const EYE = 15.4;                  // the eye over the feet (c4Barricades' poses)
const SEAL_ID = 2;
const HOSTAGE_ID = 241;

const g = globalThis as unknown as { window?: unknown };

function standIn(feet: V3, yaw: number, hostageAt: V3) {
  const body = { feet: [...feet] as V3, yaw, pitch: 0, from: yaw };
  const hostage = { id: HOSTAGE_ID, alive: true, ai: 0, leader: null as number | null, unit: 0 };
  /** The ray from the eye where the feet now stand, at the look, against the hostage's body. */
  const onBody = (): boolean => {
    const d = Math.hypot(hostageAt[0] - body.feet[0], hostageAt[2] - body.feet[2]);
    const off = Math.abs(turnOf(body.yaw, yawToward(body.feet, hostageAt)));
    const eye = body.feet[1] + EYE;
    const top = (Math.atan2(hostageAt[1] + BODY_TOP - eye, d) * 180) / Math.PI;
    const foot = (Math.atan2(hostageAt[1] - eye, d) * 180) / Math.PI;
    return off <= (Math.atan2(HALF_WIDTH, d) * 180) / Math.PI && body.pitch <= top && body.pitch >= foot;
  };
  const offer = () => (onBody() ? { hostage: HOSTAGE_ID, cmd: hostage.ai === HOSTAGE_FOLLOW_STATE ? 5 : ORDER_FOLLOW, text: 'FOLLOW!' } : null);
  g.window = {
    __viewer: {
      pose: () => { body.from = body.yaw; return { yaw: body.yaw, pitch: body.pitch }; },   // a turn begins here
      setCamera: (c: { yaw: number; pitch: number }) => {
        const d = turnOf(body.yaw, c.yaw), r = (body.from * Math.PI) / 180;
        const slide = SLIDE_PER_DEG * d;                       // the foot plant: the starting facing's right (-z at yaw 0)
        body.feet = [body.feet[0] + Math.cos(r) * slide, body.feet[1], body.feet[2] - Math.sin(r) * slide];
        body.yaw += d;
        body.pitch = c.pitch;
      },
      net: () => ({ id: SEAL_ID, feet: [...body.feet], offer: offer(), offerWhy: onBody() ? null : 'no pick', hostages: [{ ...hostage }] }),
    },
  };
  const page = {
    bringToFront: async () => undefined,
    evaluate: async <A, R>(fn: (a: A) => R, arg: A) => fn(arg),
    waitForTimeout: async (ms: number) => { vi.setSystemTime(Date.now() + ms); },
    keyboard: {
      down: async () => undefined,
      up: async (key: string) => { if (key === 'KeyX' && offer()?.cmd === ORDER_FOLLOW) { hostage.ai = HOSTAGE_FOLLOW_STATE; hostage.leader = SEAL_ID; } },
    },
  } as unknown as Page;
  return { page, body, hostage };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); delete g.window; });

describe('orderFollow: FOLLOW! aimed where the turn left the feet (#1092)', () => {
  // The shard's places: the SEAL at the stand, the hostage 13.2 u off, put on its route 5.6 u over the SEAL's floor.
  const hostageAt: V3 = [1095.85, 157.7, 1624.24];
  const stand: V3 = [1083.01, 152.07, 1621.3];
  const bearing = yawToward(stand, hostageAt);

  it('a SEAL arriving with his back to the hostage still orders it: the order taken, the hostage following him', async () => {
    const s = standIn(stand, bearing + 180, hostageAt);
    const out = await orderFollow(s.page, { id: HOSTAGE_ID, at: hostageAt });
    expect(out.offer).toMatchObject({ hostage: HOSTAGE_ID, cmd: ORDER_FOLLOW });
    expect([s.hostage.ai, s.hostage.leader]).toEqual([HOSTAGE_FOLLOW_STATE, SEAL_ID]);
  });

  it('from every arrival heading, the aim settles on the body before the sweep', async () => {
    for (const turn of [0, 45, 90, 135, 150, 180, -135, -90]) {
      const s = standIn(stand, bearing + turn, hostageAt);
      await orderFollow(s.page, { id: HOSTAGE_ID, at: hostageAt });
      expect([turn, s.hostage.ai]).toEqual([turn, HOSTAGE_FOLLOW_STATE]);
    }
  });
});
