// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * LATER 2002's review, Codex 2 on the callers (research 92 section 4 (e)): the door pick counts a looked-through hit on
 * ANY action's node as the eye query's action record (`FUN_005aa6e0` D:L464171-464194; r0004 `FUN_005b0370`
 * D4:L505234-505258), so every page that mounts the doors hands `DoorPage.setMap` the map's actions
 * (`MapMeta.actions`) -- without them only the doors are actions and a switch's pane in front of a door gives the door.
 * The mounts are pages (a canvas, a renderer, the match's client), so each caller's one line is pinned by its text;
 * `doorPageActions.test.ts` holds what `setMap`'s fourth argument does. Reading, pending review.
 */

const src = (file: string): string => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
/** The file's `doors.setMap(...)` calls, each on one line. */
const calls = (file: string): string[] => src(file).split('\n').filter((l) => /\bdoors\.setMap\(/.test(l)).map((l) => l.trim());

describe("LATER 2002 review, Codex 2: every page hands the map's actions to the door pick (DoorPage.setMap's 4th argument)", () => {
  it('/testroom (main.ts): the loaded map\'s actions', () => {
    const c = calls('main.ts');
    expect(c).toHaveLength(1);
    expect(c[0]).toContain('doors.setMap(map.doors, map.ground, map.ai, map.meta?.actions)');
  });

  it("the match (matchMount.ts): the match map's actions", () => {
    const c = calls('matchMount.ts');
    expect(c).toHaveLength(1);
    expect(c[0]).toContain('doors.setMap(m.doors, m.ground, m.ai, m.meta?.actions)');
  });

  it("Lite's walking world (xboxPrototype/walkingWorld.ts): the map's actions, no AI maps as before", () => {
    const c = calls('xboxPrototype/walkingWorld.ts');
    expect(c).toHaveLength(1);
    expect(c[0]).toContain('doors.setMap(d.map.doors, d.map.ground, undefined, d.map.meta?.actions)');
  });

  it("the Forge's walk (forge/page.ts): a map base's actions (matched by path, so the remapped hull's owners do not matter)", () => {
    const c = calls('forge/page.ts');
    expect(c).toHaveLength(1);
    expect(c[0]).toMatch(/doors\.setMap\(.*doorsAfter\(c\.groundMap\.ground, c\.ground, mapDoors\) : mapDoors, c\.ground, undefined, base\.kind === 'map' \? c\.groundMap\.meta\?\.actions : undefined\);/);
  });
});
