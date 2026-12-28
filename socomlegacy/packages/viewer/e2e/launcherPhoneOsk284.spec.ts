import { expect, test, type Page } from '@playwright/test';

/**
 * LATER 284 (iii) (the modern UI on phones; product track: a browser adaptation, the launcher's layout, nothing of the game).
 * On a touch device the launcher's own on-screen keyboard (`.cx-osk`) doubled the phone's: a tap on a field box focuses the
 * real input under it (a label's `for`), so the OS keyboard rises over a dialog that already spends ~226 px on its own
 * keys (the source review, finding 3). The main controller's rule: on a coarse pointer the launcher's keyboard is hidden
 * UNLESS a pad is in use -- a pad player on a phone still needs it. The console keeps the last device on <html data-input>
 * (`../src/console/render/frame.ts` writes it at each render: a tap makes it `pointer`, a pad press `pad`).
 *
 * THE PAD'S PRESS PATH (the cx-284 review, finding 1): a real Gamepad API pad, as console.spec's R1 case drives one -- a
 * standard-mapping pad stubbed on `navigator.getGamepads` before the page loads, polled by `../src/console/input.ts`'s
 * frame loop, so a press reaches the grammar's `padPress` (`../src/console/grammar.ts`), which marks the input `pad` AND
 * ends the sign-in's typing. A mapped KEY cannot stand for it here: after the tap the label's native input has the focus,
 * and the console's keyboard handler returns on a key aimed at a real field (input.ts `keyPress`: "the real fields type
 * natively", by the fields' ids), so the mode would stay
 * `pointer` and the case would time out on the mode, not bite on the keyboard. The case asserts the field's focus first.
 */
const SAMPLE = '/console?sample';
test.setTimeout(45_000);
test.use({ actionTimeout: 10_000 });

/** A standard-mapping pad on `navigator.getGamepads`, all buttons up, installed before the page's scripts (console.spec's). */
async function stubPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
    const pad = { id: 'e2e pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons };
    (window as unknown as { __pad: typeof pad }).__pad = pad;
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad], configurable: true });
  });
}
/** A pad button held down then let go (index 13: the D-pad's Down, `PADMAP`), a frame or more apart, as a press. */
async function padButton(page: Page, index: number): Promise<void> {
  const set = (down: boolean) => page.evaluate(([i, d]) => {
    const b = (window as unknown as { __pad: { buttons: { pressed: boolean; value: number }[] } }).__pad.buttons[i as number]!;
    b.pressed = d as boolean;
    b.value = d ? 1 : 0;
  }, [index, down] as const);
  await set(true);
  await page.waitForTimeout(120);
  await set(false);
}
/**
 * The tap's diagnostics (box osk284-2940b9060 failed with the focus on the persona tile and no record of why): an init script
 * logs each pointerdown, pointerup, click and focusin from the page's start -- its target, <html data-input> and whether the
 * keyboard's hiding was held (`data-osk-hold`, `../src/console/input.ts`) -- and `tapReport` reads it with the focus and the
 * field, so a red run explains itself. A test instrument only.
 */
async function logTaps(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: unknown[] = [];
    (window as unknown as { __taps: unknown[] }).__taps = log;
    const who = (t: EventTarget | null): string => {
      if (!(t instanceof Element)) return String(t);
      const id = t.id ? `#${t.id}` : '';
      const name = t.getAttribute('name') ? `[name=${t.getAttribute('name')}]` : '';
      const act = t.getAttribute('data-act') ? `[data-act=${t.getAttribute('data-act')}]` : '';
      const cls = typeof t.className === 'string' && t.className ? `.${t.className.trim().split(/\s+/).join('.')}` : '';
      return `${t.tagName.toLowerCase()}${id}${name}${act}${cls}`;
    };
    for (const type of ['pointerdown', 'pointerup', 'click', 'focusin']) {
      document.addEventListener(type, (e) => {
        const r = document.documentElement;
        const p = e as PointerEvent;
        log.push({ type, target: who(e.target), x: p.clientX, y: p.clientY, input: r.dataset.input, hold: r.hasAttribute('data-osk-hold'), t: Math.round(performance.now()) });
      }, true);
    }
  });
}
const tapReport = (page: Page) => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  const pw = document.querySelector<HTMLInputElement>('input[name="password"]');
  const box = pw?.closest('label');
  const r = box?.getBoundingClientRect();
  return {
    active: a ? { tag: a.tagName, id: a.id, name: a.getAttribute('name'), role: a.getAttribute('role'), act: a.dataset['act'] ?? null } : null,
    labelFor: box?.getAttribute('for') ?? null,
    input: pw ? { id: pw.id, connected: pw.isConnected, disabled: pw.disabled } : null,
    forMatches: !!pw && box?.getAttribute('for') === pw.id,
    boxRect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
    input_mode: document.documentElement.dataset.input,
    hold: document.documentElement.hasAttribute('data-osk-hold'),
    taps: (window as unknown as { __taps?: unknown[] }).__taps ?? [],
  };
});
const fieldFocused = (page: Page): Promise<boolean> => page.getByRole('dialog').evaluate((el: HTMLElement) => {
  const a = document.activeElement;
  return !!a && el.contains(a) && a.tagName === 'INPUT';
});

async function signIn(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SAMPLE);
  await expect(page.locator('#stage .cx-crossbar, #stage .cx-screen').first()).toBeVisible();
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog')).toBeVisible();
}
/**
 * The sign-in's TEXT field box (the password's), not the first field box -- that is the persona radio, whose tap focuses
 * the radio (box fix284b-953de52f4: `[active]` on the radio, the field never focused).
 */
const passwordBox = (page: Page) => page.getByRole('dialog').locator('.cx-field__box:has(input[name="password"])');

const oskShown = (page: Page): Promise<boolean> => page.getByRole('dialog').evaluate((el: HTMLElement) => {
  const k = el.querySelector<HTMLElement>('.cx-osk');
  return !!k && getComputedStyle(k).display !== 'none' && k.getBoundingClientRect().height > 0;
});

test.describe('LATER 284 (iii) the launcher keyboard on a touch phone at 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('after a tap the launcher keyboard is hidden (the phone has its own); after a pad press it is shown again', async ({ page }, testInfo) => {
    await stubPad(page);
    await logTaps(page);
    await signIn(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the emulated phone is a coarse pointer').toBe(true);
    // a tap: the input mode becomes the pointer's, and the label's native input has the focus (the phone's keyboard rises)
    await passwordBox(page).tap();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.input)).toBe('pointer');
    await testInfo.attach('tap-before-focus-poll', { contentType: 'application/json', body: JSON.stringify(await tapReport(page), null, 1) });
    try {
      await expect.poll(() => fieldFocused(page), { message: "the tap focused the field's native input", timeout: 10_000 }).toBe(true);
    } catch (e) {
      await testInfo.attach('tap-after-focus-poll', { contentType: 'application/json', body: JSON.stringify(await tapReport(page), null, 1) });
      throw e;
    }
    // The tap's own hold (`data-osk-hold`, input.ts) keeps the keyboard shown until that tap's click has landed (cleared the
    // task after it), so the hidden state is POLLED, not read once on the focus's frame (box fix284c-1ab5bb902: the focus
    // passed, a single read on the same frame still saw the hold). The hold's state goes in the attachment.
    const hold = (): Promise<string | undefined> => page.evaluate(() => document.documentElement.dataset.oskHold);
    let afterTap = true;
    try {
      await expect.poll(() => oskShown(page), { message: 'touch: the launcher keyboard hidden once the tap is done', timeout: 3_000 }).toBe(false);
      afterTap = false;
    } catch { /* asserted below, with the hold's state recorded */ }
    const holdAfterTap = await hold();
    await page.screenshot({ path: testInfo.outputPath('osk-after-tap.png') });
    // a real pad press (the D-pad's Down through the poll's padPress, above): the input mode becomes the pad's
    await padButton(page, 13);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.input)).toBe('pad');
    let afterPad = false;
    try {
      await expect.poll(() => oskShown(page), { message: 'a pad in use: the launcher keyboard shown', timeout: 3_000 }).toBe(true);
      afterPad = true;
    } catch { /* asserted below */ }
    await page.screenshot({ path: testInfo.outputPath('osk-after-pad.png') });
    await testInfo.attach('osk', { contentType: 'application/json', body: JSON.stringify({ afterTap, holdAfterTap: holdAfterTap ?? null, afterPad }) });
    expect(afterTap, 'touch: the launcher keyboard hidden').toBe(false);
    expect(afterPad, 'a pad in use: the launcher keyboard shown').toBe(true);
  });
});

test.describe('LATER 2966 the sign-in on a touch tablet types on its own keyboard at 1024x1366', () => {
  test.use({ viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: true });

  test('a tap on a coarse-pointer tablet: the field has the focus and the launcher keyboard is hidden, as on a phone', async ({ page }, testInfo) => {
    await signIn(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the emulated tablet is a coarse pointer').toBe(true);
    await passwordBox(page).tap();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.input)).toBe('pointer');
    await expect.poll(() => fieldFocused(page)).toBe(true);
    // Hidden, was shown: the owner, 2026-12-22, "tablet should use their own keyboards, for sure" (LATER 2966). Polled: the tap's hold.
    await expect.poll(() => oskShown(page), { message: 'a tablet: the launcher keyboard hidden after a tap', timeout: 3_000 }).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('osk-tablet-after-tap.png') });
  });
});

test.describe('LATER 2966 the sign-in with a mouse types on the real keyboard', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('a desktop pointer: after a click the field has the focus and the launcher keyboard is hidden', async ({ page }) => {
    await signIn(page);
    await passwordBox(page).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.input)).toBe('pointer');
    await expect.poll(() => fieldFocused(page)).toBe(true);
    // Hidden, was shown: the accepted sheet draws those keys for a pad only (`../src/console/signIn.css`, LATER 2966).
    await expect.poll(() => oskShown(page), { timeout: 3_000 }).toBe(false);
  });
});
