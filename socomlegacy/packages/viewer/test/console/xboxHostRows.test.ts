// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveOptions, type OptionsDeps } from '../../src/console/adapters/options';
import { NEW_TAB_POINTER_WORDS, xboxHostPadWords } from '../../src/console/grammar';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { SKIP_MENU_ROW } from '../../src/console/skipMenu';
import { XBOX_HOST_DOWNLOAD_ROW, XBOX_HOST_GUIDE_ROW, type Adapters } from '../../src/console/state';
import { XBOX_HOST_ABOUT, xboxHostLinks } from '../../src/console/xboxHostLinks';
import { mountShell } from './shell';

/**
 * Lane X2 (the plan's section 1, product track, a browser adaptation with no original): Options > System offers the
 * Xbox host app as a quiet test download -- two launcher-only rows, the setup guide's and the app's, after the skip-menu
 * toggle and before the update notice's row, present only when the build carries both addresses (https only) and the
 * page runs on an Xbox. Cross opens the row's address in a new tab, as the Discord link does.
 */
const GUIDE = 'https://example.test/xbox/guide.html';
const DOWNLOAD = 'https://example.test/xbox/SocomXboxHost.zip';

let page: ConsolePage | null = null;
beforeEach(() => { localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

type Xbox = Pick<OptionsDeps, 'xboxHostLinks' | 'onXbox'>;
const deps = (x: Xbox): OptionsDeps => ({ signedIn: () => false, install: () => 'other', update: { waiting: () => true, restart: () => {} }, ...x });
const appRows = (x: Xbox) => liveOptions(() => {}, deps(x)).categories().find((c) => c.id === 'system')!.rows;   // LUI-2: System (was the tab id app)
const ids = (x: Xbox): string[] => appRows(x).map((r) => r.id);
const both = xboxHostLinks(DOWNLOAD, GUIDE);

describe('xboxHostLinks: the two build-time addresses, https only, both or none', () => {
  it('both https: both returned', () => {
    expect(both).toEqual({ download: DOWNLOAD, guide: GUIDE });
  });
  it('none, or only one: null', () => {
    expect(xboxHostLinks('', '')).toBeNull();
    expect(xboxHostLinks(DOWNLOAD, '')).toBeNull();
    expect(xboxHostLinks('', GUIDE)).toBeNull();
    expect(xboxHostLinks(undefined, undefined)).toBeNull();
  });
  it('an http:, javascript: or unparsable address refused', () => {
    expect(xboxHostLinks('http://example.test/x.zip', GUIDE)).toBeNull();
    expect(xboxHostLinks(DOWNLOAD, 'javascript:alert(1)')).toBeNull();
    expect(xboxHostLinks('not a url', GUIDE)).toBeNull();
  });
  it('the defaults are the build\'s defines: vitest defines none, so no links', () => {
    expect(xboxHostLinks()).toBeNull();
  });
});

describe('Options > System: the Xbox host app rows', () => {
  it('absent with no addresses (the public build), even on an Xbox', () => {
    const got = ids({ xboxHostLinks: null, onXbox: () => true });
    expect(got).not.toContain(XBOX_HOST_GUIDE_ROW);
    expect(got).not.toContain(XBOX_HOST_DOWNLOAD_ROW);
  });

  it('absent when only one address is set', () => {
    const got = ids({ xboxHostLinks: xboxHostLinks(DOWNLOAD, ''), onXbox: () => true });
    expect(got).not.toContain(XBOX_HOST_GUIDE_ROW);
    expect(got).not.toContain(XBOX_HOST_DOWNLOAD_ROW);
  });

  it('absent off an Xbox with both addresses', () => {
    const onXbox = vi.fn(() => false);
    const got = ids({ xboxHostLinks: both, onXbox });
    expect(onXbox).toHaveBeenCalled();
    expect(got).not.toContain(XBOX_HOST_GUIDE_ROW);
    expect(got).not.toContain(XBOX_HOST_DOWNLOAD_ROW);
  });

  it('an http: or javascript: address refused: rows absent', () => {
    for (const links of [xboxHostLinks('http://example.test/x.zip', GUIDE), xboxHostLinks(DOWNLOAD, 'javascript:alert(1)')]) {
      expect(ids({ xboxHostLinks: links, onXbox: () => true })).not.toContain(XBOX_HOST_GUIDE_ROW);
    }
  });

  it('on an Xbox with both: the guide then the app, between Remove downloaded content and the update row (LUI-2)', () => {
    const rows = appRows({ xboxHostLinks: both, onXbox: () => true });
    const got = rows.map((r) => r.id);
    expect(got).not.toContain(SKIP_MENU_ROW);                         // LUI-2: Skip menu is the Launcher tab row
    const at = got.indexOf('disc-kept');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(got.slice(at, at + 4)).toEqual(['disc-kept', XBOX_HOST_GUIDE_ROW, XBOX_HOST_DOWNLOAD_ROW, 'update-restart']);
    const guide = rows[at + 1]!;
    const app = rows[at + 2]!;
    expect(guide).toMatchObject({ label: 'Xbox app setup guide (test build)', action: 'Open', about: XBOX_HOST_ABOUT, note: GUIDE, opens: GUIDE, launcherOnly: true });
    expect(app).toMatchObject({ label: 'Xbox app (test build)', action: 'Download', about: XBOX_HOST_ABOUT, note: DOWNLOAD, opens: DOWNLOAD, launcherOnly: true });
    expect(XBOX_HOST_ABOUT).toBe('A test build for Xbox Developer Mode. Installed from a PC. Expect rough edges.');
  });
});

describe('Cross on a row opens its address in a new tab (the Discord link\'s pattern)', () => {
  function boot(): ConsolePage['ctl'] {
    const notify = (): void => { page?.render(); };
    const options = liveOptions(notify, deps({ xboxHostLinks: both, onXbox: () => true }));
    const A: Adapters = { ...sampleAdapters(), options };
    page = bootConsole(document, window, A, { keymap: false });
    return page.ctl;
  }

  // The controller's ruling (product-track taste): on an Xbox the pad is the input and the app is installed from a PC, so
  // a pad's Cross never says "use the pointer or a key" -- it shows the address itself, to be opened on a PC.
  it('a key\'s Cross opens each row\'s address with noopener; a pad\'s shows the address for a PC and opens nothing', () => {
    const ctl = boot();
    ctl.doAct('opt:system'); page!.render();
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const rows = ctl.A.options.categories().find((c) => c.id === 'system')!.rows.map((r) => r.id);
    const cases = [[XBOX_HOST_GUIDE_ROW, GUIDE, `Open this on a PC: ${GUIDE}`], [XBOX_HOST_DOWNLOAD_ROW, DOWNLOAD, `Download this on a PC: ${DOWNLOAD}`]] as const;
    for (const [id, url, words] of cases) {
      open.mockClear();
      ctl.S.input = 'pad';
      ctl.S.opt.row = rows.indexOf(id);
      ctl.press('cross');
      expect(open).not.toHaveBeenCalled();
      expect(ctl.S.legendError).toBe(words);
      expect(ctl.S.legendError).not.toBe(NEW_TAB_POINTER_WORDS);
      expect(xboxHostPadWords(id, url)).toBe(words);
      ctl.keyGesture = true;
      try { ctl.press('cross'); } finally { ctl.keyGesture = false; }
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');
    }
  });
});
