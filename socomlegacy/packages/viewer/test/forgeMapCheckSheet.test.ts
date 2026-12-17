// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../src/forge/agent/api';
import type { LoadedMap } from '../src/loadMap';
import { pressNew, toolbarButton } from './forge/helpers/editor';   // FC2-4: his editor's ways in (EDITOR-MAP.md)

/**
 * FUI-2 (the review's IA-1; a browser adaptation, FG.R2): the map check's list is a sheet beside the editor, not the
 * dialog's slot, so a Check followed by Saves leaves the check finished (`checking` false: the page is ready, Play and
 * Create lobby answer) and the Saves card on a host that takes the pointer. The check before Play is still a card --
 * on the stack, its host see-through (`fx-check-modal`, `forgeMapCheck.spec.ts`) -- and while a card is open the
 * toolbar refuses to open Saves over it. The page is mounted as `forgeAgentPage.test.ts` mounts it.
 */

const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
vi.mock('../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
vi.mock('../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  census = async () => null;   // the asset browser's counts (`Archives.census`): none here
  clips = async () => null;
  list = async () => ({ entries: [], problems: [] });
  load = archiveLoad;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

const toolbar = (label: string): HTMLButtonElement =>
  toolbarButton(document, label);   // EDITOR-MAP T5-T10: a toolbar button by its word
/** New's card (File > New Project): the card these tests open beside the check (the Saves card's place, gone 2026-11-27). */
const newCard = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-card.fx-new-map');
const flush = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

describe('the map check beside the cards (FUI-2, IA-1)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  async function mounted(): Promise<ForgeAgentApi> {
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (target) => { api = target; } });
    expect(api.read().ready).toBe(true);
    return api;
  }

  it('a Check followed by New: the check is done (the page ready) and the New card sits on a host that takes the pointer', async () => {
    const api = await mounted();
    toolbar('Check').click();
    // The empty floor has no spawn (`checkMap`'s spawn-none), so the sheet opens on its problems (FP-1b, REVIEW-C 16:
    // one heading pinned, not either).
    await vi.waitFor(() => expect(document.querySelector('.fx-check-card h2')?.textContent).toBe('This map has problems'));
    const sheet = document.querySelector<HTMLElement>('.fx-check-card')!;
    expect(sheet.closest('.fx-modal'), 'the list is a sheet, not the dialog').toBeNull();
    expect(api.read().ready, 'the check is not left running behind its list').toBe(true);
    pressNew(document);                                           // EDITOR-MAP T2: File > New Project
    await vi.waitFor(() => expect(newCard()).not.toBeNull());     // drawn once its kits are read
    const host = newCard()!.closest<HTMLElement>('.fx-modal')!;
    expect(host.hidden).toBe(false);
    expect(host.classList.contains('fx-check-modal'), 'no see-through, pointer-less host under New').toBe(false);
    [...newCard()!.querySelectorAll<HTMLButtonElement>('footer button')].find((b) => b.textContent === 'Cancel')!.click();
    await vi.waitFor(() => expect(newCard()).toBeNull());
    expect(api.read().ready).toBe(true);
    // The sheet closes by its own Close (and Esc, Circle: the page's way back with no card open).
    [...sheet.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Close')!.click();
    expect(document.querySelector('.fx-check-card')).toBeNull();
    toolbar('Check').click();
    await vi.waitFor(() => expect(document.querySelector('.fx-check-card')).not.toBeNull());
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    expect(document.querySelector('.fx-check-card')).toBeNull();
  }, 90_000);

  it('the check before Play is a card on the stack: New is refused over it; Esc goes back and the page is ready', async () => {
    const api = await mounted();
    expect(await api.execute('spawn.place', { team: 'A', at: [0, 80, 0] }, api.read().revision)).toMatchObject({ ok: true });
    document.querySelector<HTMLButtonElement>('.fx-play')!.click();
    await vi.waitFor(() => expect(document.querySelector('.fx-check-card h2')?.textContent).toBe('This map has problems'));
    const card = document.querySelector<HTMLElement>('.fx-check-card')!;
    expect(card.closest('.fx-modal.fx-check-modal')).not.toBeNull();     // see-through, as forgeMapCheck.spec.ts reads it
    expect(card.getAttribute('role')).toBe('dialog');
    expect(document.activeElement?.textContent, 'Go back first, never Play anyway').toBe('Go back');
    pressNew(document);                                           // EDITOR-MAP T2: File > New Project
    await flush();
    expect(newCard(), 'New refused while a card is open').toBeNull();
    expect(card.isConnected && !card.hidden).toBe(true);
    expect(document.querySelector('.fx-toast')!.textContent).toMatch(/card/i);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    await flush();
    expect(document.querySelector('.fx-check-card')).toBeNull();
    expect(document.body.classList.contains('is-matching')).toBe(false);
    expect(api.read().ready).toBe(true);
  }, 90_000);
});
