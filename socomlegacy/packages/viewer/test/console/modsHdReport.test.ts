// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleController, type Host } from '../../src/console/grammar';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, createState, homeItems, type Adapters, type ModsAdapter } from '../../src/console/state';
import { modsHtml } from '../../src/console/render/mods';
import { HD_REPORT_COPIED, HD_REPORT_COPY_ATTR, HD_REPORT_COPY_LABEL, HD_REPORT_NOT_COPIED, liveMods, type ModsRegistry } from '../../src/console/adapters/mods';
import type { ModsState } from '../../src/packs/modsState';

/**
 * HD-DIAG (the owner, 2026-12-08; a playtest instrument, a browser adaptation, product track): the MODS screen shows the HD
 * pack status line under the texture pack selector and a Copy report button; the copy writes the report inside the click,
 * and a refusal shows the report in a selectable field instead.
 */
function fakeRegistry(): ModsRegistry {
  const state: ModsState = { texture: null, models: { primary: false, second: false }, mods: { enabled: false, order: [], disabled: [] } };
  return {
    list: vi.fn(async () => []), remove: vi.fn(), importDrop: vi.fn(), subscribe: vi.fn(() => () => {}),
    modsState: { read: vi.fn(async () => state), setTexture: vi.fn(), setModel: vi.fn(), setMods: vi.fn(), subscribe: vi.fn(() => () => {}) },
    hd: { installFrom: vi.fn() },
  } as unknown as ModsRegistry;
}
function fakeReport(status = 'HD textures: 1,840 of 2,103 applied. 12 skipped: memory limit. 3 failed.') {
  const heard = new Set<() => void>();
  return { status: () => status, report: () => 'HD texture report\nline two', subscribe: (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; }, heard };
}
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
function setup(mods: ModsAdapter) {
  const A: Adapters = { ...sampleAdapters(), mods };
  const S = createState(A, 'page');
  const host: Host = { render: vi.fn(), announce: vi.fn(), fit: vi.fn(), close: vi.fn() };
  const c = new ConsoleController(S, A, host);
  S.cat = CATS.findIndex((x) => x.id === 'experiments');
  S.item[S.cat] = homeItems('experiments', S, A).findIndex((x) => x.act === 'mods');
  c.press('cross');
  return { A, S };
}

beforeEach(() => { document.body.replaceChildren(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('HD-DIAG: the status line and Copy report on the MODS screen', () => {
  it('the view carries the status line and the screen draws it with its Copy report button', () => {
    const report = fakeReport();
    const m = liveMods(document, vi.fn(), { registry: async () => fakeRegistry(), report });
    expect(m.view().hdStatus).toBe('HD textures: 1,840 of 2,103 applied. 12 skipped: memory limit. 3 failed.');
    const { A, S } = setup(m);
    const root = document.createElement('div');
    root.innerHTML = modsHtml(S, A);
    expect(root.querySelector('[data-key="mods-hd-status"]')!.textContent).toContain('1,840 of 2,103 applied');
    expect(root.querySelector(`[${HD_REPORT_COPY_ATTR}]`)!.textContent).toBe(HD_REPORT_COPY_LABEL);
    expect(root.querySelector('[data-key="mods-hd-report"]')).toBeNull();
    m.dispose();
  });
  it('a click on Copy report writes the report to the clipboard and says so', async () => {
    const report = fakeReport(), written: string[] = [], notify = vi.fn();
    const m = liveMods(document, notify, { registry: async () => fakeRegistry(), report, clipboard: async (t) => { written.push(t); } });
    document.body.insertAdjacentHTML('beforeend', `<section data-key="mods"><button type="button" ${HD_REPORT_COPY_ATTR}>${HD_REPORT_COPY_LABEL}</button></section>`);
    (document.querySelector(`[${HD_REPORT_COPY_ATTR}]`) as HTMLButtonElement).click();
    expect(written).toEqual(['HD texture report\nline two']);
    await settle();
    expect(m.view().message).toEqual({ words: HD_REPORT_COPIED, tone: 'good' });
    expect(m.view().hdReport ?? null).toBeNull();
    m.dispose();
  });
  it('a refused clipboard shows the report in a selectable field', async () => {
    const report = fakeReport();
    const m = liveMods(document, vi.fn(), { registry: async () => fakeRegistry(), report, clipboard: async () => { throw new Error('NotAllowedError'); } });
    m.copyHdReport?.();
    await settle();
    expect(m.view().message).toEqual({ words: HD_REPORT_NOT_COPIED, tone: 'bad' });
    expect(m.view().hdReport).toBe('HD texture report\nline two');
    const { A, S } = setup(m);
    const root = document.createElement('div');
    root.innerHTML = modsHtml(S, A);
    const field = root.querySelector('[data-key="mods-hd-report"]') as HTMLTextAreaElement;
    expect(field.tagName).toBe('TEXTAREA');
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe('HD texture report\nline two');
    m.dispose();
  });
  it('a clipboard that throws at once is caught the same way', async () => {
    const m = liveMods(document, vi.fn(), { registry: async () => fakeRegistry(), report: fakeReport(), clipboard: () => { throw new Error('no clipboard'); } });
    m.copyHdReport?.();
    await settle();
    expect(m.view().hdReport).toBe('HD texture report\nline two');
    m.dispose();
  });
  it('the report change notice redraws the screen, and dispose lets it go', () => {
    const report = fakeReport(), notify = vi.fn();
    const m = liveMods(document, notify, { registry: async () => fakeRegistry(), report });
    expect(report.heard.size).toBe(1);
    for (const f of report.heard) f();
    expect(notify).toHaveBeenCalled();
    m.dispose();
    expect(report.heard.size).toBe(0);
  });
});
