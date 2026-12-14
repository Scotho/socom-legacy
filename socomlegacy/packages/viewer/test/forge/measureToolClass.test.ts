// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Box3, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector3, type Intersection, type Vector2 } from 'three';
import { DEFAULT_MEASURE_SETTINGS, MeasureTool, type MeasureMode, type MeasureToolDeps } from '../../src/forge/measureTool';

/**
 * The Measure tool itself, driven as the viewport drives it: its points by pointer, its keys, its hiding through Play
 * and its reset on a new map. A 200 x 200 viewport looking straight down -z at a 20 x 20 plane at z = 0, so a viewport
 * point at normalized (x, y) lands on the plane at (10x, 10y, 0).
 */
const SIZE = 200;
const rect = (): DOMRect => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

/** Every tool made, switched off after each test: an earlier one still on would hear (and keep) the next test's keys. */
const made: MeasureTool[] = [];
afterEach(() => { for (const t of made.splice(0)) { t.setOn(false); t.clear(); } });   // each rig's tool still hears the window: none left holding a selection

function rig(opts: { mode?: MeasureMode; sky?: (ndc: Vector2) => boolean; faceAt?: MeasureToolDeps['faceAt']; objectBoxes?: MeasureToolDeps['objectBoxes']; walls?: Mesh[]; copyOffset?: [number, number, number]; gridStep?: number } = {}) {
  const doc = document;
  const viewport = doc.createElement('div');
  const input = doc.createElement('div');
  input.className = 'fx-measure-input';
  viewport.append(input);
  doc.body.replaceChildren(viewport);
  viewport.getBoundingClientRect = rect;
  input.getBoundingClientRect = rect;
  const scene = new Scene();
  const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  // A plane of two triangles: its diagonal runs from (-10, -10) to (10, 10), no edge of the face drawn.
  const plane = new Mesh(new PlaneGeometry(20, 20), new MeshBasicMaterial());
  plane.updateMatrixWorld();
  const ray = new Raycaster();
  const pickSurface = (ndc: Vector2): Intersection | null => {
    if (opts.sky?.(ndc)) return null;
    ray.setFromCamera(ndc, camera);
    return ray.intersectObject(plane)[0] ?? null;
  };
  const edits: string[] = [];
  const picks: (number | null)[] = [];
  const tool = new MeasureTool({
    doc, viewport, input, scene, camera: () => camera, pickSurface, faceAt: opts.faceAt, objectBoxes: opts.objectBoxes,
    // The camera's sight to a point: every surface (the plane, the walls) the ray to it meets before it.
    sightTo: (p) => {
      const from = camera.position.clone();
      const distance = from.distanceTo(p);
      const sight = new Raycaster(from, p.clone().sub(from).normalize(), 0, distance);
      for (const w of opts.walls ?? []) w.updateMatrixWorld();
      return { distance, hits: sight.intersectObjects([plane, ...(opts.walls ?? [])]).map((h) => ({ point: h.point, distance: h.distance })) };
    },
    metresPerUnit: () => 1, held: () => false,
    settings: { ...DEFAULT_MEASURE_SETTINGS, mode: opts.mode ?? 'line' }, saveSettings: () => {},
    onEdit: (words) => edits.push(words), onSelect: (i) => picks.push(i),
    ...(opts.copyOffset ? { copyOffset: () => opts.copyOffset! } : {}),
    ...(opts.gridStep ? { gridStep: () => opts.gridStep! } : {}),
  });
  tool.setOn(true);
  made.push(tool);
  const at = (x: number, y: number) => ({ clientX: (x + 1) / 2 * SIZE, clientY: (1 - y) / 2 * SIZE, bubbles: true, button: 0 });
  const move = (x: number, y: number, mods: MouseEventInit = {}): void => { input.dispatchEvent(new MouseEvent('pointermove', { ...at(x, y), ...mods })); };
  const click = (x: number, y: number, mods: MouseEventInit = {}): void => { move(x, y, mods); input.dispatchEvent(new MouseEvent('pointerdown', { ...at(x, y), ...mods })); };
  const key = (k: string, code = k): void => { doc.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true })); };
  const keyUp = (k: string, code = k): void => { doc.body.dispatchEvent(new KeyboardEvent('keyup', { key: k, code, bubbles: true })); };
  const marker = (): HTMLElement => viewport.querySelector('.fx-measure-snap')!;
  const labels = (): HTMLElement[] => Array.from(viewport.querySelectorAll<HTMLElement>('.fx-measure-label'));
  const group = () => scene.getObjectByName('forge-measure')!;
  const handles = (): HTMLElement[] => Array.from(viewport.querySelectorAll<HTMLElement>('.fx-measure-handle')).filter((h) => !h.hidden);
  /** The Alt preview of a new path point, where it shows. */
  const addDot = (): HTMLElement | null => { const d = viewport.querySelector<HTMLElement>('.fx-measure-add'); return d && !d.hidden ? d : null; };
  /** A key pressed with modifiers; false where the tool took it (its default prevented). */
  const press = (k: string, code: string, mods: KeyboardEventInit = {}): boolean =>
    doc.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...mods }));
  /** A handle dragged to (x, y) of the viewport and let go there. */
  const drag = (handle: HTMLElement, x: number, y: number, mods: MouseEventInit = {}): void => {
    handle.dispatchEvent(new MouseEvent('pointerdown', { ...at(0, 0), bubbles: true, ...mods }));
    doc.defaultView!.dispatchEvent(new MouseEvent('pointermove', { ...at(x, y), ...mods }));
    doc.defaultView!.dispatchEvent(new MouseEvent('pointerup', { ...at(x, y), ...mods }));
  };
  const names = (): string[] => tool.records().map((m) => m.name);
  return { tool, move, click, key, keyUp, marker, labels, group, edits, picks, handles, addDot, press, drag, viewport, camera, names };
}

describe('measure tool, driven', () => {
  it('Backspace in Line takes back the point under way, the kept measurements left alone', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.click(-0.5, -0.5); r.click(0.5, -0.5);
    expect(r.tool.keptWords()).toHaveLength(2);
    r.click(0, 0.5);
    r.key('Backspace');
    expect(r.tool.keptWords()).toHaveLength(2);
    // The next click starts afresh: two more make one more measurement.
    r.click(0, 0); r.click(0, 0.5);
    expect(r.tool.keptWords()).toHaveLength(3);
  });

  it('Delete and Backspace with nothing under way take the selected measurement alone (saved measurements, 2026-12-11)', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.click(0, 0); r.click(0, 0.5);
    const [first, second] = r.tool.keptWords();
    r.key('Delete');                                             // none selected: nothing goes
    r.key('Backspace');
    expect(r.tool.keptWords()).toEqual([first, second]);
    r.tool.select(0);
    r.key('Delete');
    expect(r.tool.keptWords()).toEqual([second]);
    expect(r.tool.selected()).toBeNull();
    r.tool.select(0);
    r.key('Backspace');
    expect(r.tool.keptWords()).toEqual([]);
    expect(r.edits).toEqual(['Measure', 'Measure', 'Delete measurement', 'Delete measurement']);
  });

  it('Backspace in Angle takes back its last point, the angle still made from the rest', () => {
    const r = rig({ mode: 'angle' });
    r.click(0.5, 0); r.click(0, 0);
    r.key('Backspace');                                          // the corner taken back
    r.click(0, 0); r.click(0, 0.5);
    expect(r.tool.keptWords()).toEqual(['Angle 90.0°']);
  });

  it('locks to Y over empty sky: the point on the vertical line nearest the pointer', () => {
    // Above the middle of the viewport is sky: no surface for the pointer to strike.
    const r = rig({ sky: (ndc) => ndc.y > 0.3 });
    r.click(0, 0);
    r.key('y', 'KeyY');
    r.click(0.2, 0.6);
    const [words] = r.tool.keptWords();
    // Straight up from the first point: no flat distance, a rise the same as the whole.
    expect(words).toMatch(/↔ 0\.00 m/);
    const [dist, rise] = [...words!.matchAll(/([0-9.]+) m/g)].map((m) => Number(m[1]));
    expect(dist).toBeGreaterThan(0);
    expect(rise).toBe(dist);
  });

  it('a held axis still snaps: the grid along the axis (2026-12-12: "it does not seem to snap")', () => {
    const r = rig({ gridStep: 1 });
    r.click(0, 0);
    r.key('x', 'KeyX');
    r.click(0.237, 0.1);
    const [a, b] = r.tool.records()[0]!.points;
    expect(a).toEqual([0, 0, 0]);
    expect(b![0]).toBeCloseTo(2, 6);
    expect(b![1]).toBe(0);
    expect(b![2]).toBe(0);
  });

  it('Shift held locks to the axis the line mostly points along (2026-12-12: "align it to the axis that the line is generally pointing to")', () => {
    const r = rig();
    r.click(0, 0);
    r.move(0.4, 0.05, { shiftKey: true });
    expect(r.labels().some((l) => /\bX\b/.test(l.textContent ?? ''))).toBe(true);   // the axis said, as a held key's
    r.click(0.4, 0.05, { shiftKey: true });
    const b = r.tool.records()[0]!.points[1]!;
    expect(b[0]).toBeCloseTo(4, 3);
    expect(b[1]).toBe(0);
    r.click(0, 0);
    r.click(0.05, 0.3, { shiftKey: true });
    const c = r.tool.records()[1]!.points[1]!;
    expect(c[0]).toBe(0);
    expect(c[1]).toBeCloseTo(3, 3);
    // With the grid snap, Shift's axis is stepped too.
    const g = rig({ gridStep: 1 });
    g.click(0, 0);
    g.click(0.43, 0.05, { shiftKey: true });
    expect(g.tool.records()[0]!.points[1]![0]).toBeCloseTo(4, 6);
  });

  it('locks only while the key is held: let go, the next point is free', () => {
    const r = rig();
    r.click(0, 0);
    r.key('x', 'KeyX');
    r.keyUp('x', 'KeyX');
    // Free again: the surface's own point (-4, 4), not the X line's.
    r.click(-0.4, 0.4);
    expect(r.tool.keptWords()[0]).toMatch(/^5\.66 m/);
  });

  it('a key held before the first click locks the measurement from its first point', () => {
    const r = rig();
    r.key('x', 'KeyX');
    r.click(0, 0);
    r.click(0.4, 0.8);
    expect(r.tool.keptWords()[0]).toMatch(/^4\.00 m/);
  });

  it('locked, the end follows the pointer, not the surface behind it', () => {
    const r = rig();
    r.click(0, 0);
    r.key('x', 'KeyX');
    // The pointer high on the screen: the X line through the first point is nearest where the pointer's x is.
    r.click(0.4, 0.8);
    const [words] = r.tool.keptWords();
    expect(words).toMatch(/^4\.00 m/);
    expect(words).toMatch(/↕ 0\.00 m/);
  });

  it('snaps to the edges of the whole face, never the diagonal between its triangles', () => {
    // Without the face: the triangle's diagonal is an edge under the pointer.
    const bare = rig();
    bare.move(0.3, 0.3);
    expect(bare.marker().className).toContain('is-edge');
    // With the face's four corners: nothing near, the plain surface.
    const quad = [new Vector3(-10, -10, 0), new Vector3(10, -10, 0), new Vector3(10, 10, 0), new Vector3(-10, 10, 0)];
    // The ray's own distance to the plane point (10x, 10y, 0) from the camera at z = 10.
    const along = (ndc: Vector2): number => Math.hypot(10 * ndc.x, 10 * ndc.y, 10);
    const faced = rig({ faceAt: (ndc) => ({ corners: quad, distance: along(ndc) }) });
    faced.move(0.3, 0.3);
    expect(faced.marker().className).toContain('is-surface');
    // A face the ray meets at another distance (a prop in front of it): the triangle's own corners again.
    const other = rig({ faceAt: (ndc) => ({ corners: quad, distance: along(ndc) - 6 }) });
    other.move(0.3, 0.3);
    expect(other.marker().className).toContain('is-edge');
  });

  // An object standing on the plane, its box (1, 1, -1)..(5, 5, 1). The box's near top corner (5, 5, 1) lies off the
  // object, over the plane's diagonal, at normalized (5/9, 5/9).
  const box = new Box3(new Vector3(1, 1, -1), new Vector3(5, 5, 1));
  const corner = 5 / 9;

  it('snaps to a box corner near the pointer, the object never under the pointer first', () => {
    const r = rig({ objectBoxes: () => [box] });
    r.move(corner, corner);                                      // straight to the corner, from nowhere near the object
    expect(r.marker().className).toContain('is-bounds');
    r.click(corner, corner);
    r.click(0, 0);
    // From the corner (5, 5, 1) to the plane's middle (0, 0, 0): the corner's own place in the numbers (y up: 5 down).
    expect(r.tool.keptWords()[0]).toMatch(/^7\.14 m  \u2195 -5\.00 m/);
  });

  it('snaps to a box corner over the sky', () => {
    const r = rig({ objectBoxes: () => [box], sky: (ndc) => ndc.y > 0.5 });
    r.move(corner, corner);
    expect(r.marker().className).toContain('is-bounds');
    r.move(-0.8, 0.8);                                           // the sky, no box near: nothing to land on
    expect(r.marker().hidden).toBe(true);
  });

  it('snaps to the corners in front of the camera of a box reaching behind it', () => {
    // From z = -1 to z = 20, the camera at z = 10: its far corners behind the camera. The near one (5, 5, -1), 11 away,
    // at normalized 5/11.
    const deep = new Box3(new Vector3(3, 3, -1), new Vector3(5, 5, 20));
    const r = rig({ objectBoxes: () => [deep] });
    r.move(5 / 11, 5 / 11);
    expect(r.marker().className).toContain('is-bounds');
  });

  it('offers no box corner hidden behind a wall', () => {
    // A wall half way from the camera to the corner (5, 5, 1), across the sight lines to it and the box's points near it.
    const wall = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial());
    wall.position.set(5 * 5 / 9, 5 * 5 / 9, 5);
    const hidden = rig({ objectBoxes: () => [box], walls: [wall] });
    hidden.move(corner, corner);
    expect(hidden.marker().className).not.toContain('is-bounds');
    // The same wall moved off the sight line: the corner seen again.
    const aside = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial());
    aside.position.set(-6, -6, 5);
    const seen = rig({ objectBoxes: () => [box], walls: [aside] });
    seen.move(corner, corner);
    expect(seen.marker().className).toContain('is-bounds');
  });

  it('a box corner behind its own object still snaps: the object\'s surfaces inside its box hide nothing', () => {
    // The far corner (5, 5, -1), 11 from the camera, at normalized 5/11: the sight line to it crosses the object's own
    // skin (at z = 0.5) and the floor (z = 0), both inside its box (1..5, 1..5, -1..1).
    const skin = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
    skin.position.set(5 * 9.5 / 11, 5 * 9.5 / 11, 0.5);
    const r = rig({ objectBoxes: () => [box], walls: [skin] });
    const far = 5 / 11;
    r.move(far, far);
    expect(r.marker().className).toContain('is-bounds');
    // The far corner itself, not the near one 10 px off: its place on screen.
    expect(parseFloat(r.marker().style.left)).toBeCloseTo((far + 1) / 2 * SIZE, 1);
  });

  it('offers no box with Object Bounds off', () => {
    const r = rig({ objectBoxes: () => [box] });
    r.tool.setSettings({ snap: { bounds: false } });
    r.move(corner, corner);
    expect(r.marker().className).toContain('is-edge');
  });

  it('measures a rectangle in the plane of the surface first clicked: its sides and area', () => {
    const r = rig({ mode: 'area' });
    // The plane faces z: the rectangle across x and y, from (-2, -6) to (5, -1): 7 m by 5 m.
    r.click(-0.2, -0.6);
    r.click(0.5, -0.1);
    expect(r.tool.keptWords()[0]).toMatch(/^Area 35\.00 m\u00b2 \(7\.00 m \u00d7 5\.00 m, perimeter 24\.00 m\)$/);
  });

  it('Shift held makes the area a square: both sides the longer one, each its own way (2026-12-12: "force it to be a square")', () => {
    const r = rig({ mode: 'area' });
    r.tool.setSettings({ radiusPx: 4 });                        // the corners where the pointer is, no edge caught
    r.click(-0.2, -0.6);
    r.move(0.5, -0.1, { shiftKey: true });
    expect(r.labels().map((l) => l.textContent)).toEqual(['49.00 m\u00b2', '7.00 m', '7.00 m']);   // the preview a square too
    r.click(0.5, -0.1, { shiftKey: true });
    expect(r.tool.keptWords()[0]).toMatch(/^Area 49\.00 m\u00b2 \(7\.00 m \u00d7 7\.00 m/);
    const b = r.tool.records()[0]!.points[1]!;
    expect(b[0]).toBeCloseTo(5, 3);
    expect(b[1]).toBeCloseTo(1, 3);                            // up from -6 by 7, the way the pointer went
    // Down and left (from (8, 8) to (7.5, 5), clear of the first square's corners): the longer side kept, both signs too.
    r.click(0.8, 0.8);
    r.click(0.75, 0.5, { shiftKey: true });
    const c = r.tool.records()[1]!.points[1]!;
    expect(c[0]).toBeCloseTo(5, 3);
    expect(c[1]).toBeCloseTo(5, 3);
    // A corner's handle dragged with Shift: square on the corner across from it.
    r.tool.select(0);
    r.tool.frame();
    r.drag(r.handles()[1]!, 0.2, -0.5, { shiftKey: true });
    const d = r.tool.records()[0]!.points;
    expect(Math.abs(d[1]![0]! - d[0]![0]!)).toBeCloseTo(Math.abs(d[1]![1]! - d[0]![1]!), 3);
  });

  it('hides its lines, labels and mark through Play, and shows them again after', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.move(0.2, 0.2);
    r.tool.setHidden(true);
    r.tool.frame();
    expect(r.group().visible).toBe(false);
    expect(r.labels().every((l) => l.hidden)).toBe(true);
    expect(r.marker().hidden).toBe(true);
    r.tool.setHidden(false);
    r.tool.frame();
    expect(r.group().visible).toBe(true);
    expect(r.labels().some((l) => !l.hidden)).toBe(true);
  });

  it('names each new measurement with a counter that counts up, never again a number once used (2026-12-11)', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.click(0, 0); r.click(0, 0.5);
    expect(r.tool.records().map((m) => m.name)).toEqual(['Measurement 1', 'Measurement 2']);
    r.tool.remove(1);
    r.click(0, 0); r.click(-0.5, 0);
    expect(r.tool.records().map((m) => m.name)).toEqual(['Measurement 1', 'Measurement 3']);
    // Its name on its label in the viewport, before its numbers.
    r.tool.frame();
    expect(r.labels().map((l) => l.textContent)).toContain(`Measurement 1 \u00b7 ${r.tool.keptWords()[0]}`);
  });

  it('keeps its measurements drawn with the tool off; hidden, renamed, selected as asked', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.tool.setOn(false);
    r.tool.frame();
    expect(r.tool.keptWords()).toHaveLength(1);
    expect(r.labels().some((l) => !l.hidden)).toBe(true);
    r.tool.rename(0, 'Door gap');
    r.tool.frame();
    expect(r.labels()[0]!.textContent).toMatch(/^Door gap \u00b7 /);
    r.tool.setShown(0, false);
    r.tool.frame();
    expect(r.labels().every((l) => l.hidden)).toBe(true);
    expect(r.tool.records()[0]).toMatchObject({ name: 'Door gap', mode: 'line', hidden: true });
    r.tool.setShown(0, true);
    // A click on its label picks it (the tool on or off), its points then handles.
    r.tool.frame();
    r.labels()[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(r.tool.selected()).toBe(0);
    expect(r.picks).toEqual([0]);
    expect(r.handles()).toHaveLength(2);
    r.tool.select(null);
    expect(r.handles()).toHaveLength(0);
  });

  it('gives back what it holds and takes it again: the layout\'s records, the counter past their numbers', () => {
    const r = rig();
    r.tool.load([
      { name: 'Measurement 7', mode: 'line', points: [[0, 0, 0], [3, 4, 0]] },
      { name: 'Floor', mode: 'area', points: [[0, 0, 0], [2, 0, 3]], plane: 'y', hidden: true },
    ]);
    expect(r.tool.keptWords()[0]).toMatch(/^5\.00 m/);
    expect(r.tool.records()).toEqual([
      { name: 'Measurement 7', mode: 'line', points: [[0, 0, 0], [3, 4, 0]] },
      { name: 'Floor', mode: 'area', points: [[0, 0, 0], [2, 0, 3]], plane: 'y', hidden: true },
    ]);
    r.click(0, 0); r.click(0.5, 0);
    expect(r.tool.records()[2]!.name).toBe('Measurement 8');
    expect(r.edits).toEqual(['Measure']);                        // a load is no edit
  });

  it('moves a point of the selected measurement by its handle, snapping as a click does; one edit', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    const before = r.tool.keptWords()[0];
    r.tool.select(0);
    r.tool.frame();
    const [, end] = r.handles();
    r.drag(end!, -0.25, 0);
    const pts = r.tool.records()[0]!.points;
    expect(pts[1]![0]).toBeLessThan(0);
    expect(r.tool.keptWords()[0]).not.toBe(before);
    expect(r.edits).toEqual(['Measure', 'Move measurement point']);
  });

  it('picks a measurement by its line in the viewport with the tool off; a click away from every line picks none', () => {
    const r = rig();
    r.click(-0.5, 0); r.click(0.5, 0);
    r.tool.setOn(false);
    const down = (x: number, y: number): boolean => r.viewport.querySelector('.fx-measure-input')!.dispatchEvent(new MouseEvent('pointerdown', { ...{ clientX: (x + 1) / 2 * 200, clientY: (1 - y) / 2 * 200 }, bubbles: true, cancelable: true, button: 0 }));
    expect(down(0.2, 0.6)).toBe(true);                           // far from the line: the page's own click
    expect(r.tool.selected()).toBeNull();
    expect(down(0.2, 0.01)).toBe(false);                         // on the line: taken, selected
    expect(r.tool.selected()).toBe(0);
    expect(r.picks).toEqual([0]);
    // Not drawn (the Draw menu's Measurements off): none picked, none drawn.
    r.tool.select(null);
    r.tool.setDrawn(false);
    r.tool.frame();
    expect(down(0.2, 0.01)).toBe(true);
    expect(r.tool.selected()).toBeNull();
    expect(r.labels().every((l) => l.hidden)).toBe(true);
    expect(r.group().children.every((o) => !o.visible)).toBe(true);
    r.tool.setDrawn(true);
    r.tool.frame();
    expect(r.labels().some((l) => !l.hidden)).toBe(true);
  });

  it('places its handles and labels by the camera as it stands this frame, not as it last drew (2026-12-11: "jello" on a quick turn)', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.tool.select(0);
    r.tool.frame();
    const [h0] = r.handles();
    const before = h0!.style.left;
    // The camera moved this frame: its world matrix not yet refreshed (that happens at the render, after).
    r.camera.position.x += 2;
    r.tool.frame();
    expect(r.handles()[0]!.style.left).not.toBe(before);
    const p = new Vector3(...r.tool.records()[0]!.points[0]!);
    r.camera.updateMatrixWorld();
    const want = (p.project(r.camera).x + 1) / 2 * 200;
    expect(parseFloat(r.handles()[0]!.style.left)).toBeCloseTo(want, 3);
  });

  it('draws its labels, handles and snap mark inside the active view alone, clipped there (2026-12-12: split views "spill over")', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.tool.select(0);
    // The split viewport's active view: the input layer its lower half (the viewport 200 x 400, the view at y 200).
    const view = r.viewport.getBoundingClientRect;
    r.viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: 2 * SIZE, right: SIZE, bottom: 2 * SIZE, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const input = r.viewport.querySelector<HTMLElement>('.fx-measure-input')!;
    input.getBoundingClientRect = () => ({ left: 0, top: SIZE, width: SIZE, height: SIZE, right: SIZE, bottom: 2 * SIZE, x: 0, y: SIZE, toJSON: () => ({}) }) as DOMRect;
    r.tool.frame();
    const layer = r.viewport.querySelector<HTMLElement>('.fx-measure-layer')!;
    expect(layer).not.toBeNull();
    expect([layer.style.left, layer.style.top, layer.style.width, layer.style.height]).toEqual(['0px', `${SIZE}px`, `${SIZE}px`, `${SIZE}px`]);
    // Every label and handle and the snap mark inside it, placed in its own pixels (the view's, not the viewport's).
    for (const e of [...r.labels(), ...r.handles(), r.marker()]) expect(e.parentElement).toBe(layer);
    expect(parseFloat(r.handles()[0]!.style.top)).toBeCloseTo(SIZE / 2, 3);
    r.viewport.getBoundingClientRect = view;
  });

  it('selects several (no handles then), deletes them as one step, and reorders them', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.click(0, 0); r.click(0, 0.5);
    r.click(0, 0); r.click(-0.5, 0);
    r.tool.setSelection([0, 2]);
    r.tool.frame();
    expect(r.tool.selectedAll()).toEqual([0, 2]);
    expect(r.tool.selected()).toBeNull();
    expect(r.handles()).toHaveLength(0);
    r.key('Delete');
    expect(r.names()).toEqual(['Measurement 2']);
    expect(r.edits.at(-1)).toBe('Delete 2 measurements');
    r.click(0, 0); r.click(0.5, 0.5);
    expect(r.tool.move(1, 0)).toBe(true);
    expect(r.names()).toEqual(['Measurement 4', 'Measurement 2']);
    // Its box, for framing (F, the row's double-click).
    const box = r.tool.bounds([0])!;
    for (const p of r.tool.records()[0]!.points) expect(box.containsPoint(new Vector3(...p))).toBe(true);
  });

  it('duplicates (Ctrl+D) and copies and pastes (Ctrl+C, Ctrl+V) the selected, each a new name and one step', () => {
    const r = rig({ copyOffset: [1, 0, 0] });
    r.click(0, 0); r.click(0.5, 0);
    r.tool.select(0);
    expect(r.press('d', 'KeyD', { ctrlKey: true })).toBe(false);
    expect(r.names()).toEqual(['Measurement 1', 'Measurement 2']);
    const [a, b] = r.tool.records();
    expect(b!.points[0]![0]).toBeCloseTo(a!.points[0]![0] + 1, 6);
    expect(r.tool.selectedAll()).toEqual([1]);
    expect(r.press('c', 'KeyC', { ctrlKey: true })).toBe(false);
    expect(r.press('v', 'KeyV', { ctrlKey: true })).toBe(false);
    expect(r.names()).toEqual(['Measurement 1', 'Measurement 2', 'Measurement 3']);
    expect(r.tool.records()[2]!.points[0]![0]).toBeCloseTo(a!.points[0]![0] + 2, 6);
    expect(r.edits).toEqual(['Measure', 'Duplicate measurement', 'Paste measurement']);
    // Nothing selected: Ctrl+C is the page's, and drops the measurement copied (Ctrl+V the page's then too).
    r.tool.select(null);
    expect(r.press('c', 'KeyC', { ctrlKey: true })).toBe(true);
    expect(r.press('v', 'KeyV', { ctrlKey: true })).toBe(true);
    expect(r.tool.count()).toBe(3);
  });

  it('Ctrl-drags a handle to make a copy and move its point, the original left as it was; one step', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    const was = r.tool.records()[0]!;
    r.tool.select(0);
    r.tool.frame();
    r.drag(r.handles()[1]!, -0.25, 0, { ctrlKey: true });
    expect(r.tool.records()[0]).toEqual(was);
    expect(r.names()).toEqual(['Measurement 1', 'Measurement 2']);
    expect(r.tool.records()[1]!.points[1]![0]).toBeLessThan(0);
    expect(r.tool.selectedAll()).toEqual([1]);
    expect(r.edits).toEqual(['Measure', 'Copy measurement']);
  });

  it('snaps to the points of the measurements already made (Measurement Points)', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    const end = r.tool.records()[0]!.points[1]!;
    r.move(0.53, 0.03);
    expect(r.marker().className).toContain('is-measure');
    r.click(0.53, 0.03); r.click(0, 0.5);
    expect(r.tool.records()[1]!.points[0]).toEqual(end);
    // Off: the surface under the pointer instead.
    r.tool.setSettings({ snap: { measure: false } });
    r.move(0.53, 0.03);
    expect(r.marker().className).not.toContain('is-measure');
  });

  it("Alt over a selected path's line previews a new point; Alt+click adds it there; Alt+click on a point takes it away (never below two)", () => {
    const r = rig({ mode: 'path' });
    r.click(-0.5, 0); r.click(0, 0); r.click(0.5, 0);
    r.key('Enter');
    r.tool.select(0);
    r.tool.frame();
    const [p0, p1] = r.tool.records()[0]!.points;
    // No preview without Alt, nor off the line; with it, on the line.
    r.move(-0.25, 0);
    expect(r.addDot()).toBeNull();
    r.move(-0.25, 0.6, { altKey: true });
    expect(r.addDot()).toBeNull();
    r.move(-0.25, 0, { altKey: true });
    expect(r.addDot()).not.toBeNull();
    // Alt let go and pressed again with the pointer resting: the preview follows the key.
    r.keyUp('Alt', 'AltLeft');
    expect(r.addDot()).toBeNull();
    r.key('Alt', 'AltLeft');
    expect(r.addDot()).not.toBeNull();
    r.click(-0.25, 0, { altKey: true });
    const pts = r.tool.records()[0]!.points;
    expect(r.tool.records()).toHaveLength(1);                 // no new measurement begun
    expect(pts).toHaveLength(4);
    for (let a = 0; a < 3; a++) expect(pts[1]![a]).toBeCloseTo((p0![a]! + p1![a]!) / 2, 3);
    expect(r.edits.at(-1)).toBe('Add measurement point');
    // The tool off: the same.
    r.tool.setOn(false);
    r.click(0.25, 0, { altKey: true });
    expect(r.tool.records()[0]!.points).toHaveLength(5);
    r.tool.setOn(true);
    r.keyUp('Alt', 'AltLeft');
    r.tool.frame();
    r.handles()[2]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    expect(r.tool.records()[0]!.points).toHaveLength(4);
    r.tool.frame();
    r.handles()[1]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    expect(r.tool.records()[0]!.points).toHaveLength(3);
    expect(r.edits.at(-1)).toBe('Remove measurement point');
    r.tool.frame();
    r.handles()[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    r.tool.frame();
    r.handles()[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    expect(r.tool.records()[0]!.points).toHaveLength(2);
  });

  it('a new map lets every measurement go, the one under way too', () => {
    const r = rig();
    r.click(0, 0); r.click(0.5, 0);
    r.click(0, 0);
    r.tool.reset();
    expect(r.tool.keptWords()).toEqual([]);
    expect(r.labels()).toHaveLength(0);
    expect(r.tool.isOn()).toBe(true);
  });
  it('reads no layout in a frame with nothing of its own on screen (no measurement, no snap mark)', () => {
    // The page calls `frame` every drawn frame after its own DOM writes: a box read there forces style and layout on
    // every frame of the editor. With nothing to place, it is not read; once something is drawn it is.
    const r = rig();
    const viewport = r.marker().closest('.fx-measure-layer')!.parentElement!;
    const input = viewport.querySelector<HTMLElement>('.fx-measure-input')!;
    let reads = 0;
    viewport.getBoundingClientRect = () => { reads++; return rect(); };
    input.getBoundingClientRect = () => { reads++; return rect(); };
    r.tool.frame();
    r.tool.setOn(false);
    r.tool.frame();
    expect(reads).toBe(0);
    r.tool.setOn(true);
    r.click(0, 0); r.click(0.5, 0);
    reads = 0;
    r.tool.frame();
    expect(reads).toBeGreaterThan(0);
    expect(r.labels().some((l) => !l.hidden)).toBe(true);
  });
});
