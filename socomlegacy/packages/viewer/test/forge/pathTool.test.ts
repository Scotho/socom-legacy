// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Object3D, PerspectiveCamera, Scene, Vector2, Vector3 } from 'three';
import { nextPathNumber, PATH_DEFAULTS, PATH_PIECES_MAX, PathTool, pathSettingsOf, pathNextSettings, type PathRecord } from '../../src/forge/pathTool';
import type { AxisLock } from '../../src/forge/measureTool';
import { AGENT_PATH_OPERATIONS, runAgentPath } from '../../src/forge/agent/paths';
import { FORGE_OPERATIONS } from '@s2u/forge-agent-protocol';

/**
 * The Path tool (2026-12-12: "create a whole fence around a perimiter ... without copy/pasting seperate objects"; "Detach
 * on edit"), driven: the camera looks down -z at the z = 0 plane, a point the plane's under the pointer (x, y in tenths of
 * the view), the Measure tool's snapping stood in for by that point and its axis lock.
 */
const SIZE = 200;
const rect = (): DOMRect => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
const made: PathTool[] = [];
afterEach(() => { for (const t of made.splice(0)) { t.setOn(false); t.dispose(); } });

function rig(opts: { asset?: string | null } = {}) {
  /** What the asset browser hands back (`browse`), and what a tile's drag carries (`dragAsset`). */
  const picker = { pick: 'MP2:b_fence', dragging: null as string | null };
  const doc = document;
  const viewport = doc.createElement('div');
  const input = doc.createElement('div');
  viewport.append(input);
  doc.body.replaceChildren(viewport);
  viewport.getBoundingClientRect = rect;
  input.getBoundingClientRect = rect;
  const host = doc.createElement('div');
  doc.body.append(host);
  const scene = new Scene();
  const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const folders: Object3D[] = [];
  const fills: PathRecord[] = [];
  const lives: boolean[] = [];
  const erased: string[] = [];
  const baked: [Object3D, string][] = [];
  /** The folder each snap was asked to look past (its path's own pieces), null for none. */
  const snapsPast: (Object3D | null)[] = [];
  const edits: string[] = [];
  const said: string[] = [];
  /** Each folder's pieces, as words (`signature`): what a fill laid, or what a hand edit made of it. */
  const pieces = new Map<Object3D, string>();
  const kv = new Map<string, string>();
  if (opts.asset !== null) kv.set('forge.path.settings', JSON.stringify({ assets: [opts.asset ?? 'MP2:a_fence'], fit: 'stretch' }));
  const tool = new PathTool({
    doc, viewport, input, scene, camera: () => camera, say: (w) => said.push(w), active: () => true, held: () => false,
    snapPoint: (e, last, held: AxisLock, _shift, _was, past) => {
      snapsPast.push(past ?? null);
      const r = rect();
      const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const at = new Vector3(ndc.x * 10, ndc.y * 10, 0);
      if (last && held === 'x') at.set(at.x, last.y, last.z);
      return { at, kind: 'surface', lock: held };
    },
    newFolder: (name) => { const f = new Object3D(); f.name = name; folders.push(f); return f; },
    folderNames: () => folders.map((f) => f.name),
    fill: async (rec, live) => { fills.push(rec); lives.push(live === true); pieces.set(rec.folder, `${rec.assets.join('+')}:${rec.points.length}:${rec.closed}:${rec.fit}`); return 1; },
    signature: (f) => (folders.includes(f) ? pieces.get(f) ?? '' : null),
    erase: (rec) => { erased.push(rec.name); folders.splice(folders.indexOf(rec.folder), 1); },
    bakeInto: (f, name) => { baked.push([f, name]); },
    onEdit: (w) => edits.push(w),
    panelHost: () => host,
    browse: (_anchor, take) => take(picker.pick),
    dragAsset: () => picker.dragging,
    read: (k) => kv.get(k) ?? null,
    write: (k, v) => { kv.set(k, v); },
  });
  made.push(tool);
  tool.setOn(true);
  const at = (x: number, y: number, extra: MouseEventInit = {}) => ({ clientX: (x + 1) / 2 * SIZE, clientY: (1 - y) / 2 * SIZE, bubbles: true, button: 0, ...extra });
  const move = (x: number, y: number, extra: MouseEventInit = {}): void => { input.dispatchEvent(new MouseEvent('pointermove', at(x, y, extra))); };
  const click = (x: number, y: number, extra: MouseEventInit = {}): void => { move(x, y, extra); input.dispatchEvent(new MouseEvent('pointerdown', at(x, y, extra))); };
  const key = (k: string, code = k): void => { doc.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true })); };
  const keyUp = (k: string, code = k): void => { doc.body.dispatchEvent(new KeyboardEvent('keyup', { key: k, code, bubbles: true })); };
  const handles = (): HTMLElement[] => Array.from(viewport.querySelectorAll<HTMLElement>('.fx-measure-handle')).filter((h) => !h.hidden);
  const drag = (h: HTMLElement, x: number, y: number): void => {
    h.dispatchEvent(new MouseEvent('pointerdown', { ...at(0, 0), bubbles: true }));
    doc.defaultView!.dispatchEvent(new MouseEvent('pointermove', at(x, y)));
    doc.defaultView!.dispatchEvent(new MouseEvent('pointerup', at(x, y)));
  };
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const pts = (i = 0): number[][] => tool.records()[i]!.points.map((p) => p.toArray().map((n) => Math.round(n * 1000) / 1000));
  // A double-click (2026-12-16: a point added on the selected path's line): its two presses, then the dblclick.
  const dbl = (x: number, y: number): void => { click(x, y); click(x, y); input.dispatchEvent(new MouseEvent('dblclick', at(x, y, {}))); };
  return { tool, move, click, dbl, key, keyUp, handles, drag, settle, pts, fills, lives, erased, baked, snapsPast, edits, viewport, input, said, folders, pieces, host, kv, picker, scene };
}

describe('the path tool', () => {
  it('reads its kept settings, and names each path with the next number', () => {
    expect(pathSettingsOf('{"assets":["MP2:a","MP2:b","MP2:a"],"fit":"repeat","rotate":[5,90,-10],"offset":[1,2,3],"tilt":true}')).toEqual({ assets: ['MP2:a', 'MP2:b', 'MP2:a'], fit: 'repeat', tilt: true, slope: true, spacing: 0, spacingMax: 0, mode: 'spline', placeAs: 'prop', count: 10, order: 'alternate', seed: 1,
      // An older kept `rotate` / `offset` read as its range, both ends the same (`randomRotate` / `randomOffset`), the locks on.
      randomOffset: [[1, 2, 3], [1, 2, 3]], randomRotate: [[5, 90, -10], [5, 90, -10]], randomScale: [[1, 1, 1], [1, 1, 1]], trim: [0, 0], fixed: false, maxSlope: 90, gaps: [1, 0], rows: [1, 100], skip: [0, 0],
      spacingLock: true, offsetLock: true, rotateLock: true, scaleLock: true });
    expect(pathSettingsOf('nonsense')).toEqual({ assets: [], fit: 'repeat', tilt: true, slope: true, spacing: 0, spacingMax: 0, mode: 'spline', placeAs: 'prop', count: 10, order: 'alternate', seed: 1, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]], trim: [0, 0], fixed: false, maxSlope: 90, gaps: [1, 0], rows: [1, 100], skip: [0, 0], spacingLock: true, offsetLock: true, rotateLock: true, scaleLock: true });
    // Random variety and trim (2026-12-12): kept; a bad one its default, a scale range put in order, a trim never negative.
    expect(pathSettingsOf('{"order":"random","seed":99,"randomRotate":[[-5,-400,0],[5,30,0]],"randomScale":[[1.5,1,1],[0.5,2,1]],"trim":[-3,12]}'))
      .toMatchObject({ order: 'random', seed: 99, randomRotate: [[-5, -360, 0], [5, 30, 0]], randomScale: [[0.5, 1, 1], [1.5, 2, 1]], trim: [0, 12], rotateLock: false, scaleLock: false });
    expect(pathSettingsOf('{"order":"shuffle","seed":1.5,"randomScale":[[0,1,1],[1,1,1]]}')).toMatchObject({ order: 'alternate', seed: 1, randomScale: [[0.05, 1, 1], [1, 1, 1]] });
    // Scale (2026-12-12: "Yes, add Scale"): three numbers from 0.05 to 20, as made where absent or bad.
    // Spline or Line (2026-12-12); kept before the two modes, all corners its Line.
    expect(pathSettingsOf('{"mode":"line"}')).toMatchObject({ mode: 'line' });
    expect(pathSettingsOf('{"mode":"bend","corners":true}')).toMatchObject({ mode: 'line' });
    expect(pathSettingsOf('{"mode":"bend"}')).toMatchObject({ mode: 'spline' });
    // A fixed Scale kept before 2026-12-16: its range multiplied by it; bad, as made.
    expect(pathSettingsOf('{"scale":[2,0,"x"]}')).toMatchObject({ randomScale: [[2, 0.05, 1], [2, 0.05, 1]], scaleLock: true });
    expect(pathSettingsOf('{"scale":[2,2]}')).toMatchObject({ randomScale: [[1, 1, 1], [1, 1, 1]] });
    expect(pathSettingsOf('{"randomOffset":[[0,0],[1,2,3]]}')).toMatchObject({ randomOffset: [[0, 0, 0], [0, 0, 0]] });
    // Kept before the min and max (one range either way; one scale range for all three): read as the same draws.
    expect(pathSettingsOf('{"randomOffset":[2,3,0],"randomRotate":[0,180,10],"randomScale":[0.8,1.2]}')).toMatchObject({
      randomOffset: [[-2, -3, 0], [2, 3, 0]], randomRotate: [[0, -180, -10], [0, 180, 10]], randomScale: [[0.8, 0.8, 0.8], [1.2, 1.2, 1.2]] });
    // Kept before the X / Y / Z fields: the turn its Y, the side offset its Z, the height its Y; a bad number 0. Folded
    // into the Min and Max (2026-12-16), locked where they are the same.
    expect(pathSettingsOf('{"turn":90,"side":-12.5,"height":4}')).toMatchObject({ randomRotate: [[0, 90, 0], [0, 90, 0]], randomOffset: [[0, 4, -12.5], [0, 4, -12.5]], rotateLock: true, offsetLock: true });
    expect(pathSettingsOf('{"rotate":[1,"x",3],"offset":[1,2]}')).toMatchObject({ randomRotate: [[1, 0, 3], [1, 0, 3]], randomOffset: [[0, 0, 0], [0, 0, 0]] });
    // A fixed value with a range on top (before 2026-12-16): added to (offset, rotate) or multiplying (scale) both ends,
    // so each piece draws what it drew; the lock off where they differ.
    expect(pathSettingsOf('{"offset":[0,0,10],"randomOffset":[[0,0,-2],[0,0,2]],"rotate":[0,90,0],"randomRotate":[0,30,0],"scale":[2,1,1],"randomScale":[0.5,1.5]}')).toMatchObject({
      randomOffset: [[0, 0, 8], [0, 0, 12]], randomRotate: [[0, 60, 0], [0, 120, 0]], randomScale: [[1, 0.5, 0.5], [3, 1.5, 1.5]], offsetLock: false, rotateLock: false, scaleLock: false });
    // A lock kept on: Max is Min.
    expect(pathSettingsOf('{"randomRotate":[[0,0,0],[0,45,0]],"rotateLock":true}')).toMatchObject({ randomRotate: [[0, 0, 0], [0, 0, 0]], rotateLock: true });
    // Kept before several pieces (one `asset`, a `post`): the one piece kept, the post let go; a list's bad entries passed over.
    expect(pathSettingsOf('{"asset":"MP2:a","post":"MP2:p"}')).toEqual({ assets: ['MP2:a'], fit: 'repeat', tilt: true, slope: true, spacing: 0, spacingMax: 0, mode: 'spline', placeAs: 'prop', count: 10, order: 'alternate', seed: 1, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]], trim: [0, 0], fixed: false, maxSlope: 90, gaps: [1, 0], rows: [1, 100], skip: [0, 0], spacingLock: true, offsetLock: true, rotateLock: true, scaleLock: true });
    expect(pathSettingsOf(JSON.stringify({ assets: ['MP2:a', 3, '', ...Array.from({ length: 20 }, (_, i) => `MP2:x${i}`)] })).assets).toHaveLength(PATH_PIECES_MAX);
    expect(pathSettingsOf('{"fit":"bend","spacing":"x"}')).toMatchObject({ fit: 'repeat', spacing: 0 });   // Repeat the default (2026-12-16)
    expect(pathSettingsOf('{"fit":"stretch"}').fit).toBe('stretch');
    expect(pathSettingsOf('{"fit":"spaced","spacing":40}')).toMatchObject({ fit: 'spaced', spacing: 40 });
    // Random spacing (2026-12-16): a Max kept only at or above the Min; none kept, the Min itself (no spread).
    expect(pathSettingsOf('{"spacing":40}')).toMatchObject({ spacing: 40, spacingMax: 40 });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":60}')).toMatchObject({ spacing: 10, spacingMax: 60 });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":-5}')).toMatchObject({ spacing: 10, spacingMax: 10 });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":"x"}')).toMatchObject({ spacing: 10, spacingMax: 10 });
    // Spacing's lock (2026-12-16: "add a toggle to lock the min/max to a single value ... on by default"): unset, on
    // exactly where Min and Max are the same (an old save: nothing laid moves); kept, as kept; locked, one value.
    expect(pathSettingsOf('{}')).toMatchObject({ spacingLock: true });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":60}')).toMatchObject({ spacingLock: false });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":10}')).toMatchObject({ spacingLock: true });
    expect(pathSettingsOf('{"spacing":10,"spacingLock":false}')).toMatchObject({ spacing: 10, spacingMax: 10, spacingLock: false });
    expect(pathSettingsOf('{"spacing":10,"spacingMax":60,"spacingLock":true}')).toMatchObject({ spacing: 10, spacingMax: 10, spacingLock: true });
    // Only Spacing has a lock (2026-12-16: "actually only have the lock for the spacing"): the random ranges none.
    expect(pathSettingsOf('{"randomOffsetLock":true}')).not.toHaveProperty('randomOffsetLock');
    expect(nextPathNumber(['Scatter', 'Path 2', 'Path 9x'])).toBe(3);
  });

  it('lays a path ended with Enter: its own folder, one fill, one edit', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.click(0.5, 0.5);
    r.key('Enter');
    await r.settle();
    expect(r.tool.count()).toBe(1);
    expect(r.pts()).toEqual([[0, 0, 0], [5, 0, 0], [5, 5, 0]]);
    expect(r.tool.records()[0]).toMatchObject({ name: 'Path 1', closed: false, assets: ['MP2:a_fence'] });
    expect(r.folders.map((f) => f.name)).toEqual(['Path 1']);
    expect(r.fills).toHaveLength(1);
    expect(r.edits).toEqual(['Draw path']);
    expect(r.tool.selected()).toBe(0);                          // the new one selected, its handles shown
    expect(r.handles()).toHaveLength(3);
  });

  it('closes on its first point, ends on a double-click, takes a point back with Backspace, drops it with Esc', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.click(0.5, 0.5);
    r.click(0, 0);                                              // the first point again: closed
    await r.settle();
    expect(r.tool.records()[0]!.closed).toBe(true);
    expect(r.pts()).toHaveLength(3);
    r.key('Escape');                                            // the path let go (selection), not the tool
    r.click(-0.5, -0.5); r.click(-0.5, 0.2); r.click(0.2, -0.5);
    r.key('Backspace');
    r.click(-0.2, -0.8, { detail: 2 });
    await r.settle();
    expect(r.tool.count()).toBe(2);
    expect(r.pts(1)).toEqual([[-5, -5, 0], [-5, 2, 0]]);         // the third taken back; the double-click's own point already placed once
    r.key('Escape');
    r.click(0.8, 0.8); r.click(0.9, 0.9);
    r.key('Escape');                                            // under way: dropped
    await r.settle();
    expect(r.tool.count()).toBe(2);
    expect(r.tool.isOn()).toBe(true);
  });

  it('a double-click ends the path though the browser counts no clicks on a pointer event (2026-12-13: "make both enter and double click finish the path"): two quick clicks on one spot', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0, 0); r.click(0.5, 0);
    r.click(0.5, 0);                                            // the second click of a double-click, detail 0
    await r.settle();
    expect(r.tool.count()).toBe(1);
    expect(r.pts()).toEqual([[-5, 0, 0], [0, 0, 0], [5, 0, 0]]);  // its own point placed once
    // Two clicks far apart, however quick: two points, not an end.
    r.key('Escape');
    r.click(-0.5, -0.5); r.click(0.5, -0.5);
    expect(r.tool.count()).toBe(1);
    r.key('Enter');                                             // Enter ends it too
    await r.settle();
    expect(r.tool.count()).toBe(2);
  });

  it('selects several points as objects are selected (2026-12-13: "the same selection controls but on the path tools"): Shift+click adds, Ctrl+click toggles, a click picks one; a drag moves them together; Ctrl+A all; Delete takes them', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.click(0.5, 0.5); r.key('Enter');
    await r.settle();
    const press = (i: number, mods: MouseEventInit = {}): void => {
      const h = r.handles()[i]!;
      h.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0, ...mods }));
      document.defaultView!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 0, clientY: 0 }));
    };
    const picked = (): number[] => r.handles().flatMap((h, i) => (h.classList.contains('is-picked') ? [i] : []));
    press(0);
    expect(picked()).toEqual([0]);
    press(1, { shiftKey: true });
    expect(picked()).toEqual([0, 1]);
    // A drag of one of them moves both by the same step; the third stays.
    const edits = r.edits.length;
    r.drag(r.handles()[1]!, 0.5, -0.3);
    await r.settle();
    expect(r.pts()).toEqual([[0, -3, 0], [5, -3, 0], [5, 5, 0]]);
    expect(r.edits.slice(edits)).toEqual(['Move path points']);
    expect(picked()).toEqual([0, 1]);                            // still both
    press(0, { ctrlKey: true });                                  // toggled out
    expect(picked()).toEqual([1]);
    press(0, { ctrlKey: true });                                  // and in again
    expect(picked()).toEqual([0, 1]);
    press(2);                                                     // a plain click: that one alone
    expect(picked()).toEqual([2]);
    r.key('a');
    expect(picked()).toEqual([2]);                                // A alone is nothing
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(picked()).toEqual([0, 1, 2]);
    // Delete with points picked takes them, two kept at least; none left to take, the path stays.
    press(1);
    r.key('Delete');
    await r.settle();
    expect(r.pts()).toEqual([[0, -3, 0], [5, 5, 0]]);
    expect(r.tool.count()).toBe(1);
    expect(r.edits.at(-1)).toBe('Remove path point');
    press(0);
    r.key('Delete');                                              // two left: refused, nothing taken
    await r.settle();
    expect(r.pts()).toHaveLength(2);
    expect(r.tool.count()).toBe(1);
    // Esc lets the points go first, then the path.
    r.key('Escape');
    expect(picked()).toEqual([]);
    expect(r.handles()).toHaveLength(2);
    r.key('Escape');
    expect(r.handles()).toHaveLength(0);
  });

  it('a point dragged snaps past its own path\'s pieces (2026-12-13: "when I move points ... it moves up the camera perspective"): never onto them, so they never climb', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.snapsPast.every((f) => f === null)).toBe(true);    // drawing: no path of its own yet
    r.snapsPast.length = 0;
    r.drag(r.handles()[1]!, 0.5, 0.3);
    await r.settle();
    const folder = r.folders[0]!;
    expect(r.snapsPast.length).toBeGreaterThan(0);
    expect(r.snapsPast.every((f) => f === folder)).toBe(true);
  });

  it('alternates several pieces (2026-12-12: "allow multiple pieces to be used. we will just alternate them"): added, dropped, taken out; no post', async () => {
    const r = rig();
    expect(r.host.textContent).not.toMatch(/Post/);
    const chips = (): string[] => Array.from(r.host.querySelectorAll<HTMLElement>('.fx-path-slot .fx-scatter-tiles .fx-scatter-chip')).map((c) => c.title);
    expect(chips()).toEqual(['MP2:a_fence']);
    // + adds the browser's pick after the others; a tile dropped on the list adds its own.
    r.host.querySelector<HTMLButtonElement>('button[aria-label="Add a piece"]')!.click();
    r.picker.dragging = 'MP2:c_gate';
    r.host.querySelector('.fx-path-slot')!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    r.picker.dragging = null;
    expect(chips()).toEqual(['MP2:a_fence', 'MP2:b_fence', 'MP2:c_gate']);
    expect(JSON.parse(r.kv.get('forge.path.settings')!).assets).toEqual(['MP2:a_fence', 'MP2:b_fence', 'MP2:c_gate']);
    // A path drawn now carries them all, in order.
    r.click(-0.5, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.fills.at(-1)!.assets).toEqual(['MP2:a_fence', 'MP2:b_fence', 'MP2:c_gate']);
    // The selected path's ✕: one taken out, the path laid again; its last one stays (a path always has a piece).
    const x = (i: number): HTMLButtonElement => r.host.querySelectorAll<HTMLButtonElement>('.fx-path-slot .fx-scatter-chip-x')[i]!;
    x(1).click();
    await r.settle();
    expect(r.tool.records()[0]!.assets).toEqual(['MP2:a_fence', 'MP2:c_gate']);
    expect(r.edits.at(-1)).toBe('Edit path');
    x(0).click(); await r.settle();
    expect(r.tool.records()[0]!.assets).toEqual(['MP2:c_gate']);
    expect(r.host.querySelectorAll('.fx-path-slot .fx-scatter-chip-x')).toHaveLength(0);
  });

  it('two modes (2026-12-12: "what I really want is 2 modes, spline and line mode ... keep it simple"): Spline curves through its points, Line straight between them', async () => {
    const r = rig();
    // The line's drawn vertices (the selected path's, nothing under way).
    const drawn = (): number => r.scene.children.flatMap((g) => g.children).reduce((n, o) => n + (((o as unknown as { geometry?: { getAttribute(k: string): { count: number } | undefined } }).geometry?.getAttribute('position')?.count) ?? 0), 0);
    r.click(-0.5, 0); r.click(0, 0.5); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ mode: 'spline', tangents: [null, null, null] });
    expect(drawn()).toBeGreaterThan(40);                        // two curved runs, sampled
    const mode = r.host.querySelector<HTMLSelectElement>('select[aria-label="Mode"]')!;
    expect([...mode.options].map((o) => o.value)).toEqual(['spline', 'line']);
    expect(r.host.querySelector('select[aria-label="Points"], select[aria-label="Point"]')).toBeNull();
    mode.value = 'line';
    mode.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.mode).toBe('line');
    expect(r.fills.at(-1)!.mode).toBe('line');
    expect(drawn()).toBe(4);                                     // two straight runs: four ends
    expect(r.edits.at(-1)).toBe('Edit path');
    // With none selected, the next path's mode (kept).
    r.key('Escape');
    const next = r.host.querySelector<HTMLSelectElement>('select[aria-label="Mode"]')!;
    expect(next.value).toBe('spline');
    next.value = 'line';
    next.dispatchEvent(new Event('change'));
    expect(JSON.parse(r.kv.get('forge.path.settings')!)).toMatchObject({ mode: 'line' });
  });

  it('opens a laid path by its folder (2026-12-13: "double-click on the folder open the path ... in the inspector ... edit path"): the tool on, that path selected', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    r.tool.setOn(false);
    expect(r.tool.isOn()).toBe(false);
    expect(r.tool.hasFolder(r.folders[0]!)).toBe(true);
    expect(r.tool.hasFolder(new Object3D())).toBe(false);
    expect(r.tool.editFolder(new Object3D())).toBe(false);       // no path's folder: nothing
    expect(r.tool.isOn()).toBe(false);
    expect(r.tool.editFolder(r.folders[0]!)).toBe(true);
    expect(r.tool.isOn()).toBe(true);
    expect(r.tool.selected()).toBe(0);
    expect(r.handles()).toHaveLength(2);                         // its points to drag
    expect(r.host.querySelector<HTMLSelectElement>('select[aria-label="Place as"]')).not.toBeNull();
  });

  it('panel numbers lay the selected path live as they are scrubbed or typed (2026-12-13: "update in realtime when I change properties in the tool panel"); the release one edit; let go unreleased, put back', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    const edits = r.edits.length, fills = r.fills.length;
    const field = (label: string): HTMLInputElement => r.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const scrub = (f: HTMLInputElement, v: number): void => { f.value = String(v); f.dispatchEvent(new Event('input', { bubbles: true })); };
    scrub(field('Spacing Min'), 12);   // Min and Max locked together (2026-12-16): Min sets both
    await r.settle();
    expect(r.fills.length).toBeGreaterThan(fills);
    expect(r.fills.at(-1)!.spacing).toBe(12);
    expect(r.lives.at(-1)).toBe(true);                           // a live lay: no hull, no Outliner
    expect(r.edits).toHaveLength(edits);                          // no edit yet
    scrub(field('Offset min Z'), -4);
    await r.settle();
    expect(r.fills.at(-1)!.randomOffset).toEqual([[0, 0, -4], [0, 0, -4]]);   // locked: Max follows Min
    expect(field('Offset max Z').value).toBe(field('Offset min Z').value);   // shown as it is scrubbed, before the release
    field('Offset min Z').dispatchEvent(new Event('change'));         // the release
    await r.settle();
    expect(r.edits.slice(edits)).toEqual(['Edit path']);
    expect(r.tool.records()[0]).toMatchObject({ spacing: 12, randomOffset: [[0, 0, -4], [0, 0, -4]] });
    expect(r.lives.at(-1)).toBe(false);
    // Scrubbed, then the tool turned off before any release: the path as it was, laid again.
    scrub(field('Spacing Min'), 40);
    await r.settle();
    r.tool.setOn(false);
    await r.settle();
    expect(r.tool.records()[0]!.spacing).toBe(12);
    expect(r.fills.at(-1)).toMatchObject({ spacing: 12 });
    expect(r.edits.slice(edits)).toEqual(['Edit path']);
  });

  it('Reset (2026-12-13: "reset all the values to the default values"): the selected path\'s settings back to the defaults, its pieces kept, one edit; with none, the next path\'s', async () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    await r.tool.setFill(0, { spacing: 30, randomOffset: [[1, 2, 3], [1, 2, 3]], placeAs: 'clutter', fit: 'repeat', seed: 7 });
    const edits = r.edits.length;
    const reset = (): HTMLButtonElement => r.host.querySelector<HTMLButtonElement>('button[aria-label="Reset path settings"]')!;
    reset().click();
    await r.settle();
    const { assets: _a, ...defaults } = PATH_DEFAULTS;
    expect(r.tool.records()[0]).toMatchObject({ ...defaults, assets: ['MP2:a_fence'] });
    expect(r.edits.slice(edits)).toEqual(['Reset path settings']);
    r.key('Escape');
    r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!.value = 'spaced';
    r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!.dispatchEvent(new Event('change'));
    reset().click();
    expect(JSON.parse(r.kv.get('forge.path.settings')!)).toMatchObject({ fit: PATH_DEFAULTS.fit, assets: ['MP2:a_fence'] });   // the default fit (now Repeat)
  });

  it('Count fit (2026-12-13): a Fit of its own with a Count field in place of Spacing; kept, read back held to its bounds', async () => {
    expect(pathSettingsOf('{"fit":"count","count":7}')).toMatchObject({ fit: 'count', count: 7 });
    expect(pathSettingsOf('{"count":0}')).toMatchObject({ count: 1 });
    expect(pathSettingsOf('{"count":2.5}')).toMatchObject({ count: PATH_DEFAULTS.count });
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    const fit = r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!;
    expect([...fit.options].map((o) => o.value)).toEqual(['stretch', 'repeat', 'spaced', 'count']);
    expect(r.host.querySelector('input[aria-label="Count"]')).toBeNull();
    fit.value = 'count';
    fit.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.fills.at(-1)).toMatchObject({ fit: 'count', count: PATH_DEFAULTS.count });
    const count = r.host.querySelector<HTMLInputElement>('input[aria-label="Count"]')!;
    expect(r.host.querySelector('input[aria-label="Spacing"]')).toBeNull();
    count.value = '25';
    count.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ fit: 'count', count: 25 });
  });

  it('Snap to surface (2026-12-13: "reverse the follow slope toggle and call it, Snap to surface ... off by default") and Follow slope beside it, on the ground or the line (2026-12-13: "what should it be called?")', async () => {
    expect(pathSettingsOf('{}')).toMatchObject({ tilt: true, slope: true });
    expect(pathSettingsOf('{"tilt":false}')).toMatchObject({ tilt: false, slope: false });   // as it stood: upright
    expect(pathSettingsOf('{"tilt":false,"slope":true}')).toMatchObject({ tilt: false, slope: true });
    expect(pathSettingsOf('{"tilt":true,"slope":false}')).toMatchObject({ tilt: true, slope: false });
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ tilt: true, slope: true });
    const box = (label: string): HTMLInputElement => r.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    expect(r.host.querySelector('input[aria-label="Align to surface normal"]')).toBeNull();
    expect(box('Snap to surface').checked).toBe(false);
    expect(box('Follow slope').checked).toBe(true);
    expect(box('Follow slope').disabled).toBe(false);
    expect(box('Snap to surface').closest('label')!.nextElementSibling!.contains(box('Follow slope'))).toBe(true);
    // On the line, upright.
    box('Follow slope').checked = false;
    box('Follow slope').dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.fills.at(-1)).toMatchObject({ tilt: true, slope: false });
    // On the ground, tilted to it.
    box('Snap to surface').checked = true;
    box('Snap to surface').dispatchEvent(new Event('change'));
    await r.settle();
    expect(box('Follow slope').disabled).toBe(false);
    box('Follow slope').checked = true;
    box('Follow slope').dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ tilt: false, slope: true });
    expect(r.fills.at(-1)).toMatchObject({ tilt: false, slope: true });
  });

  it('Turn with path, Max slope, Gaps, Rows (2026-12-13: "ok do 4 - 8"): kept, held to their bounds, set from the panel', async () => {
    expect(pathSettingsOf('{"fixed":true,"maxSlope":30,"gaps":[4,1],"rows":[3,50]}')).toMatchObject({ fixed: true, maxSlope: 30, gaps: [4, 1], rows: [3, 50] });
    expect(pathSettingsOf('{"fixed":1,"maxSlope":200,"gaps":[0,-2],"rows":[99,50]}')).toMatchObject({ fixed: false, maxSlope: 90, gaps: [1, 0], rows: [20, 50] });
    expect(pathSettingsOf('{"maxSlope":-5,"gaps":[2.6,1.2]}')).toMatchObject({ maxSlope: 0, gaps: [3, 1] });
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    const input = (label: string): HTMLInputElement => r.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const set = async (label: string, v: string | boolean): Promise<void> => {
      const f = input(label);
      if (typeof v === 'boolean') f.checked = v; else f.value = v;
      f.dispatchEvent(new Event('change'));
      await r.settle();
    };
    expect(input('Turn with path').checked).toBe(true);
    await set('Turn with path', false);
    expect(r.tool.records()[0]!.fixed).toBe(true);
    // No Max slope row (2026-12-16: "remove max slope row"); the path's own kept and laid by.
    expect(r.host.querySelector('input[aria-label="Max slope"]')).toBeNull();
    await r.tool.setFill(0, { maxSlope: 35 });
    expect(r.tool.records()[0]!.maxSlope).toBe(35);
    await set('Gaps Off', '1');
    await set('Gaps On', '4');
    expect(r.tool.records()[0]!.gaps).toEqual([4, 1]);
    await set('Rows Count', '2');
    await set('Rows Spacing', '30');
    expect(r.tool.records()[0]!.rows).toEqual([2, 30]);
    expect(r.fills.at(-1)).toMatchObject({ fixed: true, maxSlope: 35, gaps: [4, 1], rows: [2, 30] });
  });

  it('Reverse (2026-12-13): the selected path\'s points the other way round, its tangents turned with them; one edit', async () => {
    const r = rig();
    expect(r.host.querySelector('button[aria-label="Reverse path"]')).toBeNull();
    r.click(0, 0); r.click(0.5, 0); r.click(0.5, 0.5); r.key('Enter');
    await r.settle();
    const was = r.tool.records()[0]!.points.map((p) => p.toArray());
    const edits = r.edits.length;
    r.host.querySelector<HTMLButtonElement>('button[aria-label="Reverse path"]')!.click();
    await r.settle();
    expect(r.tool.records()[0]!.points.map((p) => p.toArray())).toEqual([...was].reverse());
    expect(r.edits.slice(edits)).toEqual(['Reverse path']);
  });

  it('a new path starts from the defaults (2026-12-13: "when creating a new path ... always default all the values"): its pieces and mode kept; set before drawing, laid on that path only', async () => {
    const kept = pathSettingsOf('{"assets":["MP2:a"],"mode":"line","offset":[1,2,3],"rotate":[0,90,0],"scale":[2,2,2],"randomOffset":[1,1,1],"randomRotate":[0,30,0],"randomScale":[0.5,2],"fit":"repeat","seed":7}');
    const { assets: _a, mode: _m, ...defaults } = PATH_DEFAULTS;
    expect(pathNextSettings(kept)).toEqual({ ...defaults, assets: ['MP2:a'], mode: 'line' });
    const r = rig();
    const field = (label: string): HTMLInputElement => r.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    field('Offset min Z').value = '-6';
    field('Offset min Z').dispatchEvent(new Event('change'));
    field('Lock rotate').checked = false;
    field('Lock rotate').dispatchEvent(new Event('change'));
    field('Rotate max Y').value = '45';
    field('Rotate max Y').dispatchEvent(new Event('change'));
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ randomOffset: [[0, 0, -6], [0, 0, -6]], randomRotate: [[0, 0, 0], [0, 45, 0]], rotateLock: false });
    r.key('Escape');                                             // the path let go: the next path's settings
    expect(field('Offset min Z').value).toBe('0');
    expect(field('Rotate max Y').value).toBe('0');
    expect(field('Lock rotate').checked).toBe(true);
    r.click(0, 0.5); r.click(0.5, 0.5); r.key('Enter');
    await r.settle();
    expect(r.tool.records()[1]).toMatchObject({ offsetLock: true, rotateLock: true, scaleLock: true, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]] });
    expect(r.tool.records()[1]!.assets).toEqual(r.tool.records()[0]!.assets);
  });

  it('Skip (2026-12-13: "i thought it just trims the object count"): the first and last pieces left out, whole numbers, kept', () => {
    expect(pathSettingsOf('{"skip":[2,3]}')).toMatchObject({ skip: [2, 3] });
    expect(pathSettingsOf('{"skip":[-1,2.6]}')).toMatchObject({ skip: [0, 3] });
    expect(pathSettingsOf('{"skip":[1]}')).toMatchObject({ skip: [0, 0] });
  });

  it('Fit\'s tooltip names every mode, a line each, and what it is for; each choice its own (2026-12-13: "Make sure the tooltip shows all the modes")', () => {
    const r = rig();
    const sel = r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!;
    const words = sel.closest<HTMLElement>('[title]')!.title;
    const lines = words.split('\n');
    for (const mode of ['Stretch', 'Repeat', 'Spaced', 'Count']) expect(lines.some((l) => l.startsWith(`${mode}:`))).toBe(true);
    expect([...sel.options].map((o) => o.title.length > 20)).toEqual([true, true, true, true]);
  });

  it('Place as (2026-12-13: "spawn the object as either props or clutter"): the selected path laid again as clutter, kept with it; the next path\'s kept', async () => {
    expect(pathSettingsOf('{"placeAs":"clutter"}')).toMatchObject({ placeAs: 'clutter' });
    expect(pathSettingsOf('{"placeAs":"rock"}')).toMatchObject({ placeAs: 'prop' });
    const r = rig();
    r.click(0, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    expect(r.tool.records()[0]!.placeAs).toBe('prop');
    const sel = r.host.querySelector<HTMLSelectElement>('select[aria-label="Place as"]')!;
    expect([...sel.options].map((o) => o.value)).toEqual(['prop', 'clutter']);
    sel.value = 'clutter';
    sel.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.placeAs).toBe('clutter');
    expect(r.fills.at(-1)!.placeAs).toBe('clutter');
    r.key('Escape');
    const next = r.host.querySelector<HTMLSelectElement>('select[aria-label="Place as"]')!;
    expect(next.value).toBe('prop');
    next.value = 'clutter';
    next.dispatchEvent(new Event('change'));
    expect(JSON.parse(r.kv.get('forge.path.settings')!)).toMatchObject({ placeAs: 'clutter' });
  });

  it("Spline: a point clicked shows its tangent handles; one dragged sets the tangent (the other mirrored); Reset puts the auto one back; Line has none", async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0, 0.5); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    const tangents = (): HTMLElement[] => Array.from(r.host.ownerDocument.querySelectorAll<HTMLElement>('.fx-path-tangent')).filter((h) => !h.hidden);
    expect(tangents()).toHaveLength(0);                          // no point picked yet
    // A click on the middle point (no move): it picked, its two handles shown.
    const h = r.handles()[1]!;
    h.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true, button: 0 }));
    r.host.ownerDocument.defaultView!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    await r.settle();
    expect(tangents()).toHaveLength(2);
    expect(r.edits).toEqual(['Draw path']);                     // a click is no edit
    expect(r.host.querySelector('button[aria-label="Reset tangent"]')).toBeNull();
    // The out handle dragged to (5, 5, 0): the tangent from the point (0, 5, 0) to there.
    const out = tangents().find((t) => t.dataset['side'] === 'out')!;
    out.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true, button: 0 }));
    const at = { clientX: 0.75 * SIZE, clientY: 0.25 * SIZE, bubbles: true };
    r.host.ownerDocument.defaultView!.dispatchEvent(new MouseEvent('pointermove', at));
    r.host.ownerDocument.defaultView!.dispatchEvent(new MouseEvent('pointerup', at));
    await r.settle();
    expect(r.tool.records()[0]!.tangents[1]!.toArray().map((n) => Math.round(n * 1000) / 1000)).toEqual([5, 0, 0]);
    expect(r.edits.at(-1)).toBe('Edit path tangent');
    expect(r.fills.at(-1)!.tangents[1]).not.toBeNull();
    // Reset (beside Mode, while the picked point has one set): the auto tangent again.
    r.host.querySelector<HTMLButtonElement>('button[aria-label="Reset tangent"]')!.click();
    await r.settle();
    expect(r.tool.records()[0]!.tangents[1]).toBeNull();
    expect(r.host.querySelector('button[aria-label="Reset tangent"]')).toBeNull();
    // Line: no curve, no handles.
    const mode = r.host.querySelector<HTMLSelectElement>('select[aria-label="Mode"]')!;
    mode.value = 'line';
    mode.dispatchEvent(new Event('change'));
    await r.settle();
    expect(tangents()).toHaveLength(0);
  });

  it("adding or taking a point keeps each point's tangent with it", async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0); r.click(0.5, 0.5); r.key('Enter');
    await r.settle();
    r.tool.load([{ ...r.tool.records()[0]!, tangents: [null, null, new Vector3(0, 1, 0)] }]);
    r.tool.select(0);
    // A double-click on the first run's line, where it curves (its middle bows to about y -0.55): a point there with none set.
    r.dbl(0, -0.0275);
    await r.settle();
    expect(r.tool.records()[0]!.points).toHaveLength(4);
    expect(r.tool.records()[0]!.tangents.map((h) => h?.y ?? null)).toEqual([null, null, null, 1]);
    // Alt+click the first point: taken, with its own.
    r.handles()[0]!.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true, button: 0, altKey: true }));
    await r.settle();
    expect(r.tool.records()[0]!.tangents.map((h) => h?.y ?? null)).toEqual([null, null, 1]);
  });

  it('a frame reads no layout with nothing of its own on screen, and the viewport\'s box once while handles show (2026-12-12: "the props/objects must move in realtime")', async () => {
    const r = rig();
    let reads = 0;
    for (const el of [r.viewport, r.input]) {
      const was = el.getBoundingClientRect.bind(el);
      el.getBoundingClientRect = () => { reads++; return was(); };
    }
    // On, nothing drawn, no pointer over it: no read at all.
    r.tool.frame(); r.tool.frame(); r.tool.frame();
    expect(reads).toBe(0);
    // A path selected (its handles shown): the box read once, kept while the viewport keeps its size.
    r.click(-0.5, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    reads = 0;
    for (let i = 0; i < 5; i++) r.tool.frame();
    expect(reads).toBeLessThanOrEqual(2);                        // the viewport's and the input's, once
    // A still frame writes nothing to a handle that did not move.
    const h = r.handles()[0]!;
    const writes: string[] = [];
    const style = h.style;
    let proto: object | null = Object.getPrototypeOf(style);
    let left: PropertyDescriptor | undefined;
    while (proto && !left) { left = Object.getOwnPropertyDescriptor(proto, 'left'); proto = Object.getPrototypeOf(proto); }
    expect(left?.get).toBeTypeOf('function');
    Object.defineProperty(style, 'left', { configurable: true, get: () => left?.get?.call(style), set: (v: string) => { writes.push(v); left?.set?.call(style, v); } });
    r.tool.frame(); r.tool.frame();
    expect(writes).toEqual([]);
  });

  it('asks for a piece first', () => {
    const r = rig({ asset: null });
    r.click(0, 0);
    expect(r.said.at(-1)).toMatch(/choose a piece/i);
    r.key('Enter');
    expect(r.tool.count()).toBe(0);
  });

  it('locks an axis while X is held, as the Measure tool does', async () => {
    const r = rig();
    r.click(0, 0);
    r.key('x', 'KeyX');
    r.click(0.5, 0.3);
    r.keyUp('x', 'KeyX');
    r.key('Enter');
    await r.settle();
    expect(r.pts()).toEqual([[0, 0, 0], [5, 0, 0]]);
  });

  it('a point dragged lays its pieces again as it moves (2026-12-12: "I expect the objects to move in real time"); let go, one edit', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.key('Enter');
    await r.settle();
    r.tool.frame();
    const win = r.host.ownerDocument.defaultView!;
    r.handles()[1]!.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0.75 * SIZE, clientY: 0.5 * SIZE, bubbles: true, button: 0 }));
    win.dispatchEvent(new MouseEvent('pointermove', { clientX: 0.75 * SIZE, clientY: 0.4 * SIZE, bubbles: true }));
    await r.settle();
    win.dispatchEvent(new MouseEvent('pointermove', { clientX: 0.75 * SIZE, clientY: 0.25 * SIZE, bubbles: true }));
    await r.settle();
    // Laid live at each move, before letting go; no edit yet.
    expect(r.lives.filter(Boolean).length).toBeGreaterThanOrEqual(2);
    expect(r.fills.at(-1)!.points[1]!.toArray()).toEqual([5, 5, 0]);
    expect(r.edits).toEqual(['Draw path']);
    win.dispatchEvent(new MouseEvent('pointerup', { clientX: 0.75 * SIZE, clientY: 0.25 * SIZE, bubbles: true }));
    await r.settle();
    expect(r.lives.at(-1)).toBe(false);                         // the last lay a whole one (the hull, the Outliner)
    expect(r.edits).toEqual(['Draw path', 'Move path point']);
  });

  it('a drag follows every move, even one something under it stops (2026-12-12: "Pieces trail the line" -- 20 of a drag\'s moves reached it)', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.key('Enter');
    await r.settle();
    r.tool.frame();
    // The page's own pointer handling under the tool (its camera) stops a move with a button held.
    r.input.addEventListener('pointermove', (e) => { if ((e as MouseEvent).buttons) e.stopPropagation(); });
    const win = r.host.ownerDocument.defaultView!;
    r.handles()[1]!.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0.75 * SIZE, clientY: 0.5 * SIZE, bubbles: true, button: 0, buttons: 1 }));
    r.input.dispatchEvent(new MouseEvent('pointermove', { clientX: 0.75 * SIZE, clientY: 0.25 * SIZE, bubbles: true, buttons: 1 }));
    await r.settle();
    expect(r.lives.filter(Boolean).length).toBe(1);             // laid live at the move
    expect(r.fills.at(-1)!.points[1]!.toArray()).toEqual([5, 5, 0]);
    r.input.dispatchEvent(new MouseEvent('pointerup', { clientX: 0.75 * SIZE, clientY: 0.25 * SIZE, bubbles: true }));
    await r.settle();
    expect(r.edits.at(-1)).toBe('Move path point');
    void win;
  });

  it('edits a selected path: a point dragged, one added by Alt+click on its line, one taken by Alt+click; each laid again', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.key('Enter');
    await r.settle();
    r.tool.frame();
    r.drag(r.handles()[1]!, 0.5, 0.5);
    await r.settle();
    expect(r.pts()).toEqual([[-5, 0, 0], [5, 5, 0]]);
    expect(r.edits.at(-1)).toBe('Move path point');
    r.click(0, 0.25, { altKey: true });                         // Alt+click on the line: no point now (the camera's orbit)
    await r.settle();
    expect(r.pts()).toHaveLength(2);
    r.dbl(0, 0.25);                                              // double-clicked on the line: a point there
    await r.settle();
    expect(r.pts()).toHaveLength(3);
    expect(r.edits.at(-1)).toBe('Add path point');
    r.tool.frame();
    r.handles()[1]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    await r.settle();
    expect(r.pts()).toHaveLength(2);
    expect(r.edits.at(-1)).toBe('Remove path point');
    expect(r.lives.filter((l) => !l)).toHaveLength(4);         // each edit laid once whole (the drag live too, as it moved)
  });

  it('selects a path by its line, lets it go elsewhere, deletes it with Delete (its folder too)', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.key('Enter');
    await r.settle();
    r.key('Escape');
    expect(r.tool.selected()).toBeNull();
    r.click(0.1, 0);                                            // on its line
    expect(r.tool.selected()).toBe(0);
    r.click(0.1, 0.7);                                          // elsewhere: let go, no point placed
    expect(r.tool.selected()).toBeNull();
    r.click(0.1, 0);
    r.key('Delete');
    expect(r.tool.count()).toBe(0);
    expect(r.erased).toEqual(['Path 1']);
    expect(r.edits.at(-1)).toBe('Delete Path 1');
  });

  it("changes the selected path's fill from the Tool panel: laid again", async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.key('Enter');
    await r.settle();
    const fit = r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!;
    fit.value = 'repeat';
    fit.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.fit).toBe('repeat');
    expect(r.fills.at(-1)!.fit).toBe('repeat');
    expect(r.edits.at(-1)).toBe('Edit path');
    // Spacing (2026-12-12): the gap between pieces, the path laid again.
    const spacing = r.host.querySelector<HTMLInputElement>('input[aria-label="Spacing Min"]')!;   // locked: both ends
    spacing.value = '12.5';
    spacing.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.spacing).toBe(12.5);
    expect(r.fills.at(-1)!.spacing).toBe(12.5);
    spacing.value = 'abc';
    spacing.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.spacing).toBe(12.5);            // not a number: kept as it was
    // Offset, Rotate and Scale (2026-12-16: "Remove the offset/rotate/scale params. Instead we will use the min/max row"):
    // locked (the default), a Min field sets Min and Max alike and the Max row is disabled.
    for (const [label, key, k, v] of [['Offset', 'randomOffset', 2, -8], ['Offset', 'randomOffset', 1, 3], ['Rotate', 'randomRotate', 0, 15], ['Scale', 'randomScale', 0, 2.5]] as const) {
      const f = r.host.querySelector<HTMLInputElement>(`.fx-path-xyz input[aria-label="${label} min ${'XYZ'[k]}"]`)!;
      f.value = String(v);
      f.dispatchEvent(new Event('change'));
      await r.settle();
      expect(r.tool.records()[0]![key][0][k]).toBe(v);
      expect(r.tool.records()[0]![key][1][k]).toBe(v);
      expect(r.fills.at(-1)![key][1][k]).toBe(v);
      expect(r.host.querySelector<HTMLInputElement>(`input[aria-label="${label} max ${'XYZ'[k]}"]`)!.disabled).toBe(true);
    }
    expect(r.tool.records()[0]!.randomOffset).toEqual([[0, 3, -8], [0, 3, -8]]);
    expect(r.tool.records()[0]!.randomScale).toEqual([[2.5, 1, 1], [2.5, 1, 1]]);
    // Each lock its own row above the Min (2026-12-16); off, the Max row its own (and back on, Max takes Min's values).
    for (const label of ['offset', 'rotate', 'scale']) {
      const lockRow = r.host.querySelector(`input[aria-label="Lock ${label}"]`)!.closest('.fx-tool-popup-row')!;
      expect(lockRow.nextElementSibling!.querySelector(`input[aria-label="${label[0]!.toUpperCase()}${label.slice(1)} min X"]`)).not.toBeNull();
    }
    const rotLock = (): HTMLInputElement => r.host.querySelector<HTMLInputElement>('input[aria-label="Lock rotate"]')!;
    rotLock().checked = false;
    rotLock().dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.rotateLock).toBe(false);
    expect(r.host.querySelector<HTMLInputElement>('input[aria-label="Rotate max Y"]')!.disabled).toBe(false);
    r.host.querySelector<HTMLInputElement>('input[aria-label="Rotate max Y"]')!.value = '40';
    r.host.querySelector<HTMLInputElement>('input[aria-label="Rotate max Y"]')!.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.randomRotate).toEqual([[15, 0, 0], [15, 40, 0]]);
    rotLock().checked = true;
    rotLock().dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]).toMatchObject({ rotateLock: true, randomRotate: [[15, 0, 0], [15, 0, 0]] });
    // Each Min and Max row its Reset: Rotate min back to [0, 0, 0] (locked, Max with it); locked, Max's Reset unseen.
    const rotMinReset = (): HTMLButtonElement => r.host.querySelector<HTMLButtonElement>('button[aria-label="Reset rotate min"]')!;
    expect(r.host.querySelector<HTMLButtonElement>('button[aria-label="Reset rotate max"]')!.hidden).toBe(true);
    expect(rotMinReset().hidden).toBe(false);
    rotMinReset().click();
    await r.settle();
    expect(r.tool.records()[0]!.randomRotate).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(rotMinReset().hidden).toBe(true);
    // No row says Random (2026-12-16: "Remove the \"Random\" text on the rows").
    const heads = Array.from(r.host.querySelectorAll('.fx-path-panel > .fx-tool-popup-row > span:first-child')).map((s) => s.textContent ?? '');
    expect(heads.filter((h) => /random/i.test(h))).toEqual([]);
    // Unlocked and as made, for the Min and Max rows below.
    await r.tool.setFill(0, { offsetLock: false, rotateLock: false, scaleLock: false, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]] });
    // Random variety and trim (2026-12-12): Order, Random rotate, Random scale, Seed (and New seed), Trim; each lays it again.
    const order = r.host.querySelector<HTMLSelectElement>('select[aria-label="Order"]')!;
    expect([...order.options].map((o) => o.value)).toEqual(['alternate', 'random']);
    // The rows in order (2026-12-12: "move the seed row above the random rotate").
    const rows = Array.from(r.host.querySelectorAll('.fx-path-panel > .fx-tool-popup-row > span:first-child')).map((s) => s.textContent);
    expect(rows.slice(rows.indexOf('Order'))).toEqual(['Order', 'Seed', 'Spacing lock', 'Spacing', 'Offset lock', 'Offset min', 'Offset max', 'Rotate lock', 'Rotate min', 'Rotate max',
      'Scale lock', 'Scale min', 'Scale max', 'Trim', 'Skip', 'Gaps', 'Rows', 'Direction', 'Bake']);
    order.value = 'random';
    order.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.order).toBe('random');
    const field = (label: string): HTMLInputElement => r.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    for (const [label, v] of [['Offset min Z', '-1'], ['Offset max Z', '1.5'], ['Rotate max Y', '30'], ['Scale min X', '0.9'],
      ['Scale max X', '1.2'], ['Seed', '7'], ['Trim Start', '2'], ['Trim End', '5'], ['Skip First', '1'], ['Skip Last', '2']] as const) {
      field(label).value = v;
      field(label).dispatchEvent(new Event('change'));
      await r.settle();
    }
    const want = { randomOffset: [[0, 0, -1], [0, 0, 1.5]], randomRotate: [[0, 0, 0], [0, 30, 0]], randomScale: [[0.9, 1, 1], [1.2, 1, 1]], seed: 7, trim: [2, 5] };
    expect(r.tool.records()[0]).toMatchObject(want);
    expect(r.fills.at(-1)).toMatchObject(want);
    // A min raised past its max takes the max with it (and a max lowered past its min, the min): never min above max.
    field('Scale min X').value = '3';
    field('Scale min X').dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.randomScale).toEqual([[3, 1, 1], [3, 1, 1]]);
    field('Rotate max Y').value = '-20';
    field('Rotate max Y').dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.tool.records()[0]!.randomRotate).toEqual([[0, -20, 0], [0, -20, 0]]);
    // Each of Trim to Rows its own Reset (2026-12-16): Trim [2, 5] back to [0, 0], one edit; at its default, disabled.
    const trimReset = (): HTMLButtonElement => r.host.querySelector<HTMLButtonElement>('button[aria-label="Reset trim"]')!;
    expect(trimReset().disabled).toBe(false);
    trimReset().click();
    await r.settle();
    expect(r.tool.records()[0]!.trim).toEqual([0, 0]);
    expect(r.edits.at(-1)).toBe('Edit path');
    expect(trimReset().disabled).toBe(true);
    for (const l of ['skip', 'gaps', 'rows']) expect(r.host.querySelector(`button[aria-label="Reset ${l}"]`)).not.toBeNull();
    r.host.querySelector<HTMLButtonElement>('button[aria-label="New seed"]')!.click();
    await r.settle();
    expect(r.tool.records()[0]!.seed).not.toBe(7);
    expect(r.edits.at(-1)).toBe('Edit path');
    expect(r.host.querySelector('select[aria-label="Turn"]')).toBeNull();
    const fit2 = r.host.querySelector<HTMLSelectElement>('select[aria-label="Fit"]')!;
    expect([...fit2.options].map((o) => o.value)).toEqual(['stretch', 'repeat', 'spaced', 'count']);
    // With none selected, the panel sets the next path's (kept).
    r.key('Escape');
    const yaw = r.host.querySelector<HTMLInputElement>('.fx-path-xyz input[aria-label="Rotate min Y"]')!;
    yaw.value = '90';
    yaw.dispatchEvent(new Event('change'));
    expect(JSON.parse(r.kv.get('forge.path.settings')!)).toMatchObject({ randomRotate: [[0, 90, 0], [0, 90, 0]] });
    expect(r.tool.records()[0]!.randomRotate).toEqual([[0, -20, 0], [0, -20, 0]]);
  });

  it('never lets a path go by a hand edit (2026-12-13: "it must go through the button"): one edited is named to be put back, kept; its folder deleted, it goes with it', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    r.key('Escape');                                            // the new path let go, so the next click starts another
    r.click(-0.5, -0.5); r.click(0.5, -0.5); r.key('Enter');
    await r.settle();
    expect(r.tool.tampered()).toEqual([]);                      // as laid
    r.pieces.set(r.folders[0]!, 'moved by hand');
    expect(r.tool.tampered()).toEqual(['Path 1']);
    expect(r.tool.dropGone()).toEqual([]);
    expect(r.tool.records().map((p) => p.name)).toEqual(['Path 1', 'Path 2']);   // still a path
    expect(r.tool.pathOfFolder(r.folders[0]!)).toBe('Path 1');
    r.folders.splice(1, 1);                                     // Path 2's folder deleted in the Outliner
    expect(r.tool.dropGone()).toEqual(['Path 2']);
    expect(r.tool.records().map((p) => p.name)).toEqual(['Path 1']);
    expect(r.erased).toEqual([]);
  });

  it('Bake as Objects (2026-12-13): the path let go, its pieces kept as ordinary objects in a folder "Baked Path N"; one edit; from the panel or by folder', async () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0); r.key('Enter');
    await r.settle();
    r.key('Escape');
    r.click(-0.5, -0.5); r.click(0.5, -0.5); r.key('Enter');
    await r.settle();
    const edits = r.edits.length;
    // The last row (2026-12-13: "move it to the last row").
    const panel = r.host.querySelector<HTMLElement>('[aria-label="Path settings"]')!;
    expect(panel.lastElementChild!.contains(r.host.querySelector('button[aria-label="Bake as Objects"]'))).toBe(true);
    const [first, second] = [r.folders[0]!, r.folders[1]!];
    r.host.querySelector<HTMLButtonElement>('button[aria-label="Bake as Objects"]')!.click();
    await r.settle();
    expect(r.tool.records().map((p) => p.name)).toEqual(['Path 1']);
    expect(r.erased).toEqual([]);                               // its pieces stay
    // Its pieces in a folder "Baked Path N" (2026-12-13: "create a new folder called Baked Path #, and place the objects in there").
    expect(r.baked).toEqual([[second, 'Baked Path 2']]);
    expect(r.folders).toEqual([first, second]);
    expect(r.tool.pathOfFolder(second)).toBeNull();            // no path's folder any more
    expect(r.edits.slice(edits)).toEqual(['Bake Path 2 as objects']);
    expect(r.tool.bakeFolder(first)).toBe(true);
    expect(r.tool.count()).toBe(0);
    expect(r.baked.map(([, n]) => n)).toEqual(['Baked Path 2', 'Baked Path 1']);
    expect(r.tool.bakeFolder(first)).toBe(false);
  });

  it('loads paths, each as its pieces stand its base', () => {
    const r = rig();
    const f = new Object3D();
    r.folders.push(f);
    r.pieces.set(f, 'as loaded');
    r.tool.load([{ name: 'Fence', folder: f, points: [new Vector3(0, 0, 0), new Vector3(5, 0, 0)], mode: 'line', placeAs: 'prop', count: 10, tangents: [new Vector3(1, 0, 0), null], closed: false, assets: ['MP2:a'], fit: 'stretch', tilt: false, slope: false, spacing: 0, spacingMax: 0, order: 'alternate', seed: 1, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]], trim: [0, 0], fixed: false, maxSlope: 90, gaps: [1, 0], rows: [1, 100], skip: [0, 0], spacingLock: true, offsetLock: true, rotateLock: true, scaleLock: true }]);
    expect(r.tool.tampered()).toEqual([]);
    expect(r.tool.records()[0]!.name).toBe('Fence');
    r.tool.reset();
    expect(r.tool.count()).toBe(0);
  });
});

// The Path tool's agent operations (2026-12-13: "ok add the mcp for it"; FG.R2, a browser adaptation): each the tool's
// own code (`add`, `change`, `reverseAt`, `bake`, `remove`), each one undo step, the Tool panel's own words for its fields.
describe('the path tool\'s agent operations', () => {
  it('are in the operation catalogue: path.list reads, the rest edit', () => {
    const byName = new Map(FORGE_OPERATIONS.map((o) => [o.name as string, o]));
    expect([...AGENT_PATH_OPERATIONS]).toEqual(['path.list', 'path.draw', 'path.set', 'path.reverse', 'path.bake', 'path.delete']);
    for (const n of AGENT_PATH_OPERATIONS) expect(byName.get(n)?.permission).toBe(n === 'path.list' ? 'inspect' : 'edit');
  });

  it('path.draw lays a path with the Tool panel\'s settings, one edit; path.list reads it back in the same words', async () => {
    const r = rig();
    const edits = r.edits.length;
    const out = await runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [10, 0, 0], [10, 0, 10]], assets: ['MP2:b_wall'], fit: 'spaced', spacing: 50, snapToSurface: true, turnWithPath: false, trim: [5, 0], rows: [2, 80] }) as { index: number; name: string };
    expect(out).toEqual({ index: 0, name: 'Path 1' });
    expect(r.edits.slice(edits)).toEqual(['Draw path']);
    const rec = r.tool.records()[0]!;
    expect(rec).toMatchObject({ assets: ['MP2:b_wall'], fit: 'spaced', spacing: 50, tilt: false, fixed: true, trim: [5, 0], rows: [2, 80] });
    const list = await runAgentPath(r.tool, 'path.list', {}) as { paths: Record<string, unknown>[] };
    expect(list.paths[0]).toMatchObject({ index: 0, name: 'Path 1', closed: false, points: [[0, 0, 0], [10, 0, 0], [10, 0, 10]], assets: ['MP2:b_wall'],
      fit: 'spaced', spacing: 50, snapToSurface: true, turnWithPath: false, trim: [5, 0], rows: [2, 80] });
    // The next path from the defaults again, as a person's next path is; the Tool panel's own piece, not the one the
    // agent named for that path alone.
    await runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [5, 0, 0]] });
    expect(r.tool.records()[1]).toMatchObject({ fit: 'repeat', tilt: true, fixed: false, trim: [0, 0], assets: ['MP2:a_fence'] });
  });

  it('path.set changes points, closed, mode and settings in one edit, held to the panel\'s bounds; reverse, bake and delete', async () => {
    const r = rig();
    await runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [10, 0, 0]] });
    const edits = r.edits.length;
    await runAgentPath(r.tool, 'path.set', { index: 0, points: [[0, 0, 0], [10, 0, 0], [10, 0, 10]], closed: true, mode: 'line', gaps: [3, 1], rows: [999, 10], followSlope: false });
    expect(r.edits.slice(edits)).toEqual(['Edit path']);
    expect(r.tool.records()[0]).toMatchObject({ closed: true, mode: 'line', gaps: [3, 1], rows: [20, 10], slope: false });
    expect(r.tool.records()[0]!.points).toHaveLength(3);
    await runAgentPath(r.tool, 'path.reverse', { index: 0 });
    expect(r.tool.records()[0]!.points.map((p) => p.toArray())).toEqual([[10, 0, 10], [10, 0, 0], [0, 0, 0]]);
    expect(r.edits.at(-1)).toBe('Reverse path');
    await runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [5, 0, 0]] });
    await runAgentPath(r.tool, 'path.bake', { index: 0 });
    expect(r.baked.map(([, n]) => n)).toEqual(['Baked Path 1']);
    expect(r.tool.records().map((k) => k.name)).toEqual(['Path 2']);
    await runAgentPath(r.tool, 'path.delete', { index: 0 });
    expect(r.erased).toEqual(['Path 2']);
    expect(r.tool.count()).toBe(0);
  });

  it('refuses by name: no such path, no piece to lay, a closed path of two points', async () => {
    const r = rig({ asset: null });
    await expect(runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [5, 0, 0]] })).rejects.toThrow(/piece/);
    await expect(runAgentPath(r.tool, 'path.set', { index: 3, closed: true })).rejects.toThrow(/No path 3/);
    await runAgentPath(r.tool, 'path.draw', { points: [[0, 0, 0], [5, 0, 0]], assets: ['MP2:a_fence'] });
    await expect(runAgentPath(r.tool, 'path.set', { index: 0, closed: true })).rejects.toThrow(/three points/);
    await expect(runAgentPath(r.tool, 'path.set', { index: 0, assets: [] })).rejects.toThrow(/piece/);
  });
});
