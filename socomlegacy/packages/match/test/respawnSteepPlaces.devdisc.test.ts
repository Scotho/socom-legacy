import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimMap } from '../../viewer/src/simMap';
import { fallDamageFraction } from '../../viewer/src/net/damage';
import { Walker, type WalkInput } from '../../viewer/src/mover';

/**
 * OT.R282, LATER 800: Death Trap's 48 respawn places, three of the SEALs' (13, 14, 15) on a slope the port's body slides on.
 * A body set on each place is left alone for ten seconds, then walks: it must be at rest on the ground, unhurt, and get
 * away. Kind of evidence: dev-disc, the port's own mover; nothing of the original is measured.
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const AHEAD: WalkInput = { forward: 1, right: 0, boost: false };

describe.skipIf(!process.env.SOCOM_DISC)('Death Trap\'s respawn places (dev-disc)', () => {
  it('from every one the body comes to rest on the ground, unhurt, and walks away', async () => {
    const map = await loadSimMap(new FsAssetSource(process.env.SOCOM_DISC!), 'RUN/MP11.ZDB');
    const rows: string[] = [], bad: string[] = [];
    for (const side of [0, 1] as const) {
      map.respawns.filter((s) => s.side === side).forEach((slot, n) => {
        const w = new Walker(map.grid), [x, y, z] = slot.position;
        const placed = w.place(x, y, z);
        let hurt = 0, last = w.landing, moving = 0;
        const step = (input: WalkInput): void => {
          w.tick(input);
          const l = w.landing;
          if (l && l !== last) { last = l; hurt = Math.max(hurt, fallDamageFraction(l.speed)); }
        };
        for (let i = 0; i < 600; i++) {
          const from = [w.state.x, w.state.y, w.state.z] as const;
          step(STILL);
          if (Math.hypot(w.state.x - from[0], w.state.y - from[1], w.state.z - from[2]) > 1e-3) moving = i + 1;
        }
        const slid = Math.hypot(w.state.x - x, w.state.y - y, w.state.z - z), rest = !w.airborne && moving < 540;
        const kept = w.saveState(), rx = w.state.x, rz = w.state.z;
        let away = 0;
        for (let d = 0; d < 8; d++) {
          w.restoreState(kept);
          w.state.yaw = d * 45;
          for (let i = 0; i < 180; i++) w.tick(AHEAD);   // a drop he walks off is not the place's
          away = Math.max(away, Math.hypot(w.state.x - rx, w.state.z - rz));
        }
        rows.push(`${side}/${n} slid ${slid.toFixed(1)} until tick ${moving} hurt ${hurt.toFixed(3)} away ${away.toFixed(0)}`);
        if (!placed || !rest || hurt > 0 || away < 50) bad.push(rows[rows.length - 1]!);
      });
    }
    console.log(rows.join('\n'));
    expect(rows).toHaveLength(48);
    expect(bad).toEqual([]);
  }, 120_000);
});
