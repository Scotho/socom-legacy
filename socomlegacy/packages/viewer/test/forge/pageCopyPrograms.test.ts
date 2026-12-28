// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { ScriptSteps } from '@s2u/creator-contracts';
import type { LoadedMap } from '../../src/loadMap';
import type { Layout } from '../../src/forge/layout';
import { freshSavesDb } from './fakeSaves';
import { pressMenubar } from './helpers/editor';

/**
 * A copy keeps its program (the Forge review of 2026-12-22, row 16; product track, the editor's own copy -- a browser
 * adaptation, no game value). Edit > Duplicate, copy and paste, and an Alt or Ctrl drag all copy a placed row through
 * the page's `markerClone`. It returned an emitter's copy (a placed sound or effect tile) before the step that copies
 * its program, so every copied emitter was empty and silent; and it copied a switch's or a custom damage trigger's main
 * steps only, so the copy still said "Call sequence later" with no such sequence, and the call was dropped at the save.
 * Each case failed first. The page is mounted as `./pageSavedGeometry.test.ts` mounts it (the GPU and the disc I/O
 * replaced).
 */
vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native',
  render: (scene: Scene, camera: Camera) => { scene.updateMatrixWorld(); if (!camera.parent) camera.updateMatrixWorld(); },
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
const archiveEntries = vi.hoisted(() => [] as { stem: string; path: string; label: string; campaign: boolean }[]);
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: archiveEntries, problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  texture = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

const RECT = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
async function discMap(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)] };
}

/** A program with a named sequence and a call to it: what the copy must carry whole. */
const PROGRAM: ScriptSteps = {
  steps: [{ do: 'wait', seconds: 1 }, { do: 'callSequence', sequence: 'later' }, { do: 'message', text: 'main' }],
  sequences: [{ name: 'later', steps: [{ do: 'wait', seconds: 2 }, { do: 'message', text: 'later' }] }],
};

describe('row 16: a copy of a placed emitter, switch or custom damage trigger keeps its program', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => discMap(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); for (const e of Array.from(document.body.children)) e.remove(); vi.unstubAllGlobals(); });

  /** The Forge mounted with `rows` opened as a layout; `layout()` what it would save now. */
  async function opened(rows: Partial<Layout>) {
    const { mountForge } = await import('../../src/forge/page');
    const { emptyLayout } = await import('../../src/forge/layout');
    const { BLANK_LIBRARY } = await import('../../src/forge/matchMap');
    const { recordOfLayout, layoutOfRecord } = await import('../../src/forge/record');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^(blank:|MP)/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    const run = async (operation: string, args: Record<string, unknown>): Promise<void> => {
      const answer = await api!.execute(operation, args, api!.read().revision);
      expect(answer, `${operation}: ${JSON.stringify(answer).slice(0, 400)}`).toMatchObject({ ok: true });
    };
    const layout = (): Layout => layoutOfRecord(JSON.parse(JSON.stringify(api!.read().layout)));
    await run('layout.import', { layout: recordOfLayout({ ...emptyLayout({ kind: 'blank', library: BLANK_LIBRARY }), name: 'Copies', ...rows }, 'Copies') });
    return { run, layout };
  }

  it('an emitter: the copy plays the same program, its sequence and the call to it included', async () => {
    const { run, layout } = await opened({ objects: [{ kind: 'ambient', source: 'MP2', name: '=script', at: [10, 0, 10], yaw: 0, script: PROGRAM }] });
    await vi.waitFor(() => expect(layout().objects).toHaveLength(1));
    expect(layout().objects![0]!.script, 'the source, as opened').toEqual(PROGRAM);
    await run('selection.set', { refs: ['object:0'] });
    pressMenubar(document, 'Edit', 'Duplicate');
    await vi.waitFor(() => expect(layout().objects).toHaveLength(2));
    expect(layout().objects![1]!.script, 'the copy').toEqual(PROGRAM);
    expect(layout().objects![0]!.script, 'the source, unchanged').toEqual(PROGRAM);
  }, 90_000);

  it('a switch: the copy keeps the named sequence its steps call', async () => {
    const { run, layout } = await opened({ switches: [{ look: 'plate', at: [10, 0, 10], yaw: 0, script: PROGRAM }] });
    await vi.waitFor(() => expect(layout().switches).toHaveLength(1));
    expect(layout().switches![0]!.script, 'the source, as opened').toEqual(PROGRAM);
    await run('selection.set', { refs: ['switch:0'] });
    pressMenubar(document, 'Edit', 'Duplicate');
    await vi.waitFor(() => expect(layout().switches).toHaveLength(2));
    expect(layout().switches![1]!.script, 'the copy').toEqual(PROGRAM);
  }, 90_000);

  it('a custom damage trigger: the copy keeps the named sequence its steps call', async () => {
    const { run, layout } = await opened({ triggers: [{ health: 10, armor: 0, shield: 0, at: [10, 0, 10], script: PROGRAM }] });
    await vi.waitFor(() => expect(layout().triggers).toHaveLength(1));
    expect(layout().triggers![0]!.script, 'the source, as opened').toEqual(PROGRAM);
    await run('selection.set', { refs: ['trigger:0'] });
    pressMenubar(document, 'Edit', 'Duplicate');
    await vi.waitFor(() => expect(layout().triggers).toHaveLength(2));
    expect(layout().triggers![1]!.script, 'the copy').toEqual(PROGRAM);
  }, 90_000);
});
