// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveAdapters } from '../../src/console/adapters';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { LAUNCH_SEND_ROW, SHARE_SEND_ROW, launchCheckRows } from '../../src/console/state';
import { mountShell } from './shell';
import { DEVICE_NOT_RIGHT_ROW } from '../../src/console/adapters/options';
import { GRAPHICS_BACKEND_KEY } from '../../src/graphicsBackend';

vi.mock('../../src/console/gameFiles', () => ({ gameFiles: () => undefined }));

/**
 * A build without the part that sends and asks for game files (`src/console/gameFiles.ts`): no way into it is drawn, an old
 * link opens the plain launcher, and central is never asked. A browser adaptation, product track.
 */
let page: ConsolePage | null = null, asked: string[] = [], dispose = (): void => {};
beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); asked = []; mountShell(document);
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => { asked.push(String(url)); return new Response('', { status: 503 }); }));
});
afterEach(() => { page?.dispose(); page = null; dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); history.replaceState(null, '', '/'); });

const WORDS = /game files|send disc|request game|discshare/i;
async function open(address: string): Promise<ConsolePage> {
  history.replaceState(null, '', address);
  const A = liveAdapters(document, window); dispose = () => { A.dispose(); };
  page = bootConsole(document, window, A, { keymap: false });
  await vi.advanceTimersByTimeAsync(3000);
  return page;
}
const drawn = (): string => document.body.innerHTML;

describe('a launcher without the game files\' part', () => {
  for (const [name, address] of [['the plain address', '/'], ['a sender\'s old link', '/?discshare=QX7K4M'], ['a host\'s old link', `/?discshare-host=${'tok_'.padEnd(24, 'x')}`]] as const) {
    it(`${name}: Home, nothing open over it, no word of it, no request`, async () => {
      const { ctl } = await open(address);
      expect(ctl.S.screen).toBe('home');
      expect([ctl.S.overlay, ctl.S.chk.open]).toEqual([null, false]);
      expect(ctl.A.discShare).toBeUndefined();
      expect(drawn()).not.toMatch(WORDS);
      expect(asked.filter((u) => u.includes('discshare'))).toEqual([]);
    });
  }

  it('Play\'s panel and the disc\'s menu end before its rows', async () => {
    const { ctl } = await open('/');
    ctl.S.chk = { open: true, row: 0, auto: true }; ctl.render();
    expect(document.querySelector('#stage [data-panel="launch"]'), 'the panel is drawn').not.toBeNull();
    expect(launchCheckRows(ctl.A)).toBe(LAUNCH_SEND_ROW);
    expect(drawn()).not.toMatch(WORDS);
    ctl.S.chk = { open: false, row: 0, auto: true }; ctl.render();
    document.querySelector('#legend .cx-mark[data-mark="disc"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect([...document.querySelectorAll('#legend .cx-srcmenu button')].map((o) => o.textContent)).toEqual(['DISC ISO', 'RETAIL DISC']);
    expect(drawn()).not.toMatch(WORDS);
  });

  it('Options has no row of it, and no row says a word of it', async () => {
    const { ctl } = await open('/');
    const rows = ctl.A.options.categories().flatMap((c) => c.rows);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.map((r) => r.id)).not.toContain(SHARE_SEND_ROW);
    expect(JSON.stringify(rows)).not.toMatch(WORDS);
  });

  it('nor the row under Detected in a browser once set up as an Xbox', async () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    const { ctl } = await open('/');
    const row = ctl.A.options.categories().flatMap((c) => c.rows).find((r) => r.id === DEVICE_NOT_RIGHT_ROW);
    expect(row, 'the row is there').toBeDefined();
    expect(JSON.stringify(row)).not.toMatch(WORDS);
  });
});
