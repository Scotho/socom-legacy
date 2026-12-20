// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three';
import { GAME_FRAME_DT, type WorldPoly } from '@s2u/scene';
import { bindAssetTilePicks, createAssetMode, type AssetModeHost, type AssetSession } from '../../src/forge/assetMode';
import { AGENT_EDIT_MODES } from '../../src/forge/agent/editorOps';
import type { EffectPlayback } from '../../src/forge/previewAssets';
import { readControls } from '../../src/forge/agent/controls';

/**
 * Asset mode (the Forge's owner (crispy, OT.R112), 2026-12-17: "Start Asset mode"): one asset alone on a stage of its
 * own, the Inspector showing it in the Inspector's sections and striped rows; a disc prop read-only, a project prop's hulls
 * edited, undone and redone apart from the map, saved into its definition. The viewport's left press is the mode's while
 * it is on, the camera's buttons the camera's.
 */
const poly = (material: number): WorldPoly => ({ modelName: 'm', path: 'm', region: 0, ditype: 2, material, ptcount: 3, cameratype: 0, points: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) });
const model = (): Mesh => new Mesh(new BoxGeometry(20, 10, 4), new MeshBasicMaterial());
const box = { kind: 'box' as const, centre: [0, 0.5, 0] as [number, number, number], size: [2, 1, 0.4] as [number, number, number], material: null };

function mode(sessions: Record<string, () => AssetSession>, confirm = true) {
  const pointer = document.createElement('div');
  document.body.append(pointer);
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  const host: AssetModeHost = {
    doc: document, pointer, camera: () => camera, navigating: () => false,
    lookFrom: vi.fn(), prepare: vi.fn(), setLook: vi.fn(),
    materials: [{ index: 0, label: 'Map default' }, { index: 3, label: 'STONE' }],
    session: async (a) => sessions[a]?.() ?? null,
    confirmDiscard: vi.fn(async () => confirm),
  };
  const m = createAssetMode(host);
  document.body.append(m.inspector);
  return { m, host, pointer };
}
const rows = (el: HTMLElement): string[] => [...el.querySelectorAll('.fx-prop-row')].filter((r) => !(r as HTMLElement).hidden && !(r.closest('details') as HTMLElement).hidden).map((r) => `${r.querySelector('dt')!.textContent}: ${r.querySelector('dd')!.textContent}`);
const press = (label: string, root: HTMLElement): void => { (root.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click(); };

describe('Asset mode', () => {
  it('is an agent edit mode', () => {
    expect(AGENT_EDIT_MODES).toContain('asset');
  });
  it('shows its Inspector only while on, and says when nothing is open', () => {
    const { m } = mode({});
    expect(m.inspector.hidden).toBe(true);
    m.setActive(true);
    expect(m.inspector.hidden).toBe(false);
    expect(m.inspector.querySelector('.fx-inspect-name')!.textContent).toBe('No asset open');
  });
  it('opens a disc prop read-only: its model on the stage, its faces counted by surface, nothing to save', async () => {
    const piece = model();
    const { m } = mode({ 'MP5:crate': () => ({ asset: 'MP5:crate', title: 'crate (MP5)', kind: 'Disc prop', model: piece, unitsPerMetre: 10, readOnly: { polys: [poly(3), poly(3), poly(0)] } }) });
    m.setActive(true);
    expect(await m.open('MP5:crate')).toBe(true);
    expect(m.current()).toBe('MP5:crate');
    expect(piece.parent?.parent).toBe(m.scene);
    expect(m.inspector.querySelector('.fx-inspect-kind')!.textContent).toBe('Disc prop');
    expect(rows(m.inspector)).toEqual(expect.arrayContaining(['Size (m): 2.00 × 1.00 × 0.40', 'Faces: 3', 'STONE: 2 faces', 'Map default: 1 face']));
    expect(m.inspector.querySelector<HTMLElement>('.fx-asset-foot')!.hidden).toBe(true);
  });
  it('edits a project prop\'s hulls with its own undo, reverts, and saves', async () => {
    const save = vi.fn(async () => true);
    const s = { asset: 'pack:p', title: 'fence', kind: 'Project prop', model: model(), unitsPerMetre: 10,
      edit: { hulls: [box], bounds: { min: [-1, 0, -0.2] as [number, number, number], max: [1, 1, 0.2] as [number, number, number] }, wrap: () => null, save, reimport: vi.fn() } };
    const { m } = mode({ 'pack:p': () => s });
    m.setActive(true);
    await m.open('pack:p');
    press('Add', m.inspector);
    expect(rows(m.inspector).filter((r) => r.startsWith('Box '))).toHaveLength(2);
    expect(m.dirty()).toBe(true);
    m.undo();
    expect(rows(m.inspector).filter((r) => r.startsWith('Box '))).toHaveLength(1);
    m.redo();
    expect(rows(m.inspector).filter((r) => r.startsWith('Box '))).toHaveLength(2);
    press('Revert', m.inspector);
    expect(m.dirty()).toBe(false);
    press('Delete hull', m.inspector);
    press('Save', m.inspector);
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith([]));
    await vi.waitFor(() => expect(m.dirty()).toBe(false));
  });
  it('asks before leaving unsaved edits for another asset, and stays when told no', async () => {
    const s = (asset: string): AssetSession => ({ asset, title: asset, kind: 'Project prop', model: model(), unitsPerMetre: 10,
      edit: { hulls: [box], bounds: { min: [0, 0, 0], max: [1, 1, 1] }, wrap: () => null, save: async () => true, reimport: () => undefined } });
    const { m, host } = mode({ a: () => s('a'), b: () => s('b') }, false);
    m.setActive(true);
    await m.open('a');
    press('Add', m.inspector);
    expect(await m.open('b')).toBe(false);
    expect(host.confirmDiscard).toHaveBeenCalled();
    expect(m.current()).toBe('a');
  });
  it('keeps the viewport\'s left press from the page while on; the camera\'s buttons pass', () => {
    const { m, pointer } = mode({});
    const page = vi.fn();
    pointer.addEventListener('pointerdown', page);
    const down = (button: number): void => { pointer.dispatchEvent(new MouseEvent('pointerdown', { button, bubbles: true, cancelable: true })); };
    down(0);
    expect(page).toHaveBeenCalledTimes(1);
    m.setActive(true);
    down(0);
    expect(page).toHaveBeenCalledTimes(1);
    down(2);
    expect(page).toHaveBeenCalledTimes(2);
  });
  it('in the mode a tile\'s press and click only pick the asset to show: the page\'s placing never hears them', () => {
    // The owner, 2026-12-17: "when I am in asset mode, and I click an asset in the asset browser, don't add it to the scene".
    const list = document.createElement('ul');
    const li = document.createElement('li');
    li.dataset['asset'] = 'MP5:crate';
    const pick = document.createElement('button');
    li.append(pick);
    list.append(li);
    document.body.append(list);
    let on = true;
    const open = vi.fn();
    bindAssetTilePicks(list, () => on, open);
    const place = vi.fn(), drag = vi.fn();
    li.addEventListener('click', place);
    list.addEventListener('pointerdown', drag);
    pick.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    pick.click();
    expect(drag).not.toHaveBeenCalled();
    expect(place).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('MP5:crate');
    expect(li.classList.contains('is-on')).toBe(true);
    on = false;
    pick.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    pick.click();
    expect(drag).toHaveBeenCalledTimes(1);
    expect(place).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it('its View section turns the asset\'s wireframe, light and textures for the page, and draws its bounds itself', async () => {
    // The owner, 2026-12-17: "In the view section, add a wireframe toggle, a lit toggle, texture toggle, object bounds".
    const piece = model();
    const { m, host } = mode({ c: () => ({ asset: 'c', title: 'c', kind: 'Disc prop', model: piece, unitsPerMetre: 10, readOnly: { polys: [] } }) });
    m.setActive(true);
    await m.open('c');
    const toggle = (label: string): HTMLInputElement => m.inspector.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    expect([toggle('Wireframe').checked, toggle('Lit').checked, toggle('Textured').checked, toggle('Bounds').checked]).toEqual([false, true, true, false]);
    // The wireframe drawn by the stage itself: the model is a clone of its template, which the world's own wireframe
    // (overlays added to the template) never reaches.
    const shown = (name: string): number => { let k = 0; m.scene.traverse((o) => { if (o.name === name && o.visible && o.parent?.visible !== false) k++; }); return k; };
    expect(shown('asset-wireframe')).toBe(0);
    toggle('Wireframe').click();
    expect(shown('asset-wireframe')).toBe(1);
    expect(host.setLook).not.toHaveBeenCalled();
    toggle('Lit').click();
    toggle('Textured').click();
    expect(host.setLook).toHaveBeenLastCalledWith({ lit: false, textured: false });
    expect(shown('asset-bounds')).toBe(0);
    toggle('Bounds').click();
    expect(shown('asset-bounds')).toBe(1);
  });
  it('adds a collision shape that fits the model, and edits its kind, rotation and sides; a turned box is a shape', async () => {
    // The owner, 2026-12-17: "Maybe we can have some basic collision shapes, like cynlinder, Sphere? what else makes sense"; "Build the shapes".
    const s: AssetSession = { asset: 'p', title: 'barrel', kind: 'Project prop', model: model(), unitsPerMetre: 10,
      edit: { hulls: [box], bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1.2, 0.5] }, wrap: () => null, save: async () => true, reimport: () => undefined } };
    const { m } = mode({ p: () => s });
    m.setActive(true);
    await m.open('p');
    const pick = (label: string, value: string): void => { const e = m.inspector.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; e.value = value; e.dispatchEvent(new Event('change')); };
    const field = (label: string): HTMLInputElement => m.inspector.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const set = (label: string, v: number): void => { const i = field(label); i.value = String(v); i.dispatchEvent(new Event('change')); };
    pick('Shape to add', 'cylinder');
    press('Add', m.inspector);
    expect(rows(m.inspector)).toContain('Cylinder 2: Default');
    expect(field('Size Y').value).toBe('1.2');
    expect(field('Sides').value).toBe('8');
    set('Sides', 12);
    set('Rotation Z', 90);
    pick('Shape', 'capsule');
    expect(rows(m.inspector)).toContain('Capsule 2: Default');
    expect([field('Sides').value, field('Rotation Z').value]).toEqual(['12', '90']);
    // The first hull, a box: turned, it is a shape (its face handles are a straight box's), its place and size kept.
    m.inspector.querySelector<HTMLElement>('[aria-label="Pick box 1"]')!.click();
    set('Rotation Y', 30);
    expect(rows(m.inspector)).toContain('Box 1: Default');
    expect(field('Sides').closest<HTMLElement>('.fx-prop-row')!.hidden).toBe(true);
    pick('Shape to add', 'sphere');
    press('Fit round it', m.inspector);
    expect(rows(m.inspector).filter((r) => /^(Box|Cylinder|Capsule|Sphere|Wedge|Cone|Convex) \d/.test(r))).toEqual(['Sphere 1: Default']);
  });
  // The owner, 2026-12-18: "basically all the assets that have a hover preview should be viewable here".
  const visible = (el: HTMLElement | null): boolean => !!el && !el.hidden;
  const sectionShown = (m: { inspector: HTMLElement }, name: string): boolean => [...m.inspector.querySelectorAll('details')]
    .some((d) => !(d as HTMLElement).hidden && d.querySelector('summary')!.textContent === name);
  // The owner, 2026-12-18: "for the texture, allow us to zoom in/out of the texture in the viewport".
  it('zooms a texture with the wheel over the viewport (the camera never hears it), and Fit puts it back', async () => {
    const { m, pointer } = mode({ t: () => ({ asset: 't', title: 'wall', kind: 'Texture', model: new Group(), unitsPerMetre: 10, flat: { picture: 'blob:wall' } }) });
    const camera = vi.fn();
    pointer.addEventListener('wheel', camera);
    m.setActive(true);
    await m.open('t');
    const zoom = (): string => m.inspector.querySelector('.fx-asset-zoom-words')!.textContent!;
    expect(zoom()).toBe('100%');
    pointer.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(camera).not.toHaveBeenCalled();
    expect(zoom()).not.toBe('100%');
    expect(pointer.querySelector<HTMLElement>('.fx-asset-stage-picture')!.style.transform).toContain('scale(');
    press('Zoom out', m.inspector);
    press('Fit', m.inspector);
    expect(zoom()).toBe('100%');
    press('Zoom in', m.inspector);
    expect(Number.parseInt(zoom(), 10)).toBeGreaterThan(100);
  });
  // The owner, 2026-12-18: "allow some sort of view settings, like sky box, or gray plane ... hard to see some effects".
  it('draws the stage on the background picked (dark, grey, sky), with a grey ground plane when asked, for a flat asset too', async () => {
    const { m } = mode({
      fx: () => ({ asset: 'fx', title: 'smoke', kind: 'Effect', model: model(), unitsPerMetre: 10 }),
      t: () => ({ asset: 't', title: 'wall', kind: 'Texture', model: new Group(), unitsPerMetre: 10, flat: { picture: null } }),
    });
    m.setActive(true);
    await m.open('fx');
    const bg = m.inspector.querySelector<HTMLSelectElement>('select[aria-label="Background"]')!;
    const dark = (m.scene.background as Color).getHex();
    bg.value = 'grey'; bg.dispatchEvent(new Event('change'));
    expect((m.scene.background as Color).getHex()).not.toBe(dark);
    bg.value = 'sky'; bg.dispatchEvent(new Event('change'));
    expect(m.scene.background).not.toBeInstanceOf(Color);
    const ground = (): boolean => m.scene.getObjectByName('asset-ground')?.visible ?? false;
    expect(ground()).toBe(false);
    const g = m.inspector.querySelector<HTMLInputElement>('input[aria-label="Ground"]')!;
    g.checked = true; g.dispatchEvent(new Event('change'));
    expect(ground()).toBe(true);
    await m.open('t');
    expect(sectionShown(m, 'View')).toBe(true);
    expect(rows(m.inspector).some((r) => r.startsWith('Background'))).toBe(true);
    expect(rows(m.inspector).some((r) => r.startsWith('Wireframe') || r.startsWith('Ground'))).toBe(false);
    expect(ground()).toBe(false);
    expect(m.inspector.querySelector('.fx-asset-stage-flat')).toBeNull();   // the card is the stage's, not the Inspector's
  });
  it('opens a texture flat: its picture over the stage, its details, no Collision section', async () => {
    const { m, pointer } = mode({ 'texture.MP5:wall': () => ({ asset: 'texture.MP5:wall', title: 'wall', kind: 'Texture', model: new Group(), unitsPerMetre: 10,
      flat: { picture: 'blob:wall' }, source: 'MP5, read-only', facts: [['Size', '256 × 256'], ['Format', '8-bit indexed']] }) });
    m.setActive(true);
    await m.open('texture.MP5:wall');
    const img = pointer.querySelector<HTMLImageElement>('.fx-asset-stage-flat img');
    expect(visible(pointer.querySelector('.fx-asset-stage-flat'))).toBe(true);
    expect(img?.getAttribute('src')).toBe('blob:wall');
    expect(rows(m.inspector)).toEqual(expect.arrayContaining(['Source: MP5, read-only', 'Size: 256 × 256', 'Format: 8-bit indexed']));
    expect(rows(m.inspector).some((r) => r.startsWith('Size (m)'))).toBe(false);
    expect(rows(m.inspector).some((r) => r.startsWith('Wireframe') || r.startsWith('Lit'))).toBe(false);
    expect(sectionShown(m, 'Collision')).toBe(false);
    expect(visible(pointer.querySelector('.fx-asset-stage-empty'))).toBe(false);
  });
  it('opens a sound: its card on the stage, Play and Stop in the Inspector, let go when another opens', async () => {
    let on = false;
    const play = { start: vi.fn(() => { on = true; }), stop: vi.fn(() => { on = false; }), playing: () => on, progress: () => (on ? 0.5 : null) };
    const dispose = vi.fn();
    const { m, pointer } = mode({
      'ambient.MP5:=sound:bird': () => ({ asset: 'ambient.MP5:=sound:bird', title: 'bird', kind: 'Sound', model: new Group(), unitsPerMetre: 10, flat: { sound: 'bird' }, play, dispose }),
      'texture.MP5:wall': () => ({ asset: 'texture.MP5:wall', title: 'wall', kind: 'Texture', model: new Group(), unitsPerMetre: 10, flat: { picture: null } }),
    });
    m.setActive(true);
    await m.open('ambient.MP5:=sound:bird');
    expect(pointer.querySelector('.fx-asset-stage-flat')!.textContent).toContain('bird');
    press('Play', m.inspector);
    expect(play.start).toHaveBeenCalled();
    m.frameTick();
    expect(m.inspector.querySelector('button[aria-label="Stop"]')).not.toBeNull();
    press('Stop', m.inspector);
    expect(play.stop).toHaveBeenCalled();
    press('Play', m.inspector);
    await m.open('texture.MP5:wall');
    expect(play.stop).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalled();
    expect(m.inspector.querySelector('button[aria-label="Play"]')?.closest<HTMLElement>('.fx-prop-row')?.hidden ?? true).toBe(true);
  });
  // The owner, 2026-12-18: "emitters with sounds don't seem to play the sound in the viewport".
  it('starts an emitter\'s or a sound\'s play as it opens when the session asks (autoplay), and stops it when the mode is left', async () => {
    let on = false;
    const play = { start: vi.fn(() => { on = true; }), stop: vi.fn(() => { on = false; }), playing: () => on, progress: () => null };
    const { m } = mode({
      e: () => ({ asset: 'e', title: 'copter', kind: 'Emitter', model: model(), unitsPerMetre: 10, play, autoplay: true }),
      q: () => ({ asset: 'q', title: 'quiet', kind: 'Emitter', model: model(), unitsPerMetre: 10, play: { ...play, start: vi.fn() }, autoplay: false }),
    });
    m.setActive(true);
    await m.open('e');
    expect(play.start).toHaveBeenCalledTimes(1);
    m.setActive(false);
    expect(play.stop).toHaveBeenCalledTimes(1);
    m.setActive(true);
    await m.open('q');
    expect(play.start).toHaveBeenCalledTimes(1);
  });
  it('opens a 3D asset with no collision of its own (an effect, a door): View shown, no Collision section', async () => {
    const piece = model();
    const { m, pointer } = mode({ 'door.MP5:bdoor': () => ({ asset: 'door.MP5:bdoor', title: 'bdoor', kind: 'Door', model: piece, unitsPerMetre: 10, source: 'MP5, read-only' }) });
    m.setActive(true);
    await m.open('door.MP5:bdoor');
    expect(piece.parent?.parent).toBe(m.scene);
    expect(sectionShown(m, 'View')).toBe(true);
    expect(sectionShown(m, 'Collision')).toBe(false);
    expect(visible(pointer.querySelector('.fx-asset-stage-flat'))).toBe(false);
    expect(rows(m.inspector)).toContain('Size (m): 2.00 × 1.00 × 0.40');
  });
  it('plays an effect from a timeline over the viewport: play / pause, restart, a frame\'s step either way, speed, loop, its steps marked', async () => {
    let time = 0.4, playing = true, speed = 1, looping = true, muted = false;
    const pb: EffectPlayback = {
      markers: [{ t: 0, kind: 'sound', labels: ['.BANG'] }, { t: 0.5, kind: 'particles', labels: ['smoke on', 'fire on'] }],
      speeds: [0.25, 0.5, 1, 2], length: () => 1, span: () => 1, time: () => time, progress: () => time,
      playing: () => playing, setPlaying: vi.fn((on: boolean) => { playing = on; }), speed: () => speed, setSpeed: vi.fn((v: number) => { speed = v; }),
      looping: () => looping, setLooping: vi.fn((on: boolean) => { looping = on; }),
      muted: () => muted, setMuted: vi.fn((on: boolean) => { muted = on; }),
      step: vi.fn(() => { playing = false; time += GAME_FRAME_DT; }), seek: vi.fn((t: number) => { time = t; }), restart: vi.fn(() => { time = 0; }), tick: vi.fn(),
    };
    const { m, pointer } = mode({
      'MP5:=effect:fx': () => ({ asset: 'MP5:=effect:fx', title: 'fx', kind: 'Effect', model: new Group(), unitsPerMetre: 10, playback: pb,
        play: { start: vi.fn(), stop: vi.fn(), playing: () => false, progress: () => null } }),
      'MP5:crate': () => ({ asset: 'MP5:crate', title: 'crate', kind: 'Disc prop', model: model(), unitsPerMetre: 10 }),
    });
    const bar = pointer.querySelector<HTMLElement>('.fx-asset-transport')!;
    expect(bar.hidden).toBe(true);
    m.setActive(true);
    await m.open('MP5:=effect:fx');
    m.frameTick();
    expect(bar.hidden).toBe(false);
    expect(bar.querySelector('.fx-asset-transport-time')!.textContent).toBe('0.40 / 1.00 s');
    // An agent's, as `editor.controls` area `timeline` reads them (the buttons' own code run by `editor.control`).
    expect(m.timeline).toBe(bar);
    expect(readControls({ timeline: m.timeline }).map((c) => `${c.control.key} ${c.control.kind}`)).toEqual([
      'timeline/timeline/restart button', 'timeline/timeline/step back a frame button', 'timeline/timeline/pause button',
      'timeline/timeline/step forward a frame button', 'timeline/timeline/loop toggle', 'timeline/timeline/sound toggle', 'timeline/timeline/speed select',
      'timeline/timeline/time range',
    ]);
    // The bar is its preview: the Inspector's Preview row (Play and its little timeline) is not shown beside it.
    expect(rows(m.inspector).some((r) => r.startsWith('Preview'))).toBe(false);
    press('Sound', bar);
    expect(muted).toBe(true);
    m.frameTick();
    expect(bar.querySelector('button[aria-label="Sound"]')!.getAttribute('aria-pressed')).toBe('false');
    const marks = [...bar.querySelectorAll<HTMLElement>('.fx-asset-transport-mark')];
    expect(marks.map((x) => [x.dataset['kind'], x.style.left])).toEqual([['sound', '0%'], ['particles', '50%']]);
    expect(marks[1]!.title).toBe('0.50 s \u2014 particles: smoke on, fire on');
    press('Pause', bar);
    expect(playing).toBe(false);
    m.frameTick();
    expect(bar.querySelector('button[aria-label="Play"]')).not.toBeNull();
    press('Step forward a frame', bar);
    expect(pb.step).toHaveBeenCalled();
    press('Step back a frame', bar);
    expect(pb.seek).toHaveBeenLastCalledWith(expect.closeTo(0.4, 6));
    press('Restart', bar);
    expect(pb.restart).toHaveBeenCalled();
    press('Loop', bar);
    expect(looping).toBe(false);
    const sp = bar.querySelector<HTMLSelectElement>('select[aria-label="Speed"]')!;
    sp.value = '0.25'; sp.dispatchEvent(new Event('change'));
    expect(speed).toBe(0.25);
    const scrub = bar.querySelector<HTMLInputElement>('input[type="range"][aria-label="Time"]')!;
    scrub.value = '0.75'; scrub.dispatchEvent(new Event('input'));
    expect(pb.seek).toHaveBeenLastCalledWith(0.75);
    // A press on the bar is the bar's: the viewport's camera and picks never hear it.
    const heard = vi.fn();
    pointer.addEventListener('pointerdown', heard);
    bar.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(heard).not.toHaveBeenCalled();
    // ...and the bar's own controls do hear it (a drag along the track: the mode's own press on the stage never takes it).
    const scrubHeard = vi.fn();
    scrub.addEventListener('pointerdown', scrubHeard);
    scrub.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(scrubHeard).toHaveBeenCalled();
    await m.open('MP5:crate');
    expect(bar.hidden).toBe(true);
  });
  it('frames an effect on its preview\'s own frame, as the hover does, not on particles left far off by its dry run', async () => {
    // `./previewAssets` `ambientPreview`: an unseen 60-unit box marked `forgePreviewFrame`, beside the particle batches,
    // whose buffers still hold the dry run's cloud (a fire's smoke 360 units up) when the Inspector opens it. Framed on
    // that cloud, the camera stood ~600 units off -- past the flames' far fade (280-600), so they drew nothing.
    const effect = new Group();
    const frame = new Mesh(new BoxGeometry(60, 60, 60), new MeshBasicMaterial({ visible: false }));
    frame.position.y = 30;
    frame.userData['forgePreviewFrame'] = true;
    const smoke = new Mesh(new BoxGeometry(10, 10, 10), new MeshBasicMaterial());
    smoke.position.set(0, 360, 0);
    effect.add(frame, smoke);
    const { m, host } = mode({ 'fx': () => ({ asset: 'fx', title: 'fire_med', kind: 'Effect', model: effect, unitsPerMetre: 10 }) });
    m.setActive(true);
    await m.open('fx');
    expect(rows(m.inspector)).toContain('Size (m): 6.00 × 6.00 × 6.00');
    // The camera looks at the frame's centre (0, 30, 0) from about as far as the 60-unit frame asks.
    const [from, to] = (host.lookFrom as ReturnType<typeof vi.fn>).mock.calls.at(-1)! as [number[], number[]];
    expect(to).toEqual([0, 30, 0]);
    expect(Math.hypot(from[0]! - to[0]!, from[1]! - to[1]!, from[2]! - to[2]!)).toBeLessThan(200);
  });
});
