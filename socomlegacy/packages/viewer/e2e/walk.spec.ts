import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';
import { scopeEye } from '../src/cameraRig';
import { TEST_ROOM } from './urls';
import { holdReleased } from './loadHold';
import { readHeadView } from './headViewRead';

/**
 * Walk mode on Frostfire (web sprint 1, W1.4 step 6): research 24 section 6.1's route from A's spawn to B's floor,
 * the mover driven through the debug hook, the floor checked at each leg's end, the door leaf between B's region
 * and the building met head on, and pictures on B's ramp and at the door. Web sprint 2 (W2.2b): the same route at
 * the game's speeds, `C` and the hook's stance, and a walk off the 142 deck that falls onto the 100 floor. W2.1: the
 * poses are the game's third-person camera now, and a picture at spawn A in the PS2 presentation stands beside the
 * console's own frame at spawn (`scripts/parity/refs/console_spawn_slot8.png`).
 *
 * The legs are driven with `walkFor`, which runs the mover's 60 Hz ticks at once rather than over frames: under
 * SwiftShader a frame can take longer than the page's 0.1 s cap on a frame's time, and a held key would then walk
 * a different distance on every host. The keys themselves are checked once, with a short hold of W.
 */

/** Screenshots are evidence, not fixtures: `socomlegacy/test-fixtures/` is git-ignored. */
const SCREENS = fileURLToPath(new URL('../../../test-fixtures/screens/walk', import.meta.url));
const CAMERA_SCREENS = fileURLToPath(new URL('../../../test-fixtures/screens/camera', import.meta.url));

/** Research 24 section 6.1: A's spawn to B's floor, the 20 waypoints, each with the floor its leg ends on. */
const ROUTE: [number, number, number][] = [
  [806, 100, 665], [806, 100, 712], [760, 100, 720], [745, 100, 720], [695, 100, 730], [690, 100, 780],
  [685, 100, 830], [718, 100, 872], [720, 100, 915], [720, 100, 960], [720, 100, 1005], [735, 100, 1055],
  [720, 100, 1100], [715, 100, 1155], [712, 100, 1190], [705, 100, 1223], [680, 102, 1223.5], [640, 122, 1223.5],
  [600, 142, 1223.5], [565, 142, 1235],
];
/** A's spawn (KNOWN section 1), the feet; a pose 15.4 over them drops the mover there (`walk.ts`'s `EYE_HEIGHT`). */
const SPAWN_A: [number, number, number] = [796, 100, 614];
const EYE = 15.4;
/** The game's camera standing at pitch 0 (`playerCamera.ts`): the target 21.484 over the feet, the eye 28.75 behind. */
const TARGET_STANDING = 21.484, BEHIND_LEVEL = 28.75;
/** LATER 1246: the eye-to-target length (28.75, `BEHIND_LEVEL` at pitch 0) and `camera_jiggle`'s largest downward pitch, rad. */
const EYE_TO_TARGET = 28.75, JIGGLE_PITCH_MAX = 8.87e-4;
/** At the spawn pitch `init_aim_pitch` -9.167: the eye 24.906 behind, 25.709 up standing and 19.603 crouched. */
const INIT_PITCH = -9.167, BEHIND_REST = 24.906, UP_STANDING = 25.709, UP_CROUCHED = 19.603;

/** Two frames with the pose in them before the canvas is worth photographing. */
const settle = (page: Page): Promise<void> => page.evaluate(
  () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
);

const setToggle = (page: Page, id: string, on: boolean): Promise<void> =>
  page.locator(`#${id}`).evaluate((el, checked) => {
    const box = el as HTMLInputElement;
    if (box.checked === checked) return;
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }, on);

/**
 * Steers the mover at (x, z) a tick at a time, facing it each tick and easing off as it nears, until the feet are
 * within 2 of it; the feet at the end, or null when 20 seconds of ticks did not get there.
 */
const steer = (page: Page, x: number, z: number): Promise<[number, number, number] | null> => page.evaluate(([tx, tz]) => {
  const v = window.__viewer;
  for (let i = 0; i < 1200; i++) {
    const f = v.feet();
    if (!f) return null;
    const d = Math.hypot(tx - f[0], tz - f[2]);
    if (d <= 2) return f;
    v.setCamera({ yaw: Math.atan2(-(tx - f[0]), -(tz - f[2])) * 180 / Math.PI, pitch: 0 });
    v.walkFor(1 / 60, { forward: Math.min(1, d / 10) });
  }
  return null;
}, [x, z] as const);

test('walks Frostfire from A\'s spawn to B\'s floor, and the door leaf stops it', async ({ page }) => {
  mkdirSync(SCREENS, { recursive: true });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || (m.type() === 'warning' && /GL_INVALID|WebGPU.*(error|fail)/i.test(m.text()))) {
      problems.push(`console: ${m.text()}`);
    }
  });

  // The kit these pins were measured on: the M4A1 SD, the Mark 23, the M67 and the HE, no 2X (W2.R4's), by the
  // developer's `&kit=` (README; the default spawn is the map's type's kit since web sprint 4).
  await page.goto(`${TEST_ROOM}?mode=play&fly&devmode&kit=62,15,121,126,255`);
  const status = page.locator('#status');
  await expect(status).toContainText('triangles');
  await page.locator('#maps').selectOption('RUN/MP2.ZDB');
  await expect(status).toContainText('FROSTFIRE (MP2)');
  await expect(status).toContainText('triangles');
  await holdReleased(page);                                   // the loading screen's hold (`./loadHold`)

  // G toggles the mode and the panel's Fly / Walk switch mirrors it; the switch drives it too. The picker keeps the focus
  // after a pick, and the keys ignore a SELECT (as a player's would reach the page after a click on the canvas).
  const fly = page.locator('#mode button[data-mode="fly"]');
  const walkButton = page.locator('#mode button[data-mode="walk"]');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('fly');
  await expect(fly).toHaveAttribute('aria-pressed', 'true');
  await expect(walkButton).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('KeyG');
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('walk');
  await expect(page.locator('#walk')).toBeChecked();
  await expect(walkButton).toHaveAttribute('aria-pressed', 'true');
  await expect(fly).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#keys-list')).toContainText(/W A S D\s*move/);
  await expect(page.locator('#keys-list')).not.toContainText('Double-tap W');
  await page.keyboard.press('KeyG');
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('fly');
  await expect(page.locator('#walk')).not.toBeChecked();
  await expect(fly).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#keys-list')).toContainText('Double-tap W');
  await expect(page.locator('#keys-list')).not.toContainText('jump');
  await walkButton.click();
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('walk');
  await expect(walkButton).toHaveAttribute('aria-pressed', 'true');
  await fly.click();
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('fly');
  await walkButton.click();
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('walk');

  // At A's spawn: the feet on the floor at 100, the game's camera behind them (W2.1): at pitch 0 and yaw 0 (facing
  // -z) the target 21.484 over the feet and the eye 28.75 behind it on +z.
  await page.evaluate(([x, y, z, eye]) => window.__viewer.setCamera({ x, y: y + eye, z, yaw: 0, pitch: 0 }), [...SPAWN_A, EYE] as const);
  const start = await page.evaluate(() => ({ feet: window.__viewer.feet(), pose: window.__viewer.pose(), camera: window.__viewer.camera() }));
  expect(start.feet).toEqual(SPAWN_A);
  expect(start.camera?.mode).toBe('third');
  expect(start.pose.y).toBeCloseTo(SPAWN_A[1] + TARGET_STANDING, 3);
  expect(start.pose.z).toBeCloseTo(SPAWN_A[2] + BEHIND_LEVEL, 3);
  // LATER 1246 (`camera_jiggle` on the map's `camera_effects` node, FUN_002998f0 D:L142020-142024, research 428 s8.6;
  // `cameraEffects.ts`, readings pending review): the drawn and aimed look -- the hook's `camera().target` -- is turned
  // about the eye by the node's sway, on a game-frame clock from the page world's autostart, so its height at this frame
  // depends on the sway's phase. The sway's pitch only turns the look DOWN, by at most k(1 + dt) = 8.87e-4 rad (k 0.05
  // degrees; the bodies seat's `cameraJiggle.test.ts` (b)): for a target 28.75 from the eye at most 0.0255 low, never
  // high. The feet and the pose above are exact and unturned. (Was: toBeCloseTo(SPAWN_A[1] + TARGET_STANDING, 3), red at
  // the v0.4.27 cut with 121.48250, 0.0015 low, moving run to run.)
  const targetDy = start.camera!.target[1] - (SPAWN_A[1] + TARGET_STANDING);
  expect(targetDy, 'the target never above the unturned height').toBeLessThanOrEqual(0.0005);
  expect(targetDy, "the target at most the sway's pitch low").toBeGreaterThanOrEqual(-(EYE_TO_TARGET * JIGGLE_PITCH_MAX + 0.0005));

  // The keys drive it: W held for a moment, facing waypoint 1, moves the feet toward it on the same floor.
  await page.evaluate(([x, z]) => window.__viewer.setCamera({ yaw: Math.atan2(-(x - 796), -(z - 614)) * 180 / Math.PI }), [806, 665] as const);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(600);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(600);                  // a full stick let go stops at once (FUN_00586c10's snap)
  const held = (await page.evaluate(() => window.__viewer.feet()))!;
  expect(Math.hypot(held[0] - SPAWN_A[0], held[2] - SPAWN_A[2])).toBeGreaterThan(2);
  expect(held[2]).toBeGreaterThan(SPAWN_A[2]);
  expect(held[1]).toBeCloseTo(100, 3);

  // The stance (W2.2b; owner, 2026-09-29): a tap of C toggles stand and crouch, a hold goes prone; the hook reads and
  // sets it. The tap acts at the release, a frame later. OT.R76 (2026-10-23, the default 'pop' mode): the double tap
  // retired, so from prone a C tap is the keys' rule (`KEY_STANCE`: crouch), pending under the drop's clip and taken at
  // its end (was, under OT.R67: a press from prone stood at once; pronePopWalk.test.ts pins this sequence).
  const stanceNow = () => page.evaluate(() => window.__viewer.stance());
  expect(await stanceNow()).toBe('stand');
  await page.keyboard.press('KeyC');
  await expect.poll(stanceNow).toBe('crouch');
  await page.keyboard.press('KeyC');
  await expect.poll(stanceNow).toBe('stand');
  await page.keyboard.down('KeyC');
  await expect.poll(stanceNow).toBe('prone');                     // at the 0.4 s hold, still down
  await page.keyboard.up('KeyC');
  await page.waitForTimeout(200);
  expect(await stanceNow()).toBe('prone');                         // the hold's release is no tap
  await page.keyboard.press('KeyC');
  await expect.poll(stanceNow).toBe('crouch');
  expect(await page.evaluate(() => window.__viewer.setStance('stand'))).toBe(true);
  // The Crouch -> Stand clip (0.65 s) runs out before the route: the stance word stand and the body's play the standing
  // idle (the probe the stance loop below waits on), polled -- never a fixed wait on a loaded host.
  await expect.poll(() => page.evaluate(() => ({ stance: window.__viewer.stance(), idle: /^idle:stand/.test(window.__viewer.stats().anim?.play ?? '') })),
    { timeout: 30_000, message: 'stood: the stance stand and the Crouch -> Stand clip ended (the standing idle playing)' }).toEqual({ stance: 'stand', idle: true });

  // The route, from the spawn again, at the game's 65 a second (the steer eases in over the last 10 units).
  await page.evaluate(([x, y, z, eye]) => window.__viewer.setCamera({ x, y: y + eye, z, yaw: 0, pitch: 0 }), [...SPAWN_A, EYE] as const);
  for (const [i, [x, y, z]] of ROUTE.entries()) {
    const feet = await steer(page, x, z);
    expect(feet, `leg ${i + 1} to (${x}, ${z})`).not.toBeNull();
    expect(Math.abs(feet![1] - y), `leg ${i + 1}: feet at ${feet![1]}, floor ${y}`).toBeLessThanOrEqual(1.5);
    test.info().annotations.push({ type: `leg ${i + 1}`, description: feet!.map((v) => v.toFixed(2)).join(', ') });
    if (i === 16) {
      // At the foot of B's ramp (research 24 section 6.1 waypoints 17-19, the centreline z 1223.5), looking up it.
      await page.evaluate(() => window.__viewer.setCamera({ yaw: 90, pitch: 0 }));
      await settle(page);
      await page.screenshot({ path: join(SCREENS, 'frostfire-walk-b-ramp.png') });
    }
  }

  // The door leaf `door_slab` (research 24 sections 0.3 and 7.2: x 576-589, z 1117-1118, y 142-165, closed): from
  // B's side, squarely in front of it, straight at it. It stops the feet short of its face -- SEGMENT-BODY (re-judged; was
  // a body's radius, 3.5, the disc's): where the centre line (1.1 x 1.4 r = 5.39, `FUN_0054aa30` D:L415166, D:L415235)
  // first crosses it, plus at most a tick's move -- the band of `walk.test.ts`'s unit twin. The original's square
  // stand-off is 5.34-5.40 (ac's r0004 capture, 2026-11-04, `climb-angle/RESULTS.md` ca-0-t1/t2); LATER 681 settled
  // 2026-11-28 as the old GAP test's instrument (`weaponLine.test.ts`). Measured: 1123.21 in Node, 1123.95 in the browser (B203 part 10).
  expect(await steer(page, 582.5, 1140)).not.toBeNull();
  await page.evaluate(() => window.__viewer.setCamera({ yaw: 0, pitch: 0 }));
  const door = await page.evaluate(() => { window.__viewer.walkFor(3, { forward: 1 }); return window.__viewer.feet(); });
  expect(door![2]).toBeGreaterThan(1118 + 4.5);
  expect(door![2]).toBeLessThan(1118 + 7.5);
  expect(door![1]).toBeCloseTo(142, 3);
  await settle(page);
  await page.screenshot({ path: join(SCREENS, 'frostfire-walk-door.png') });

  // The 142 deck east of A's spawn (x 630-675, z 725-815; W2.2b), walked toward its east side facing +x: its pipeworks
  // rail stops the feet on the deck -- SEGMENT-BODY (re-judged; was "walked off it, the feet fall 42"): `worldmodel/
  // pipeworks` stands a face toward -x at x 678.3, met at the feet + 6.5, and the segments meet it first -- the centre
  // line 5.39 ahead plus at most a tick's move, or the contact branch's look-ahead (`FUN_005483d0` D:L413686-413756) -- so
  // the body stays on the deck. The original's square stand-off is 5.34-5.40 (ac's r0004 capture, `climb-angle/RESULTS.md`
  // ca-0-t1/t2); LATER 681 settled 2026-11-28 (the old GAP's instrument). The page's twin of `walk.test.ts` "the 142 deck east of A's
  // spawn: its pipeworks rail stops the walk on the deck", its band and its sources; the fall's own time is tested there on
  // an open edge. Measured: 669.21 in the browser (90 ticks; 9.09 off the face, the look-ahead's side of the band).
  await page.evaluate(([eye]) => window.__viewer.setCamera({ x: 660, y: 142 + eye, z: 725, yaw: 270, pitch: 0 }), [EYE] as const);
  expect((await page.evaluate(() => window.__viewer.feet()))![1]).toBeCloseTo(142, 3);
  const railed = await page.evaluate(() => { window.__viewer.walkFor(1.5, { forward: 1 }); return window.__viewer.feet(); });
  expect(railed![0]).toBeGreaterThan(665);
  expect(railed![0]).toBeLessThan(678.3 - 5);
  expect(railed![1]).toBeCloseTo(142, 3);

  // Back to flying leaves the camera where the eye was.
  // Read and switched in one task: a frame between the two would move the walk's camera on by a tick.
  const swap = await page.evaluate(() => { const eye = window.__viewer.pose(); const ok = window.__viewer.setMode('fly'); return { eye, ok, after: window.__viewer.pose() }; });
  expect(swap.ok).toBe(true);
  expect(swap.after).toEqual(swap.eye);

  expect(problems).toEqual([]);
});

test('the game\'s camera at Frostfire\'s spawn A, in the PS2 presentation, beside the console\'s frame at spawn (W2.1)', async ({ page }) => {
  mkdirSync(CAMERA_SCREENS, { recursive: true });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || (m.type() === 'warning' && /GL_INVALID|WebGPU.*(error|fail)/i.test(m.text()))) {
      problems.push(`console: ${m.text()}`);
    }
  });
  // The kit these pins were measured on: the M4A1 SD, the Mark 23, the M67 and the HE, no 2X (W2.R4's), by the
  // developer's `&kit=` (README; the default spawn is the map's type's kit since web sprint 4).
  await page.goto(`${TEST_ROOM}?mode=play&fly&devmode&kit=62,15,121,126,255`);
  const status = page.locator('#status');
  await expect(status).toContainText('triangles');
  await page.locator('#maps').selectOption('RUN/MP2.ZDB');
  await expect(status).toContainText('FROSTFIRE (MP2)');
  await expect(status).toContainText('triangles');
  await holdReleased(page);                                   // the loading screen's hold (`./loadHold`)
  await setToggle(page, 'ps2look', true);

  // Walk, at A facing +z along research 24's route (yaw 180; nothing of the hull behind: the viewer's fixture test).
  // Entering walk sets the spawn pitch, init_aim_pitch -9.167; a pose without a pitch keeps it.
  expect(await page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
  for (const [stance, up, name] of [['crouch', UP_CROUCHED, 'crouched'], ['stand', UP_STANDING, 'standing']] as const) {
    // Placed first, then the stance: a pose from the hook stands the mover again and would cut the transition short.
    await page.evaluate(([x, y, z, e]) => window.__viewer.setCamera({ x, y: y + e, z, yaw: 180 }), [...SPAWN_A, EYE] as const);
    await page.evaluate((s) => window.__viewer.setStance(s), stance);
    // The camera stands on the live posed root (FUN_0029a950, research 80): wait out the stance transition's clip.
    // Standing, the idle's root is the bind's 11.484; crouched the game draws one of three idles at random (research
    // 80, CROUCH_IDLES), so the console's 19.603 over the root 5.504 is pinned in `test/playerCamera.test.ts` and here
    // the crouched eye is held to the crouch idles' band.
    await expect.poll(() => page.evaluate(() => window.__viewer.stats().anim?.play ?? ''), { timeout: 5_000 }).toMatch(stance === 'crouch' ? /^idle:crouch/ : /^idle:stand/);
    await settle(page);
    const seen = await page.evaluate(() => ({ camera: window.__viewer.camera(), reticle: window.__viewer.reticle(), body: window.__viewer.stats().body, feet: window.__viewer.feet()! }));
    // The feet where the stance left them: a transition carries the SEAL by its clip's root travel (research 80).
    const [fx, fy, fz] = seen.feet;
    expect(seen.camera!.mode).toBe('third');
    expect(seen.camera!.pitch).toBeCloseTo(INIT_PITCH, 6);
    expect(seen.camera!.eye[0]).toBeCloseTo(fx, 3);
    if (stance === 'crouch') {
      expect(seen.camera!.eye[1] - fy, name).toBeGreaterThan(up - 2.5);                                         // the three crouch idles' roots, drawn at random
      expect(seen.camera!.eye[1] - fy, name).toBeLessThan(up + 2.5);
      expect(fz - seen.camera!.eye[2], name).toBeCloseTo(BEHIND_REST, 0);
    } else {
      expect(seen.camera!.eye[1] - fy, name).toBeCloseTo(up, 1);          // the live idle root breathes by hundredths
      expect(fz - seen.camera!.eye[2], name).toBeCloseTo(BEHIND_REST, 1);
    }
    expect(seen.body?.visible).toBe(true);
    // The aim is on the view line: the reticle at the frame's centre, the console's 65 x 65 at (288, 192).
    expect(seen.reticle.visible).toBe(true);
    // At rest in third person the HUD's size is the stance's TargetMin halved (research 84: the M4A1 SD's 1 standing,
    // 0.75 crouched): the arms that many pixels further out.
    expect(seen.reticle.size).toBe(stance === 'crouch' ? 0.375 : 0.5);
    expect(seen.reticle.rect!.x).toBeCloseTo(288 - seen.reticle.size, 2);
    expect(seen.reticle.rect!.y).toBeCloseTo(192 - seen.reticle.size, 2);
    await page.locator('#view').screenshot({ path: join(CAMERA_SCREENS, `frostfire-ps2-spawn-a-${name}.png`) });
  }

  // No first-person key: V is not bound. First person is the zoom's first step (the owner, 2026-10-01), the scope the
  // next; both are the view from the head, the body not drawn.
  await page.keyboard.press('KeyV');
  await settle(page);
  expect((await page.evaluate(() => window.__viewer.camera()))!.mode).toBe('third');
  expect(await page.evaluate(() => window.__viewer.zoomIn())).toBe(1);
  // The view from the head is set by the page's next frame (`main.ts` `playLanes` -> `WalkMode.setScoped`), not by the
  // hook's step: wait on that state rather than a count of frames (a SwiftShader frame can outlast `settle`'s two).
  await expect.poll(() => page.evaluate(() => window.__viewer.camera()?.mode), { timeout: 5_000 }).toBe('scope');
  await settle(page);
  // LATER 2492 (#1090): the camera and the feet through `readHeadView` (`./headViewRead`): one still tick in the same task,
  // so the eye and the reported root stand on the same posed root (read after a frame that ran no tick, they did not).
  const first = { ...await page.evaluate(readHeadView), ...await page.evaluate(() => ({ body: window.__viewer.stats().body, z: window.__viewer.zoom(), anim: window.__viewer.stats().anim })) };
  expect(first.z.view).toBe('first');
  expect(first.camera!.mode).toBe('scope');
  // PF-05 (sprint 25): the eye is FUN_0029ae50's, the skeleton root + 4.4 (`cameraRig` `scopeEye`; research 180 §1.3,
  // 84 §11) -- 15.884 on the stance's 11.484 -- no longer the head volume's 18.3. The root is the live standing idle's
  // (`seal_stand`'s root moves between about 10.8 and 11.5 over its frames). The eye is placed each frame on the posed
  // root and the camera's root is its last tick's; `readHeadView` ticks once first, so the two are the same pose.
  const headOver = (c: { rootY: number }): number => scopeEye('stand', c.rootY)[1];
  expect(first.anim?.play).toMatch(/^idle:stand/);
  expect(first.camera!.eye[1] - first.feet[1]).toBeCloseTo(headOver(first.camera!), 1);
  expect(first.body?.visible).toBe(false);
  await page.locator('#view').screenshot({ path: join(CAMERA_SCREENS, 'frostfire-ps2-spawn-a-first-person.png') });
  expect(await page.evaluate(() => window.__viewer.zoomIn())).toBe(5);
  await settle(page);
  const scoped = { ...await page.evaluate(readHeadView), body: await page.evaluate(() => window.__viewer.stats().body) };   // #1090: as `first`
  expect(scoped.camera!.mode).toBe('scope');
  expect(scoped.camera!.eye[1] - scoped.feet[1]).toBeCloseTo(headOver(scoped.camera!), 1);   // the scope's eye is first person's (PF-05)
  expect(scoped.body?.visible).toBe(false);
  await page.locator('#view').screenshot({ path: join(CAMERA_SCREENS, 'frostfire-ps2-spawn-a-scope.png') });
  expect(await page.evaluate(() => window.__viewer.zoomOut())).toBe(1);
  expect(await page.evaluate(() => window.__viewer.zoomOut())).toBe(0);
  expect(problems).toEqual([]);
});

test('mode=play opens on foot: the first map walks once it is ready, and &fly (with devmode) keeps the free camera', async ({ page }) => {
  // `&nomatch`: the mode switch alone; the offline match is soloMatch.spec.ts's (review 2 m-24)
  await page.goto(`${TEST_ROOM}?map=MP2&mode=play&devmode&nomatch`);
  await expect(page.locator('#status')).toContainText('triangles');
  await expect.poll(() => page.evaluate(() => window.__viewer.mode()), { timeout: 60_000 }).toBe('walk');
  await page.goto(`${TEST_ROOM}?map=MP2&mode=play&fly&devmode`);
  await expect(page.locator('#status')).toContainText('triangles');
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => window.__viewer.mode())).toBe('fly');
});
