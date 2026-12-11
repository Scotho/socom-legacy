// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindFullscreenButton, FULLSCREEN_BUTTON_MARKUP, mountMobileFullscreen } from '../src/mobileFullscreen';
import { decodeLayout, mountMobileLayout, readMobileLayout, saveMobileLayout } from '../src/mobileLayout';
import { openMobileLayoutEditor } from '../src/mobileLayoutEditor';

let cleanup = () => {};
beforeEach(() => { document.body.innerHTML = ''; document.body.className = ''; localStorage.clear(); });
afterEach(() => { cleanup(); cleanup = () => {}; vi.restoreAllMocks(); document.body.innerHTML = ''; document.body.className = ''; localStorage.clear(); });
function device(userAgent: string, platform: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
}
const iphones = [
  ['Safari', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 'iPhone'],
  ['Chrome', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/142.0 Mobile/15E148 Safari/604.1', 'iPhone'],
  ['desktop request', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15', 'iPhone'],
];
it.each(iphones)('omits the dedicated fullscreen widget on iPhone %s', (_name, ua, platform) => {
  device(ua!, platform!);
  cleanup = mountMobileFullscreen(document.body);
  expect(document.getElementById('fullscreen')).toBeNull();
  expect(document.querySelector('[data-fullscreen-status]')).toBeNull();
});
it.each([
  ['Android phone', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/142.0 Mobile Safari/537.36', 'Linux armv8l'],
  ['Android tablet', 'Mozilla/5.0 (Linux; Android 15; Tablet) Chrome/142.0 Safari/537.36', 'Linux armv8l'],
  ['iPad', 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', 'iPad'],
  ['desktop-mode iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15', 'MacIntel'],
  ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15', 'MacIntel'],
  ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0 Safari/537.36', 'Win32'],
])('keeps the fullscreen widget on %s even if the API is unavailable', (_name, ua, platform) => {
  device(ua!, platform!);
  cleanup = mountMobileFullscreen(document.body);
  expect(document.getElementById('fullscreen')).not.toBeNull();
});
it('removes the existing test-room fullscreen button on iPhone too', () => {
  device(iphones[0]![1]!, 'iPhone');
  document.body.innerHTML = FULLSCREEN_BUTTON_MARKUP;
  cleanup = bindFullscreenButton(document.getElementById('fullscreen') as HTMLButtonElement);
  expect(document.getElementById('fullscreen')).toBeNull();
});
it('preserves Menu positions alongside existing controls in both orientations', () => {
  const raw = { version: 1, landscape: { 'touch-menu': { x: 0.3, y: 0.2 }, 'tw-r1': { x: 0.7, y: 0.8 } }, portrait: { 'touch-menu': { x: 0.8, y: 0.4 } } };
  const layout = decodeLayout(JSON.stringify(raw));
  expect(layout).toEqual(raw);
  expect(saveMobileLayout(layout)).toBe(true);
  expect(readMobileLayout()).toEqual(raw);
});
it.each([['iPhone', true], ['Linux armv8l', false]])('the editor includes Menu and follows fullscreen visibility for %s', (platform, iphone) => {
  device(iphone ? iphones[0]![1]! : 'Android', platform as string);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
  if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {});
  cleanup = openMobileLayoutEditor(document, () => {}).dispose;
  const html = document.querySelector('iframe')!.srcdoc;
  expect(html).toContain('id="touch-menu"');
  expect(html.includes('id="fullscreen"')).toBe(!iphone);
});

it('keeps a saved Inventory position while spectating and restores its default on Reset', async () => {
  document.body.className = 'touch is-walking';
  document.body.innerHTML = '<div id="touch-walk"><button id="tw-weapons">INV</button></div>';
  const inv = document.getElementById('tw-weapons')!;
  vi.spyOn(inv, 'getBoundingClientRect').mockReturnValue({ width: 72, height: 36 } as DOMRect);
  const layout = decodeLayout(JSON.stringify({ version: 1, landscape: { 'tw-weapons': { x: 0.4, y: 0.3 } } }));
  expect(layout.landscape['tw-weapons']).toEqual({ x: 0.4, y: 0.3 });
  expect(saveMobileLayout(layout)).toBe(true);
  cleanup = mountMobileLayout(document.body, () => {});
  await vi.waitFor(() => expect(inv.style.position).toBe('fixed'));
  const saved = inv.style.cssText;
  document.body.className = 'touch is-inv-shown';
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(inv.style.cssText).toBe(saved);
  expect(saveMobileLayout({ version: 1, landscape: {}, portrait: {} })).toBe(true);
  expect(inv.style.cssText).toBe('');
});
