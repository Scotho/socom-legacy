import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { GAME_FRAME_DT, THROW_POWER_DEAD_FRAMES_READING } from '@s2u/scene';
// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';
import { BLIND_GLOW, blindGlow } from '../src/flash';
import { TEST_ROOM } from './urls';
import { holdReleased } from './loadHold';

/**
 * The frag grenade on Frostfire (socomlegacy/docs/research/85): from spawn A, walking, a full throw (the button held a
 * second) leaves the standing hand at `ComputeMaxVel`'s speed, arcs over the map's hull, bounces, lies still and goes
 * off 3 s after it left the hand; a light one is an underhand toss. The screenshots are the evidence: the arc (the
 * debug trail, seen from beside it) and the explosion.
 */

const SCREENS = fileURLToPath(new URL('../../../test-fixtures/screens/grenade', import.meta.url));
const SPAWN_A: [number, number, number] = [796, 100, 614];
const EYE = 15.4;
const REST_PITCH = -9.167;

const settle = (page: Page): Promise<void> => page.evaluate(
  () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
);

test('walk mode on Frostfire: a held throw arcs, bounces, rests and explodes at 3 s; a light one is a toss', async ({ page }) => {
  mkdirSync(SCREENS, { recursive: true });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || (m.type() === 'warning' && /GL_INVALID|WebGPU.*(error|fail)/i.test(m.text()))) problems.push(`console: ${m.text()}`);
  });

  // Web sprint 4 M7 (spec W4.R5): the pouch is the loadout's three equipment slots -- the M67, the HE and the AN-M8 here
  // (the M4A1 of mp2_seal1 kept); the flashbang and the claymore have their own kit, the test below.
  await page.goto(`${TEST_ROOM}?mode=play&fly&devmode&kit=54,15,121,126,122`);
  const status = page.locator('#status');
  await expect(status).toContainText('triangles');
  await page.locator('#maps').selectOption('RUN/MP2.ZDB');
  await expect(status).toContainText('FROSTFIRE (MP2)');
  await expect(status).toContainText('triangles');
  // Fold 3 (E2): the loading screen's hold swallows keys and refuses the trigger until its lanes are in, and it outlasts
  // "triangles" (`./loadHold`; `../src/matchFirearm` `trigger`: `d.blocked()`). This spec never waited for it, and its
  // only trigger presses (the claymore's and its Detonator's, the second test) came to nothing with the hand ready and
  // no refusal in the thrower (folds 1 and 2) -- the one gate before the thrower those runs did not read (`loading`).
  await holdReleased(page);
  expect((await page.evaluate(() => window.__viewer.stats())).diagnostics).toEqual([]);
  const idle = await page.evaluate(() => window.__viewer.grenade());
  expect(idle.model).toBe(true);
  expect(idle.left).toBe(3);
  expect(idle.record).toMatchObject({ name: 'M67', fuse: 3, removal: 3.1, gravity: 98, explosionRadius: 150, explosionDamage: 10 });
  expect(idle.defaultMaterial).toBe('METAL_THICK');

  // Flying: nothing to throw from.
  expect(await page.evaluate(() => window.__viewer.throwGrenade(1))).toBeNull();

  // West-south-west of A the dock is open for a full throw's 600 units (the directions were scanned: most of the
  // others meet a container within 50).
  const stand = async (yaw: number, pitch: number): Promise<void> => {
    expect(await page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
    await page.evaluate(([x, y, z, eye, yaw, pitch]) => window.__viewer.setCamera({ x, y: y + eye, z, yaw, pitch }), [...SPAWN_A, EYE, yaw, pitch] as const);
    await page.evaluate(() => window.__viewer.walkFor(0.3, { forward: 0 }));
  };
  const lookAt = async (eye: number[], at: number[]): Promise<void> => {
    expect(await page.evaluate(() => window.__viewer.setMode('fly'))).toBe(true);
    const yaw = (Math.atan2(-(at[0]! - eye[0]!), -(at[2]! - eye[2]!)) * 180) / Math.PI;
    const pitch = (Math.atan2(at[1]! - eye[1]!, Math.hypot(at[0]! - eye[0]!, at[2]! - eye[2]!)) * 180) / Math.PI;
    await page.evaluate(([x, y, z, yaw, pitch]) => window.__viewer.setCamera({ x, y, z, yaw, pitch }), [eye[0]!, eye[1]!, eye[2]!, yaw, pitch] as const);
    await settle(page);
  };
  await stand(240, 12);
  await page.waitForTimeout(1500);
  await settle(page);
  await page.keyboard.press('Backquote');                    // the panel away: the picture is the evidence

  expect(await page.evaluate(() => window.__viewer.equipGrenade(true))).toBe(true);
  await settle(page);
  // The HUD's box: the M67's HUDW icon and its count (`hud.setWeaponIcon`, `IconTextureName grenade_frag_icon.tif`).
  await expect.poll(() => page.evaluate(() => window.__viewer.hud().model.weaponIcon)).toBe('grenade_frag_icon.tif');
  expect((await page.evaluate(() => window.__viewer.hud().model)).rounds).toBe(3);
  expect((await page.evaluate(() => window.__viewer.grenade())).inHand).toBe(true);   // on the right hand's held node
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-grenade-up.png') });
  await page.evaluate(() => window.__viewer.grenadeTrail(true));
  // Held a second and let go: the throw's clip plays on the body and the hand opens at its 0.46 (0.71 s in).
  expect(await page.evaluate(() => window.__viewer.throwGrenade(1, false))).toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().clip)).toBe('seal_throwgrenade');
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().lastThrow !== null), { timeout: 5_000 }).toBe(true);
  const thrown = (await page.evaluate(() => window.__viewer.grenade())).lastThrow;
  expect(thrown).not.toBeNull();
  expect(thrown!.clip).toBe('seal_throwgrenade');
  // LATER 1302 re-pin: a second's hold is the chase's exact per-second law past the hold's two dead game frames,
  // 1 - (1 - 3G)^(1 / G - 2) = 0.9477 (was 0.9576, LATER 1027's; before it the 60 Hz Euler step's 0.9539).
  expect(thrown!.power).toBeCloseTo(1 - (1 - 3 * GAME_FRAME_DT) ** (1 / GAME_FRAME_DT - THROW_POWER_DEAD_FRAMES_READING), 6);
  // It leaves the posed right hand (CZKit_TickExplosives' (2, 0, 0) in `rhand`), ComputeMaxVel's speed for that height.
  expect(thrown!.fromHand).toBe(true);
  const feet = (await page.evaluate(() => window.__viewer.feet()))!;
  const h = thrown!.from[1] - feet[1];
  expect(h).toBeGreaterThan(12);
  expect(thrown!.maxSpeed).toBeCloseTo(600 / (0.707107 * Math.sqrt(((h + 600) * 2) / 98)), 0);
  expect(thrown!.speed).toBeCloseTo(thrown!.maxSpeed, 3);
  const after = await page.evaluate(() => window.__viewer.grenade());
  expect(after.left).toBe(2);
  expect(after.live.length).toBe(1);

  // The arc from beside it, above the warehouse roofs: the debug trail drawn over the world.
  await page.waitForTimeout(2300);
  const from = thrown!.from, v = thrown!.velocity;
  const hv = Math.hypot(v[0], v[2]), dx = v[0] / hv, dz = v[2] / hv;
  const mid = [from[0] + dx * 230, from[1] + 40, from[2] + dz * 230];
  await lookAt([mid[0]! - dz * 360, mid[1]! + 200, mid[2]! + dx * 360], mid);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-full-throw-arc.png') });
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().explosions.length), { timeout: 10_000 }).toBe(1);
  const first = await page.evaluate(() => window.__viewer.grenade());
  expect(first.bounces.length).toBeGreaterThan(0);
  expect(first.explosions[0]!.radius).toBe(150);
  expect(first.explosions[0]!.damageToPlayer).toBe(0);            // the camera is flying: no SEAL on the ground

  // South-west, at the rest pitch: it comes down short, rolls to rest in the warehouse and goes off there.
  await stand(210, REST_PITCH);
  // Settled as before the first throw (the body standing in its idle, the hand ready again after the first throw's
  // clip): the throw leaves the posed hand, so a pose still on its way in sent the frag elsewhere on a loaded host --
  // it rolled on to its fuse and never rested (the 2026-10-01 runs).
  await expect.poll(() => page.evaluate(() => window.__viewer.stats().anim?.clip ?? null), { timeout: 30_000 }).toBe('seal_stand');
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 30_000 }).toBe('ready');
  await page.waitForTimeout(1500);
  await settle(page);
  const second = await page.evaluate(() => window.__viewer.throwGrenade(1));
  expect(second).not.toBeNull();
  // Rest is a game-time fact (it rolls to rest inside its 3 s fuse); the wait is wall time, which a loaded host's slow
  // frames stretch past 5 s (the 2026-10-01 run). A frag that never rests is still red: gone at its blast, never 'rest'.
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().live.at(-1)?.state), { timeout: 30_000, intervals: [50] }).toBe('rest');
  const lie = (await page.evaluate(() => window.__viewer.grenade())).live.at(-1)!.pos;
  const ex = lie[0] - second!.from[0], ez = lie[2] - second!.from[2], el = Math.hypot(ex, ez);
  await lookAt([lie[0] - (ex / el) * 70, lie[1] + 55, lie[2] - (ez / el) * 70], [lie[0], lie[1] + 10, lie[2]]);
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().explosions.length), { timeout: 10_000 }).toBe(2);
  await page.waitForTimeout(60);
  await settle(page);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-explosion.png') });
  const boom = await page.evaluate(() => window.__viewer.grenade());
  expect(boom.explosions[1]!.pos).toEqual(lie);
  expect(boom.explosions[1]!.material).toBe('METAL_THICK');         // Frostfire's DefaultMaterial, byte 0
  // EFFECTS (research 89 §13): the scorch is a decal like a bullet mark, modulated by the drawn floor's own vertex
  // colour under it -- never above unity on any map, so darker than the bare bitmap.
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().scorchShade), { timeout: 5_000 }).not.toBeNull();
  const scorchShade = (await page.evaluate(() => window.__viewer.grenade())).scorchShade!;
  for (const v of scorchShade.slice(0, 3)) { expect(v).toBeGreaterThan(0); expect(v).toBeLessThanOrEqual(1.001); }
  expect(Math.min(...scorchShade.slice(0, 3))).toBeLessThan(0.99);
  expect(boom.explosions[1]!.anim).toBe('frag_grenade_metal_thick');
  expect(boom.explosions[1]!.byEffects).toBe(true);                  // the game's own zAnim, through the effects
  // EFFECTS: the game's own explosion -- frag_grenade_metal_thick, then the frag_grenade it calls and its parts.
  const played = (await page.evaluate(() => window.__viewer.effects())).played;
  expect(played['frag_grenade_metal_thick']).toBe(1);
  expect(played['frag_grenade']).toBeGreaterThanOrEqual(1);
  expect(played['FRAG_sparks']).toBeGreaterThanOrEqual(1);
  expect((await page.evaluate(() => window.__viewer.effects())).particles).toBeGreaterThan(20);
  await page.waitForTimeout(500);
  await settle(page);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-explosion-smoke.png') });

  // PAR-20 D12 (research 256 s5): facing west from A the standing throw's clearance segment -- the hand behind the feet
  // to 15.75 ahead -- meets container_blue01's side 12 units off (the face fire.spec shoots; `grenade.test.ts` measures
  // it on the hull), so the release request refuses a full throw: nothing thrown, nothing spent, the grenade still up.
  await stand(90, REST_PITCH);
  expect(await page.evaluate(() => window.__viewer.selectItem('HE'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__viewer.hud().model.weaponIcon)).toBe('grenade_he_icon.tif');
  const before = await page.evaluate(() => window.__viewer.grenade());
  expect(await page.evaluate(() => window.__viewer.throwGrenade(1))).toBeNull();
  const refused = await page.evaluate(() => window.__viewer.grenade());
  expect(refused).toMatchObject({ item: 'HE', equipped: true, inHand: true, phase: 'ready', power: 0, thrown: before.thrown, leftByItem: before.leftByItem });
  expect(refused.live.length).toBe(before.live.length);
  expect(refused.lastThrow).toEqual(before.lastThrow);
  expect(refused.explosions.length).toBe(2);
  expect((await page.evaluate(() => window.__viewer.hud().model)).weaponIcon).toBe('grenade_he_icon.tif');

  // The HE (key 5): a hand grenade like the M67 (category 0x79: it bounces), off on its 3 s fuse -- thrown south-west,
  // where the segment is clear (as the frag's and the smoke's).
  await stand(210, REST_PITCH);
  const he = await page.evaluate(() => window.__viewer.throwGrenade(1));
  expect(he!.item).toBe('HE');
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().explosions.length), { timeout: 6_000 }).toBe(3);
  const heBoom = (await page.evaluate(() => window.__viewer.grenade())).explosions[2]!;
  expect(heBoom.radius).toBe(100);
  expect(heBoom.baseAnim).toBe('HE_grenade');
  expect(heBoom.byEffects).toBe(true);                        // the game's zAnim, through the effects
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 3_000 }).toBe('ready');   // the clip's tail

  // The AN-M8 (key 6): at 3 s the canister pours out its smoke, a screen for 40 s.
  await stand(210, REST_PITCH);
  expect(await page.evaluate(() => window.__viewer.selectItem('AN-M8'))).toBe(true);
  const smoke = await page.evaluate(() => window.__viewer.throwGrenade(0.5));
  expect(smoke!.item).toBe('AN-M8');
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().explosions.length), { timeout: 6_000 }).toBe(4);
  const smokeBoom = (await page.evaluate(() => window.__viewer.grenade())).explosions[3]!;
  expect(smokeBoom.detonation).toBe('smoke');
  expect(smokeBoom.damageToPlayer).toBe(0);
  const sf = (await page.evaluate(() => window.__viewer.feet()))!;
  const sp = smokeBoom.pos, sdx = sp[0] - sf[0], sdz = sp[2] - sf[2], sl = Math.hypot(sdx, sdz);
  await lookAt([sp[0] - (sdx / sl) * 110, sp[1] + 30, sp[2] - (sdz / sl) * 110], [sp[0], sp[1] + 15, sp[2]]);
  await page.waitForTimeout(5000);
  await settle(page);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-smoke.png') });

  // Peeking right (the traversal's lean, research 86): the throw is the lean's toss, from the lean's own clip.
  await stand(210, REST_PITCH);                              // back on foot after the smoke's picture
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 3_000 }).toBe('ready');
  expect(await page.evaluate(() => window.__viewer.selectItem('HE'))).toBe(true);
  await page.evaluate(() => { window.__viewer.setLean(1); });
  await expect.poll(() => page.evaluate(() => window.__viewer.traversal()?.peek ?? 0)).toBeGreaterThan(0.5);
  expect(await page.evaluate(() => window.__viewer.throwGrenade(1, false))).toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().clip)).toBe('seal_toss_rlean');
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().lastThrow?.clip), { timeout: 5_000 }).toBe('seal_toss_rlean');
  await page.evaluate(() => { window.__viewer.setLean(0); });
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 5_000 }).toBe('ready');
  expect(await page.evaluate(() => window.__viewer.selectItem('M67'))).toBe(true);

  // A light press aimed low: the underhand toss.
  // Its clip on the body, the camera pitched down over the SEAL to see it. The explosions' ten-second smoke is cleared
  // first: software-rendered in the headless browser it drops the frame rate below what the clip's timing assumes.
  await page.evaluate(() => window.__viewer.clearEffects());
  await stand(210, -35);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__viewer.throwGrenade(0.2, false))).toBeNull();   // LATER 1302: 0.2 s, was 0.1 (now under the abort)
  // The smoke still pours out behind (slow frames under SwiftShader): catch the clip mid-play by its phase.
  await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().clip)).toBe('seal_tossgrenade');
  await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().phase), { intervals: [50] }).toBeGreaterThan(0.25);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-toss-clip.png') });
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().lastThrow?.clip), { timeout: 5_000 }).toBe('seal_tossgrenade');
  const toss = (await page.evaluate(() => window.__viewer.grenade())).lastThrow!;
  expect(toss.toss).toBe(true);
  expect(toss.fromHand).toBe(true);
  // The last M67 gone: after the clip's tail the emptied M67 stays selected and in the hand, ready (research 361 s2: a
  // manual selection has no return marker, an empty grenade slot remains selected; its next trigger is refused).
  await expect.poll(() => page.evaluate(() => {
    const g = window.__viewer.grenade();
    return { phase: g.phase, equipped: g.equipped, held: g.held };
  }), { timeout: 5_000 }).toEqual({ phase: 'ready', equipped: true, held: 'M67' });
  expect((await page.evaluate(() => window.__viewer.grenade())).leftByItem).toMatchObject({ M67: 0, HE: 1, 'AN-M8': 2, Mark141: 0, Claymore: 0 });
  expect(problems).toEqual([]);
});

test('walk mode on Frostfire: the flashbang whites out by the game\'s rule; the claymore waits for its Detonator', async ({ page }) => {
  mkdirSync(SCREENS, { recursive: true });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // Web sprint 4 M7: the Mark141, the claymore (and its Detonator) and an M67 -- the kit's three equipment slots.
  // GLOW_TARGET_SCALE_ADAPTATION: the white-out's screenshot at the full glow target (SwiftShader would take half).
  await page.goto(`${TEST_ROOM}?mode=play&fly&devmode&kit=54,15,123,153,121&glowscale=full`);
  const status = page.locator('#status');
  await expect(status).toContainText('triangles');
  await page.locator('#maps').selectOption('RUN/MP2.ZDB');
  await expect(status).toContainText('FROSTFIRE (MP2)');
  await expect(status).toContainText('triangles');
  // Fold 3 (E2): the loading screen's hold swallows keys and refuses the trigger until its lanes are in, and it outlasts
  // "triangles" (`./loadHold`; `../src/matchFirearm` `trigger`: `d.blocked()`). This spec never waited for it, and its
  // only trigger presses (the claymore's and its Detonator's, the second test) came to nothing with the hand ready and
  // no refusal in the thrower (folds 1 and 2) -- the one gate before the thrower those runs did not read (`loading`).
  await holdReleased(page);
  expect((await page.evaluate(() => window.__viewer.stats())).diagnostics).toEqual([]);
  const stand = async (yaw: number, pitch: number): Promise<void> => {
    expect(await page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
    await page.evaluate(([x, y, z, eye, yaw, pitch]) => window.__viewer.setCamera({ x, y: y + eye, z, yaw, pitch }), [...SPAWN_A, EYE, yaw, pitch] as const);
    await page.evaluate(() => window.__viewer.walkFor(0.3, { forward: 0 }));
  };
  const lookAt = async (eye: number[], at: number[]): Promise<void> => {
    expect(await page.evaluate(() => window.__viewer.setMode('fly'))).toBe(true);
    const yaw = (Math.atan2(-(at[0]! - eye[0]!), -(at[2]! - eye[2]!)) * 180) / Math.PI;
    const pitch = (Math.atan2(at[1]! - eye[1]!, Math.hypot(at[0]! - eye[0]!, at[2]! - eye[2]!)) * 180) / Math.PI;
    await page.evaluate(([x, y, z, yaw, pitch]) => window.__viewer.setCamera({ x, y, z, yaw, pitch }), [eye[0]!, eye[1]!, eye[2]!, yaw, pitch] as const);
    await settle(page);
  };
  await stand(210, REST_PITCH);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Backquote');                    // the panel away: the picture is the evidence

  // The Mark141 (key 7): 1.5 s, and the screen whites out by the game's rule of distance and facing.
  expect(await page.evaluate(() => window.__viewer.selectItem('Mark141'))).toBe(true);
  expect(await page.evaluate(() => window.__viewer.throwGrenade(0.3))).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.whiteOut().level), { timeout: 4_000 }).not.toBeNull();
  // The blind (PF-07b, research 202 §3.9): the TRUE_COLOR_SCALE wash under the BLUR3D glow; `opacity` is the glow's
  // FIX / 255 at `t`, the seconds since the flash (`src/flash.ts` `blindGlow`): rising to full over the first 0.2 s, then
  // held full to 8.2 s at level 3 and to 1.7 s at level 2 (zero at 4.2 s), and fading from 0.2 s at level 1 (zero at
  // 2.2 s). It is read here, at once, and held to the law at its own `t`: a read after the wait and the screenshot below
  // came about 3 s after the flash, where a level-2 glow is already fading by the law (0.46 and 0.43 were read there).
  const flashAt = await page.evaluate(() => window.__viewer.whiteOut());
  expect(flashAt.level).not.toBeNull();
  const flashBoom = (await page.evaluate(() => window.__viewer.grenade())).explosions[0]!;
  expect(flashBoom.detonation).toBe('flash');
  expect(flashBoom.flash).toBe(flashAt.level);
  const law = blindGlow(flashAt.level!, flashAt.t);
  expect({ passes: flashAt.passes, fix: flashAt.fix }).toEqual(law);
  expect(flashAt.opacity).toBe(law.fix / 255);
  // Inside the level's held window (`BLIND_GLOW`: from the fade-in's end to its `fadeout_normal`'s second key) the
  // frame is whited out in full; level 1 has no held window.
  const heldTo = BLIND_GLOW.fadeIn.seconds + BLIND_GLOW.fadeOut[flashAt.level!][1]![0];
  if (flashAt.level! >= 2 && flashAt.t >= BLIND_GLOW.fadeIn.seconds && flashAt.t <= heldTo) expect(flashAt.opacity).toBe(1);
  await page.waitForTimeout(300);
  await settle(page);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-flashbang-whiteout.png') });

  // The claymore (its kit slot: `4` here, or R2's inventory): R1 plays `Place claymore`
  // (seal_place_claymore) on the body; 1.3 s in the charge is down under the hand, facing the SEAL's way, and the
  // Detonator comes up; R1 with the Detonator sets it off (research 85 §9.7.1).
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 3_000 }).toBe('ready');
  await expect.poll(() => page.evaluate(() => window.__viewer.whiteOut().opacity), { timeout: 20_000 }).toBeLessThan(0.05);   // the flash gone
  expect(await page.evaluate(() => window.__viewer.selectItem('Claymore'))).toBe(true);
  expect(await page.evaluate(() => window.__viewer.selectItem('Detonator'))).toBe(false);   // none down yet
  await page.evaluate(() => { window.__viewer.trigger(true); window.__viewer.trigger(false); });
  try {
    await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().clip)).toBe('seal_place_claymore');
  } catch (e) {
    // E3 diagnostics (product track, the e2e harness): the main run and both fold-1 passes saw no place clip after the
    // press; what the hand, its gate and the thrower's own instrument (`__throwDiag`, THROW_DIAG_ADAPTATION) held then.
    const why = await page.evaluate(() => {
      const g = window.__viewer.grenade() as unknown as Record<string, unknown>;
      const hand = Object.fromEntries(Object.entries(g).filter(([k]) => k !== 'live' && k !== 'explosions'));
      const diag = (globalThis as unknown as { __throwDiag?: () => unknown }).__throwDiag;
      return { hand, gate: window.__viewer.weaponSelect().gate, loading: window.__viewer.loading(), armory: window.__viewer.armory().open, exchange: window.__viewer.weaponSelect().screen, zoom: window.__viewer.zoom().state, clip: window.__viewer.throwClip(), feet: window.__viewer.feet(), diag: diag ? diag() : 'none' };
    }).catch((err: unknown) => ({ evaluate: String(err) }));
    console.log(`GRENADE claymore: no place clip after the press -- ${JSON.stringify(why)}`);
    throw e;
  }
  await expect.poll(() => page.evaluate(() => window.__viewer.throwClip().phase), { intervals: [50] }).toBeGreaterThan(0.3);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-claymore-place-clip.png') });
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().leftByItem.Claymore), { timeout: 5_000 }).toBe(3);
  const set = await page.evaluate(() => window.__viewer.grenade());
  expect(set.held).toBe('Detonator');
  expect(set.placed).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__viewer.hud().model.weaponIcon)).toBe('detonator_icon.tif');
  const placed = set.live.find((l) => l.state === 'rest' && l.fuse > 1e6)!;
  expect(placed.pos[1]).toBeCloseTo(100, 1);                   // on Frostfire's floor, no rest lift (AD-4: FUN_005bc730; was 100.1)
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().phase), { timeout: 5_000 }).toBe('ready');
  await page.waitForTimeout(3000);
  expect((await page.evaluate(() => window.__viewer.grenade())).explosions.length).toBe(1);   // no fuse: it waits
  const cf = (await page.evaluate(() => window.__viewer.feet()))!;
  const cp = placed.pos, cdx = cp[0] - cf[0], cdz = cp[2] - cf[2], cl = Math.hypot(cdx, cdz) || 1;
  await lookAt([cp[0] + (cdx / cl) * 40, cp[1] + 25, cp[2] + (cdz / cl) * 40], [cp[0], cp[1], cp[2]]);
  await page.waitForTimeout(200);
  await settle(page);
  await page.locator('#view').screenshot({ path: join(SCREENS, 'frostfire-claymore-placed.png') });
  await stand(210, REST_PITCH);
  await page.evaluate(() => { window.__viewer.trigger(true); window.__viewer.trigger(false); });   // the Detonator
  await expect.poll(() => page.evaluate(() => window.__viewer.grenade().explosions.length), { timeout: 2_000 }).toBe(2);
  const clay = (await page.evaluate(() => window.__viewer.grenade())).explosions[1]!;
  expect(clay.item).toBe('Claymore');
  expect(clay.radius).toBe(250);
  expect((await page.evaluate(() => window.__viewer.grenade())).held).toBe('Claymore');   // back on the claymore
  expect(await page.evaluate(() => window.__viewer.selectItem('M67'))).toBe(true);

  expect(problems).toEqual([]);
});
