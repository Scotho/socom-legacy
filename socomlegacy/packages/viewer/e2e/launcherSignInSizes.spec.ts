import { expect, test, type Page } from '@playwright/test';

/**
 * LATER 2966 (the owner, 2026-12-22, of the new sign-in form: "I assume you made one that was compatible with multiple
 * resolutions. And if so, yes"; product track, a browser adaptation: no disc, game or server needed). At every phone and
 * tablet size, both ways, with the device's keyboard up, with large text and with a notch, each control of the form is
 * reached by scrolling the dialog, lies whole inside what is visible, covers no other and cuts none of its words.
 *
 * The device's keyboard is an arrangement: Chromium raises none under a test, so `visualViewport` is replaced by one that
 * shrinks to what a keyboard leaves while the layout viewport stays, as iOS and Android do. The notch is Chromium's own
 * safe-area override. What a real keyboard leaves is only a real phone's to say.
 *
 *   E2E_PORT=5304 npx playwright test --config playwright.launcher.config.ts packages/viewer/e2e/launcherSignInSizes.spec.ts
 */
test.setTimeout(90_000);
test.use({ actionTimeout: 10_000, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

/** Width, height upright; the height a keyboard leaves upright and sideways (about 40 and 45 per cent taken on a phone, 35 and 50 on a tablet). */
const DEVICES: [string, number, number][] = [
  ['the smallest phone', 320, 568], ['small Android', 360, 640], ['iPhone SE', 375, 667], ['iPhone', 390, 844], ['Pixel', 412, 915], ['large iPhone', 430, 932],
  ['7 inch tablet', 600, 960], ['iPad mini', 768, 1024], ['iPad Air', 820, 1180], ['iPad Pro', 1024, 1366],
];
const left = (w: number, h: number): number => Math.round(h * (Math.min(w, h) >= 600 ? (w > h ? 0.5 : 0.65) : w > h ? 0.5 : 0.58));

async function open(page: Page, w: number, h: number): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(() => {
    const real = window.visualViewport!;
    const vv = new EventTarget() as EventTarget & Record<string, number>;
    let cover = 0;
    Object.defineProperties(vv, {
      width: { get: () => real.width }, height: { get: () => real.height - cover }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 },
    });
    real.addEventListener('resize', () => vv.dispatchEvent(new Event('resize')));
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    (window as unknown as { __cover(px: number): void }).__cover = (px) => { cover = px; vv.dispatchEvent(new Event('resize')); };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/console?sample');
  await expect(page.locator('#stage .cx-crossbar, #stage .cx-screen').first()).toBeVisible();
  // signed out by the prototype's states (P, Down, Cross), then Triangle's sign-in, as launcherPhoneLr38.spec does
  for (const k of ['p', 'ArrowDown', 'Enter', 'Escape', 't']) await page.keyboard.press(k);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // an empty form sent: its error line; then a finger on the field
  await dialog.locator('.cx-field__box:has(input[name="password"])').tap();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.input)).toBe('pointer');
  await dialog.locator('.cx-signin__submit').tap();
  await expect(dialog.locator('#si-error')).not.toBeEmpty();
}
const cover = (page: Page, px: number): Promise<void> => page.evaluate((n) => { (window as unknown as { __cover(px: number): void }).__cover(n); }, px);

/** Every fault of the dialog as it stands: an empty list is a form that holds. */
const faults = (page: Page, safe: { top: number; right: number; bottom: number; left: number }): Promise<string[]> => page.getByRole('dialog').evaluate((el: HTMLElement, inset) => {
  const out: string[] = [];
  const vv = window.visualViewport!;
  const see = { top: Math.max(0, inset.top), left: inset.left, right: vv.width - inset.right, bottom: vv.height - (vv.height < innerHeight - 1 ? 0 : inset.bottom) };
  const name = (e: Element): string => `${e.tagName.toLowerCase()}.${(e.getAttribute('class') ?? '').split(' ')[0]}#${e.id || (e.textContent ?? '').trim().slice(0, 24)}`;
  const shown = (e: Element): boolean => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden'; };
  const d = el.getBoundingClientRect();
  if (d.top < see.top - 1 || d.bottom > see.bottom + 1 || d.left < see.left - 1 || d.right > see.right + 1) out.push(`the dialog ${JSON.stringify([d.left, d.top, d.right, d.bottom].map(Math.round))} outside ${JSON.stringify([see.left, see.top, see.right, see.bottom].map(Math.round))}`);
  if (el.scrollWidth > el.clientWidth + 1) out.push(`the dialog runs ${el.scrollWidth - el.clientWidth} px off its side`);
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push('the page scrolls sideways');
  const parts = [...el.querySelectorAll('button, .cx-field__box, #si-error, .cx-dialog__title')].filter(shown);
  const at = el.scrollTop;
  for (const p of parts) {
    p.scrollIntoView({ block: 'nearest' });
    const r = p.getBoundingClientRect(), box = el.getBoundingClientRect();
    if (r.height <= box.height && (r.top < Math.max(box.top, see.top) - 1 || r.bottom > Math.min(box.bottom, see.bottom) + 1)) out.push(`${name(p)} cannot be brought whole into view`);
    if (r.height > box.height) out.push(`${name(p)} is taller than the dialog`);
    if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${name(p)} outside the dialog's sides`);
    if (p.scrollWidth > p.clientWidth + 1 && p.clientWidth > 0) out.push(`${name(p)} cuts its words by ${p.scrollWidth - p.clientWidth} px`);
    if (p.matches('button, .cx-field__box')) {
      if (r.height < 43.5) out.push(`${name(p)} is ${Math.round(r.height)} px high, under a finger's 44`);
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || !(p.contains(hit) || hit.contains(p))) out.push(`${name(p)} is covered by ${hit ? name(hit) : 'nothing on the page'}`);
    }
    if (parseFloat(getComputedStyle(p).fontSize) < 12) out.push(`${name(p)} reads at ${getComputedStyle(p).fontSize}`);
  }
  const boxes = parts.map((p) => ({ p, r: p.getBoundingClientRect() }));
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.p.contains(b.p) || b.p.contains(a.p)) return;
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 1 && h > 1) out.push(`${name(a.p)} over ${name(b.p)}`);
  }));
  el.scrollTop = at;
  return out;
}, safe);
const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

for (const [device, short, long] of DEVICES) for (const [w, h] of [[short, long], [long, short]] as const) {
  test(`${device} ${w}x${h}: whole, with the keyboard up, with large text, with a notch`, async ({ page }, testInfo) => {
    await open(page, w, h);
    const seen: Record<string, string[]> = {};
    const shot = (what: string): Promise<unknown> => page.screenshot({ path: testInfo.outputPath(`signin-${w}x${h}-${what}.png`) });
    seen['plain'] = await faults(page, NONE);
    await shot('plain');
    // the keyboard up over the field in use
    await page.getByRole('dialog').locator('.cx-field__box:has(input[name="password"])').tap();
    await cover(page, h - left(w, h));
    seen['keyboard'] = await faults(page, NONE);
    await page.locator('#cx-password').focus();
    const field = await page.locator('.cx-field__box:has(#cx-password)').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, window.visualViewport!.height]; });
    if (field[0]! < -1 || field[1]! > field[2]! + 1) seen['keyboard']!.push(`the field in use at ${field.map(Math.round).join(', ')} is not in view`);
    await page.screenshot({ path: testInfo.outputPath(`signin-${w}x${h}-keyboard.png`), clip: { x: 0, y: 0, width: w, height: left(w, h) } });
    await cover(page, 0);
    // large text: the launcher's own Interface size at its top, 130 per cent
    await page.evaluate(() => { document.documentElement.style.setProperty('--cx-text-scale', String(1.3 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cx-text-scale')) || 1))); });
    seen['large text'] = await faults(page, NONE);
    await cover(page, h - left(w, h));
    seen['large text, keyboard'] = await faults(page, NONE);
    await shot('large');
    await cover(page, 0);
    await page.evaluate(() => { document.documentElement.style.removeProperty('--cx-text-scale'); });
    // a notch: an iPhone's insets, upright and sideways
    const safe = w > h ? { top: 0, right: 59, bottom: 21, left: 59 } : { top: 59, right: 0, bottom: 34, left: 0 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: safe } as never);
    seen['notch'] = await faults(page, safe);
    await testInfo.attach('faults', { contentType: 'application/json', body: JSON.stringify(seen, null, 1) });
    console.log(`SIZE ${w}x${h} ${JSON.stringify(seen)}`);
    expect(Object.entries(seen).flatMap(([k, f]) => f.map((x) => `${k}: ${x}`))).toEqual([]);
  });
}
