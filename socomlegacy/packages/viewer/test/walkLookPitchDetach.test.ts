// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { FlyCamera } from '../src/camera';
import { closeAll, netPage, quad } from './helpers/netTwin';

/**
 * LATER 1578, the second reader's finding (4) on C112 (Codex, 2026-12-16; a browser adaptation, OT.R27: the page's own
 * netcode, no original): THE PITCH THE WEAPON CACHE IS CAST ALONG AFTER THE NET TAP IS DETACHED. Networked, the page's
 * walk steps its mover's cache look toward the command's own pitch each tick (`Walker.lookPitch`,
 * `WEAPON_CACHE_LOOK_ADAPTATION` 'law': `../src/net/cacheLook` `cacheLookStep`; was `WEAPON_CACHE_LOOK_PITCH_READING`);
 * when the client detaches its tap (`NetClient` -> `WalkMode.setNetTap(null)`: a left room, a closed socket) the
 * released walk carries on, and the cache must read the look the player holds NOW, not the last one the network laid.
 * A REAL WalkMode tapped by a REAL NetClient (`./helpers/netTwin`), synthetic ground, no game data.
 */
afterEach(closeAll);

describe('the cache\'s look pitch when the page\'s walk is released from the network (Codex on C112, finding 4)', () => {
  it('networked, the mover is handed the command\'s pitch; once the tap is detached and the player looks elsewhere, the mover is handed no stale pitch -- the cache reads the walk\'s own look', () => {
    const p = netPage([quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor')], [0, 0, 0], 'stand');
    const fly = (p.walk as unknown as { camera: FlyCamera }).camera;
    const run = (n: number): void => { for (let i = 0; i < n; i++) p.walk.frame(1 / 60); };
    fly.setPose({ pitch: 30 });
    run(40);
    const w = p.w(), networked = w.state.pitch;
    expect(w.lookPitch, 'networked: the command\'s own pitch is laid').not.toBeNull();
    expect(w.lookPitch!).toBeCloseTo(networked, 0);
    p.walk.setNetTap(null);                                        // as `NetClient` does when the seat leaves the room
    fly.setPose({ pitch: -20 });
    run(40);
    expect(Math.abs(w.state.pitch - networked), 'the released walk carries on: the look has moved').toBeGreaterThan(20);
    // What `Walker.weaponCacheInput` reads: the override when one is laid, else the mover's own pitch.
    expect(w.lookPitch ?? w.state.pitch, 'no pitch of the network\'s is left on the mover').toBeCloseTo(w.state.pitch, 6);
  });
});
