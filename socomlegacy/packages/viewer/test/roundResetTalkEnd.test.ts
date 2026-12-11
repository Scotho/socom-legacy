// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * LATER 1525 (R4P-318's follow-up; research 227 s3, 101 s5): the HUD's round reset is a forced Chat-menu close. Online,
 * each round's reset `FUN_002a7d40` calls `FUN_001fb790` behind the online flag `DAT_0045a0c1`, with no seat test
 * (D:L149755-149758; r0004's twin 0x2a94f0 calls 0x1fb790 at 0x2a98b4, then 0x1fb420 at 0x2a98c0; r4 0x1fb9e8), and `FUN_001fb790` closes the menu with `FUN_00235300(0x413120, 0)` (D:L57725) -- the
 * death edge's close (D:L56643), which r0004 makes end a route-A talk (`FUN_002d1d20` D4:L181759-181763;
 * `TalkInput.closeMenu`). None of the close's 14 sites is on a spawn path, and `FUN_002a7d40`'s callers (D:L50946,
 * D:L51049, D:L75935) are round- and level-wide restarts. So the front end's match runs the Chat menu's forced close
 * (`taunts.reset()`, whose talk end `matchTaunts.test.ts` "R4P-318 (2)" holds) at `roundClear` -- every console's round
 * start, after the START menu's close and before `startMenu.roundStart()`, the reset's own order (D:L57716-57717,
 * D:L57725, then D:L149758) -- and NOT at `respawned`, a seat's own spawn,
 * which fires mid-round in a respawn game and never for a spectator or a ghost of the round (the fresh review's F1, F2).
 * A source check of which hook runs it; unit test, no browser.
 */
const mount = readFileSync(resolve(import.meta.dirname, '../src/matchMount.ts'), 'utf-8');

/** The body of the hook `name: () => { ... }`, braces matched (a reformat over lines changes nothing). */
function hookBody(src: string, name: string): string {
  const head = new RegExp(`\\b${name}: \\(\\) => \\{`, 'g');
  const bodies: string[] = [];
  for (const m of src.matchAll(head)) {
    let depth = 1, i = (m.index ?? 0) + m[0].length;
    const from = i;
    for (; i < src.length && depth > 0; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; }
    bodies.push(src.slice(from, i - 1));
  }
  expect(bodies, `one ${name} hook in matchMount.ts`).toHaveLength(1);
  return bodies[0]!;
}

describe('LATER 1525: the HUD round reset closes the Chat menu and ends a route-A talk', () => {
  it('roundClear (every console\'s round reset, FUN_001fb790) runs taunts.reset() between the START menu close and the round start', () => {
    const body = hookBody(mount, 'roundClear');
    const close = body.indexOf('startMenu.reset();'), chat = body.indexOf('taunts.reset();'), start = body.indexOf('startMenu.roundStart();');
    expect([close, chat, start].every((i) => i >= 0)).toBe(true);
    expect(close).toBeLessThan(chat);   // the START menu's close D:L57716-57717 before the Chat menu's D:L57725 (LATER 1542)
    expect(chat).toBeLessThan(start);   // FUN_001fb790 (D:L149757; r0004 0x2a98b4) before the round start FUN_001fb420 (D:L149758; r0004 0x2a98c0)
  });
  it('respawned (a seat\'s own spawn, mid-round too) does not: no close of the 14 is on a spawn path', () => {
    const body = hookBody(mount, 'respawned');   // exactly one hook of the name (hookBody); LATER 1542 moved its START close out
    expect(body).not.toContain('taunts.reset();');
  });
});
