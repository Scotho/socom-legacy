import { expect, type Page } from '@playwright/test';
// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';

/**
 * The key that unlocks the page's audio: `Pause`, bound to nothing in the viewer (no `'Pause'` code in `src/` -- only
 * button labels, `devPanel.ts:172` and `modern/replays/transport.ts` -- and no default bind in `controllerInput.ts`'s
 * bound-key reader, `camera.ts`'s `onKeyDown`, `main.ts`'s and `matchMount.ts`'s match keys, `menuInput.ts`'s
 * `MENU_KEYS_READING` or `console/input.ts`). Not `ScrollLock`: Chromium counts it a modifier, and a modifier's keydown
 * gives the page no user activation, so the `AudioContext` would stay suspended.
 */
export const AUDIO_UNLOCK_KEY = 'Pause';

/**
 * A test instrument (a browser adaptation, no original): unlocks the page's audio without taking the pointer lock.
 * #992 / LATER 1943: the specs' click at (610, 420) took the dev build's pointer lock (`src/camera.ts` `onPointerDown`),
 * and a later pointer move back to (0, 0) then turned the locked look 97.686 deg away (MP2's ladder offer lapsed).
 *
 * The audio unlocks on a keydown as on a press (`src/audio.ts` `unlockOn`: `pointerdown`, `pointerup`, `keydown`,
 * `touchend`, captured on the window), so a keydown of an unbound key unlocks it with no lock. Ahead of it the focused
 * element is blurred, as the click's `onPointerDown` did (`src/camera.ts`), so a control clicked before (the Local
 * switch) is not left focused under the later steps. Only if the key leaves the audio locked (a browser that gives a
 * keydown no activation) is the old click used, its lock released by `document.exitPointerLock()` and waited out.
 * Answers which way unlocked it, and logs it, so a run's record says which path ran.
 */
export async function unlockAudioWithoutLock(page: Page): Promise<'key' | 'click'> {
  await page.evaluate(() => { const el = document.activeElement; if (el instanceof HTMLElement && el !== document.body) el.blur(); });
  await page.keyboard.press(AUDIO_UNLOCK_KEY);
  let via: 'key' | 'click' = 'key';
  try {
    await expect.poll(() => page.evaluate(() => window.__viewer.audio().unlocked), { timeout: 5_000 }).toBe(true);
  } catch {
    via = 'click';
    await page.mouse.click(610, 420);
    await expect.poll(() => page.evaluate(() => window.__viewer.audio().unlocked)).toBe(true);
    // The lock is asked asynchronously (`src/pointerLock.ts` `requestLock`): let a grant land, then release it, asking
    // again on every poll so a grant that lands after the first release is released too.
    await page.waitForTimeout(250);
    await expect.poll(() => page.evaluate(() => { document.exitPointerLock(); return document.pointerLockElement === null; })).toBe(true);
  }
  console.log(`audio unlocked by the ${via === 'key' ? `${AUDIO_UNLOCK_KEY} key` : 'click, its pointer lock released'}`);
  expect(await page.evaluate(() => document.pointerLockElement === null), 'no pointer lock after the audio unlock (#992)').toBe(true);
  return via;
}
