import { Box3, Box3Helper, BufferAttribute, BufferGeometry, BoxGeometry, Color, DataTexture, EquirectangularReflectionMapping, GridHelper, LinearFilter, PlaneGeometry, RGBAFormat, SRGBColorSpace, Group, LineSegments, Mesh, WireframeGeometry, Raycaster, Scene, Vector2, Vector3, type Camera, type Object3D } from 'three';
import { LineBasicNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import type { WorldPoly } from '@s2u/scene';
import { HULL_PROP_COLOUR, hullViewBuffers } from './hull';
import { EditHistory, fitShape, hullPoints, moveBoxFace, SHAPE_KINDS, SHAPE_NAMES, SHAPE_SIDES_DEFAULT, SHAPE_SIDES_MAX, SHAPE_SIDES_MIN, type PropHullEdit, type ShapeKind, type V3 } from './propEdit';
import { scrubNumber } from './scrub';
import { previewFrameOf } from './assetPreview';
import type { EffectPlayback } from './previewAssets';
import { GAME_FRAME_DT } from '@s2u/scene';

/**
 * Asset mode (the Forge's owner (crispy, OT.R112), 2026-12-17: "should we generalize this to just be an asset
 * viewer/editor ... Should this be a new mode instead of just a new window? We kind of need to have the asset brower
 * open, and side property panel open as well"; "Start Asset mode"). A browser adaptation with no original: the editor's
 * fourth mode, beside Object, Geometry and AI Navigation. One asset stands alone at the origin of a stage of its own
 * (`scene`), drawn by the viewport's renderer and seen by its camera in place of the map; the Assets dock picks it, the
 * Inspector shows it in its own sections and striped rows. Props first: a disc prop read-only (its model and the disc's
 * collision), a project prop's hulls edited (`./propEdit`) -- boxes by their face handles or their centre and size, each
 * hull's surface, undone and redone apart from the map's edits, and saved into its definition.
 */

/** One asset open in the mode: what the page made of it. */
export interface AssetSession {
  /** Its key (the asset browser's). */
  readonly asset: string;
  /** Its name, as the asset browser lists it. */
  readonly title: string;
  /** Its kind, as the Inspector's head names it. */
  readonly kind: string;
  /** The asset drawn: the page's own piece, in game units (left to the page: its materials are the world's). */
  readonly model: Object3D;
  /** Game units a metre (the hulls are metres; the model is game units). */
  readonly unitsPerMetre: number;
  /**
   * A flat asset (the Forge's owner (crispy, OT.R112), 2026-12-18: "basically all the assets that have a hover preview
   * should be viewable here"): shown as its hover preview shows it, a card over the stage in a model's stead -- a
   * texture's picture (its URL, null while it is read) or a sound's speaker and name. Its `model` an empty group then.
   */
  readonly flat?: { picture: string | null } | { sound: string };
  /** What it plays (a sound's, an emitter's sounds): the Asset section's Play / Stop and its timeline. */
  readonly play?: AssetPlay;
  /**
   * Its play started as it opens (the Forge's owner (crispy, OT.R112), 2026-12-18: "emitters with sounds don't seem to play the
   * sound in the viewport"): as its hover preview plays it, under the asset browser's Sound on hover.
   */
  readonly autoplay?: boolean;
  /** An effect's play (`./previewAssets` `effectPlayback`): the viewport's timeline bar, its steps marked. */
  readonly playback?: EffectPlayback;
  /** Where its own run stands, 0 to 1, or null (an effect's particles): the Asset section's timeline while nothing else plays. */
  progress?(): number | null;
  /** The Asset section's Source words; by default the disc's (`readOnly`) or the project's. */
  readonly source?: string;
  /** The Asset section's further rows: what its hover preview says of it (a texture's size and format, a tile's words). */
  readonly facts?: readonly (readonly [string, string])[];
  /** Its own things let go (a preview's renderer parts, a sound stopped) when another opens or the mode is left for good. */
  dispose?(): void;
  /** A disc prop: its hull's polygons (game units, model space), shown and never edited. */
  readonly readOnly?: { polys: readonly WorldPoly[] };
  /** A project prop: its hulls to edit, and what its buttons ask of the page. */
  readonly edit?: {
    hulls: PropHullEdit[];
    /** The model's bounds, metres. */
    bounds: { min: V3; max: V3 };
    /** One convex hull wrapped round the model, or null (flat, or too detailed), the page saying why. */
    wrap(): PropHullEdit | null;
    /** The hulls written into the definition; true when saved. */
    save(hulls: readonly PropHullEdit[]): Promise<boolean>;
    /** The prop's import window again. */
    reimport(): void;
  };
}

/** A sound's play in the Asset Inspector (the page's own preview player, the asset browser's ▶). */
export interface AssetPlay {
  start(): void;
  stop(): void;
  playing(): boolean;
  /** Where it stands, 0 to 1, or null (not playing, or no length). */
  progress(): number | null;
}

/** The View section's switches the page draws with (the asset's world view's own). */
export interface AssetLook { lit: boolean; textured: boolean }

export interface AssetModeHost {
  readonly doc: Document;
  /** The viewport's pointer layer: a left press there is the mode's (a hull's pick, a face handle's drag). */
  readonly pointer: HTMLElement;
  /** The viewport's camera now. */
  camera(): Camera;
  /** The viewport's camera is flying, panning or orbiting (its own buttons). */
  navigating(): boolean;
  /** The camera put at `from`, looking at `to`; its near and far planes. */
  lookFrom(from: readonly [number, number, number], to: readonly [number, number, number], near: number, far: number): void;
  /**
   * The asset's look from the View section, for the page to put on its world views as its Display menu's switches are
   * (lit, textured: the materials the model shares with its template); the map's own put back when the mode is left.
   * Its wireframe is the stage's own (the world's overlays reach the template, never the model cloned from it).
   */
  setLook?(look: AssetLook): void;
  /** The world's materials compiled for the viewport's renderer (its `prepare`). */
  prepare(objects: readonly Object3D[], scene: Scene): void;
  /** Every surface the map's table names (index, words). */
  readonly materials: readonly { index: number; label: string }[];
  /** Asset `asset` made ready to open, or null (the page said why). */
  session(asset: string): Promise<AssetSession | null>;
  /** Whether to drop unsaved edits (the page's own confirm card). */
  confirmDiscard(): Promise<boolean>;
}

export interface AssetMode {
  /** The stage the viewport draws in the mode. */
  readonly scene: Scene;
  /** The Inspector's body in the mode (the page puts it beside its other Inspectors). */
  readonly inspector: HTMLElement;
  /** The View section's switches now (the page draws the asset's world view with them while the mode is on). */
  look(): AssetLook;
  /** On or off: the stage's pointer and keys heard while on. */
  setActive(on: boolean): void;
  active(): boolean;
  /** Asset `asset` opened (unsaved edits asked about first); false when it stayed. */
  open(asset: string): Promise<boolean>;
  /** The asset open now, or null. */
  current(): string | null;
  /** Unsaved edits. */
  dirty(): boolean;
  /** The view put round the asset (F). */
  frame(): void;
  /** The mode's own undo and redo (the toolbar's while it is on). */
  undo(): void;
  redo(): void;
  /** The picked hull deleted (the Delete key's while the mode is on). */
  remove(): void;
  /** The asset's (or a hull's) point under the pointer, for the camera's orbit and pan; else its middle. */
  pointUnder(clientX: number, clientY: number): Vector3 | null;
  /** Once a frame before the draw: the face handles kept their size on the screen. */
  frameTick(): void;
  /** The viewport's timeline bar for an effect (its controls an agent's, `editor.controls` area `timeline`). */
  readonly timeline: HTMLElement;
  dispose(): void;
}

/** Colours (browser adaptations): the selected hull's lines and fill, its face handles by axis, the grid. */
const SELECTED_COLOUR = 0xffffff, AXIS_COLOURS = [0xe8343a, 0x35d07f, 0x3d8bff] as const;
const GRID_LINE = 0x4a4d52, GRID_CENTRE = 0x7a7d82, BACKDROP = 0x24272b, BOUNDS_COLOUR = 0xf2c14e;
/**
 * The stage's backgrounds and its ground (browser adaptations; the Forge's owner (crispy, OT.R112), 2026-12-18: "allow some
 * sort of view settings, like sky box, or gray plane. right now it is a black background and hard to see some effects"):
 * the dark backdrop, a mid grey, and a sky -- an equirectangular gradient, a pale horizon under a blue zenith over a grey
 * ground -- and a grey plane under the asset.
 */
export const ASSET_BACKGROUNDS = [['dark', 'Dark'], ['grey', 'Grey'], ['sky', 'Sky']] as const;
export type AssetBackground = typeof ASSET_BACKGROUNDS[number][0];
const GREY_BACKDROP = 0x6b6e73, GROUND_COLOUR = 0xb4b7bb;
const SKY_ZENITH = [0x3f, 0x6f, 0xb0], SKY_HORIZON = [0xc9, 0xd8, 0xe6], SKY_GROUND = [0x5a, 0x5c, 0x60];
/** The texture's zoom (a browser adaptation): a wheel notch's or a button's step, and its least and most. */
const ZOOM_STEP = 1.25, ZOOM_MIN = 0.1, ZOOM_MAX = 32;
/** The sky (`ASSET_BACKGROUNDS`): a column of colours, top to bottom, read as an equirectangular background. */
const skyTexture = (): DataTexture => {
  const h = 128, w = 4, data = new Uint8Array(w * h * 4);
  const mix = (a: number[], b: number[], t: number): number[] => a.map((v, i) => Math.round(v + (b[i]! - v) * t));
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);                                     // row 0 is v = 0, the nadir; the last row the zenith
    const c = v < 0.5 ? mix(SKY_GROUND, SKY_HORIZON, Math.pow(v / 0.5, 3)) : mix(SKY_HORIZON, SKY_ZENITH, Math.pow((v - 0.5) / 0.5, 0.6));
    for (let x = 0; x < w; x++) data.set([c[0]!, c[1]!, c[2]!, 255], (y * w + x) * 4);
  }
  const t = new DataTexture(data, w, h, RGBAFormat);
  t.mapping = EquirectangularReflectionMapping;
  t.colorSpace = SRGBColorSpace;
  t.magFilter = t.minFilter = LinearFilter;                  // a smooth gradient, no bands
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
};
/** A face handle's edge, as a share of its distance from the eye; a click that moved under this many pixels is a pick. */
const HANDLE_SHARE = 0.018, CLICK_SLOP = 4;

const tag = <K extends keyof HTMLElementTagNameMap>(doc: Document, name: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = doc.createElement(name);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function createAssetMode(host: AssetModeHost): AssetMode {
  const { doc } = host;
  let on = false;

  /* ---------- the stage ---------- */
  const scene = new Scene();
  scene.background = new Color(BACKDROP);
  const modelHolder = new Group();
  const overlay = new Group();
  scene.add(modelHolder, overlay);
  // The stage with no asset open (the Forge's owner (crispy, OT.R112), 2026-12-18: "when no asset is selected, have an empty default text over
  // the viewport that says something like select asset to edit/view. Make it look nice"): a note over the viewport,
  // never in the pointer's way, shown while the mode is on and nothing is open (`drawEmpty`).
  const emptyNote = tag(host.doc, 'div', 'fx-asset-stage-empty');
  emptyNote.setAttribute('role', 'status');
  emptyNote.innerHTML = '<svg class="fx-asset-stage-empty-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>';
  emptyNote.append(tag(host.doc, 'div', 'fx-asset-stage-empty-title', 'No asset selected'),
    tag(host.doc, 'div', 'fx-asset-stage-empty-text', 'Select an asset in the Assets panel to view it, or one of your project\u2019s to edit it.'));
  emptyNote.hidden = true;
  host.pointer.append(emptyNote);
  const drawEmpty = (): void => { emptyNote.hidden = !on || session !== null; flatCard.hidden = !on || !session?.flat; transport.hidden = !on || !session?.playback; };
  // A flat asset's card over the stage (`AssetSession.flat`): a texture's picture on a checker, or a sound's speaker,
  // its name and its timeline -- never in the pointer's way (its Play is the Inspector's).
  const flatCard = tag(host.doc, 'div', 'fx-asset-stage-flat');
  flatCard.hidden = true;
  host.pointer.append(flatCard);
  const flatBar = tag(host.doc, 'span');
  // An effect's timeline bar along the viewport's foot (the Forge's owner (crispy, OT.R112), 2026-12-20: "just do 1 and
  // 2 for now": play / pause, restart, a frame's step, speed, loop; a timeline with the effect's steps marked). A browser
  // adaptation: the game plays an effect once at its pace; this is the preview's play only (`./previewAssets`
  // `effectPlayback`). Its presses are its own -- the viewport's camera and picks never hear them.
  const transport = tag(host.doc, 'div', 'fx-asset-transport');
  transport.setAttribute('role', 'group');
  transport.setAttribute('aria-label', 'Timeline');
  transport.hidden = true;
  for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'contextmenu'] as const) transport.addEventListener(type, (e) => e.stopPropagation());
  const svg = (d: string): string => `<svg class="fx-ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    play: svg('<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>'),
    pause: svg('<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/>'),
    restart: svg('<path d="M6 5v14"/><path d="M19 5v14L9 12z" fill="currentColor" stroke="none"/>'),
    back: svg('<path d="M17 6v12l-8-6z" fill="currentColor" stroke="none"/><path d="M7 6v12"/>'),
    forward: svg('<path d="M7 6v12l8-6z" fill="currentColor" stroke="none"/><path d="M17 6v12"/>'),
    loop: svg('<path d="M4 11V9a3 3 0 0 1 3-3h11l-3-3M20 13v2a3 3 0 0 1-3 3H6l3 3"/>'),
    sound: svg('<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
    muted: svg('<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>'),
  };
  const tbtn = (label: string, icon: string, title: string): HTMLButtonElement => {
    const b = tag(host.doc, 'button', 'fx-asset-transport-btn');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = title;
    b.innerHTML = icon;
    return b;
  };
  const restartBtn = tbtn('Restart', ICONS.restart, 'Back to its start');
  const backBtn = tbtn('Step back a frame', ICONS.back, 'One game frame back (the original\u2019s 29.97 Hz frame), paused');
  const playPause = tbtn('Pause', ICONS.pause, 'Pause it');
  const forwardBtn = tbtn('Step forward a frame', ICONS.forward, 'One game frame on (the original\u2019s 29.97 Hz frame), paused');
  const loopBtn = tbtn('Loop', ICONS.loop, 'Play it again at its end');
  loopBtn.setAttribute('aria-pressed', 'true');
  // Its sounds as the playhead reaches them (`EffectPlayback.muted`): on, or silenced.
  const soundBtn = tbtn('Sound', ICONS.sound, 'Its sounds, as the timeline reaches them (the asset browser\u2019s preview volume)');
  soundBtn.setAttribute('aria-pressed', 'true');
  const speedSel = tag(host.doc, 'select', 'fx-asset-transport-speed');
  speedSel.setAttribute('aria-label', 'Speed');
  speedSel.title = 'Its speed';
  const track = tag(host.doc, 'div', 'fx-asset-transport-track');
  const marksLayer = tag(host.doc, 'div', 'fx-asset-transport-marks');
  const scrub = tag(host.doc, 'input', 'fx-asset-transport-scrub');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.step = String(GAME_FRAME_DT);
  scrub.setAttribute('aria-label', 'Time');
  track.append(marksLayer, scrub);
  const timeWords = tag(host.doc, 'span', 'fx-asset-transport-time');
  transport.append(restartBtn, backBtn, playPause, forwardBtn, loopBtn, soundBtn, speedSel, track, timeWords);
  host.pointer.append(transport);
  const secs = (t: number): string => t.toFixed(2);
  let shownPlaying: boolean | null = null, shownTime = '', scrubbing = false;
  /** The bar as the playback stands, each frame (`frameTick`). */
  const drawTransport = (): void => {
    const pb = session?.playback;
    if (!pb || transport.hidden) return;
    const now = pb.playing();
    if (now !== shownPlaying) {
      shownPlaying = now;
      playPause.setAttribute('aria-label', now ? 'Pause' : 'Play');
      playPause.title = now ? 'Pause it' : 'Play it';
      playPause.innerHTML = now ? ICONS.pause : ICONS.play;
    }
    const t = Math.min(pb.time(), pb.span());
    const words = `${secs(t)} / ${pb.length() === null ? `${secs(pb.span())}+` : secs(pb.span())} s`;
    if (words !== shownTime) { shownTime = words; timeWords.textContent = words; }
    if (!scrubbing) scrub.value = String(t);
    scrub.style.setProperty('--fx-progress', `${Math.round(pb.progress() * 1000) / 10}%`);
    loopBtn.setAttribute('aria-pressed', String(pb.looping()));
    loopBtn.classList.toggle('is-on', pb.looping());
    const heard = !pb.muted();
    if (soundBtn.getAttribute('aria-pressed') !== String(heard)) {
      soundBtn.setAttribute('aria-pressed', String(heard));
      soundBtn.classList.toggle('is-on', heard);
      soundBtn.innerHTML = heard ? ICONS.sound : ICONS.muted;
    }
  };
  /** The bar made for a session's playback: its marks, its span, its speeds. */
  const buildTransport = (pb: EffectPlayback | undefined): void => {
    shownPlaying = null; shownTime = '';
    marksLayer.replaceChildren();
    speedSel.replaceChildren();
    if (!pb) return;
    const span = pb.span();
    scrub.max = String(span);
    for (const m of pb.markers) {
      const mark = tag(host.doc, 'span', 'fx-asset-transport-mark');
      mark.dataset['kind'] = m.kind;
      mark.style.left = `${Math.round((span > 0 ? m.t / span : 0) * 1000) / 10}%`;
      mark.title = `${secs(m.t)} s \u2014 ${m.kind}: ${m.labels.join(', ')}`;
      marksLayer.append(mark);
    }
    for (const v of pb.speeds) {
      const o = tag(host.doc, 'option', '', `${v}\u00d7`);
      o.value = String(v);
      speedSel.append(o);
    }
    speedSel.value = String(pb.speed());
    drawTransport();
  };
  const withPlayback = (f: (pb: EffectPlayback) => void) => (): void => { const pb = session?.playback; if (pb) { f(pb); drawTransport(); } };
  playPause.addEventListener('click', withPlayback((pb) => pb.setPlaying(!pb.playing())));
  restartBtn.addEventListener('click', withPlayback((pb) => pb.restart()));
  forwardBtn.addEventListener('click', withPlayback((pb) => pb.step()));
  backBtn.addEventListener('click', withPlayback((pb) => { pb.setPlaying(false); pb.seek(Math.max(0, pb.time() - GAME_FRAME_DT)); }));
  loopBtn.addEventListener('click', withPlayback((pb) => pb.setLooping(!pb.looping())));
  soundBtn.addEventListener('click', withPlayback((pb) => pb.setMuted(!pb.muted())));
  speedSel.addEventListener('change', withPlayback((pb) => pb.setSpeed(Number(speedSel.value))));
  // A drag along the track: paused while it is held, the run replayed to the time under it (`EffectPlayback.seek`).
  let resume = false;
  scrub.addEventListener('pointerdown', () => { const pb = session?.playback; if (!pb) return; scrubbing = true; resume = pb.playing(); pb.setPlaying(false); });
  const endScrub = (): void => { if (!scrubbing) return; scrubbing = false; if (resume) session?.playback?.setPlaying(true); resume = false; drawTransport(); };
  scrub.addEventListener('pointerup', endScrub);
  scrub.addEventListener('pointercancel', endScrub);
  scrub.addEventListener('change', endScrub);
  scrub.addEventListener('input', withPlayback((pb) => pb.seek(Number(scrub.value))));
  const drawFlat = (s: AssetSession | null): void => {
    flatCard.replaceChildren();
    flatCard.classList.remove('is-picture', 'is-sound');
    const f = s?.flat;
    if (!f) return;
    if ('picture' in f) {
      flatCard.classList.add('is-picture');
      const frame = tag(host.doc, 'div', 'fx-asset-stage-picture');
      if (f.picture) { const img = tag(host.doc, 'img'); img.alt = s!.title; img.src = f.picture; frame.append(img); }
      else frame.append(tag(host.doc, 'span', 'fx-dim', 'Reading the picture\u2026'));
      flatCard.append(frame);
    } else {
      flatCard.classList.add('is-sound');
      const art = tag(host.doc, 'div', 'fx-asset-stage-speaker');
      art.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
      const bar = tag(host.doc, 'div', 'fx-asset-stage-timeline');
      bar.append(flatBar);
      flatCard.append(art, tag(host.doc, 'div', 'fx-asset-stage-empty-title', f.sound), bar);
    }
  };
  let grid: GridHelper | null = null;
  let session: AssetSession | null = null;
  let upm = 10;
  const bounds = new Box3();
  const size = new Vector3();
  let reach = 1;
  const handles: Mesh[] = [];
  const fills: Mesh[] = [];

  const frame = (): void => {
    if (!session) return;
    if (session.flat) { if ('picture' in session.flat) fitPicture(); return; }
    const centre = bounds.isEmpty() ? new Vector3() : bounds.getCenter(new Vector3());
    const cam = host.camera();
    const fov = 'fov' in cam ? (cam as { fov: number }).fov : 60;
    const distance = (reach * 0.5) / Math.tan((fov * Math.PI) / 360) * 1.6 + reach * 0.5;
    const away = new Vector3(Math.sin(Math.PI / 5), 0.55, Math.cos(Math.PI / 5)).normalize().multiplyScalar(distance);
    host.lookFrom(centre.clone().add(away).toArray() as [number, number, number], centre.toArray() as [number, number, number], distance / 1000, distance * 100);
  };

  /* ---------- what is drawn over the model ---------- */
  /** The face handles' draw order: after every other thing on the stage (`handleMaterials`). */
  const HANDLE_RENDER_ORDER = 1000;
  const lineMaterial = new LineBasicNodeMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.9 });
  const fillMaterial = new MeshBasicNodeMaterial({ color: HULL_PROP_COLOUR, transparent: true, opacity: 0.06, depthWrite: false });
  const pickedFill = new MeshBasicNodeMaterial({ color: SELECTED_COLOUR, transparent: true, opacity: 0.16, depthWrite: false });
  // The face handles over everything (the Forge's owner (crispy, OT.R112), 2026-12-18: "always draw the rgb cubes on top of everything, so
  // that it doesn't get hidden behind the mesh"): no depth test, and in the transparent pass, which draws after the
  // opaque one, at the last `renderOrder` (`HANDLE_RENDER_ORDER`) -- a see-through mesh or the hull's fill drawn later
  // would cover an opaque handle.
  const handleMaterials = AXIS_COLOURS.map((c) => new MeshBasicNodeMaterial({ color: c, depthTest: false, depthWrite: false, transparent: true }));
  const handleBox = new BoxGeometry(1, 1, 1);
  const clearOverlay = (): void => {
    for (const o of [...overlay.children]) {
      overlay.remove(o);
      const g = (o as Mesh).geometry;
      if (g && g !== handleBox) g.dispose();
    }
  };
  const rgb = (hex: number): [number, number, number] => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
  const units = (p: readonly number[]): [number, number, number] => [p[0]! * upm, p[1]! * upm, p[2]! * upm];
  const handleScale = (m: Mesh): void => { m.scale.setScalar(host.camera().position.distanceTo(m.position) * HANDLE_SHARE); };

  let hulls: PropHullEdit[] = [];
  let picked = -1;
  let history = new EditHistory<{ hulls: PropHullEdit[]; picked: number }>({ hulls, picked });
  const dirty = (): boolean => !!session?.edit && history.changed && history.now.hulls !== session.edit.hulls;

  /* ---------- the Inspector: its sections and striped rows ---------- */
  const button = (label: string, title: string, cls = 'fx-tool'): HTMLButtonElement => {
    const b = tag(doc, 'button', cls, label);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', label);
    return b;
  };
  const check = (label: string, value: boolean): HTMLInputElement => {
    const i = tag(doc, 'input');
    i.type = 'checkbox';
    i.checked = value;
    i.setAttribute('aria-label', label);
    return i;
  };
  /** A section as the Inspector's are (`.fx-fold`), its rows the Inspector's striped name / value rows. */
  const section = (title: string): { fold: HTMLDetailsElement; rows: HTMLDListElement } => {
    // The regular Inspector's section (`./panels/inspectorPanel` `section`): its fold reaching the panel's edges, its rows inside.
    const fold = tag(doc, 'details', 'fx-fold fx-inspect-section fx-asset-section');
    fold.open = true;
    const rows = tag(doc, 'dl', 'fx-inspect-data');
    fold.append(tag(doc, 'summary', 'fx-inspect-section-title', title), rows);
    return { fold, rows };
  };
  const row = (rows: HTMLElement, name: string, ...value: (HTMLElement | string)[]): HTMLDivElement => {
    const r = tag(doc, 'div', 'fx-prop-row');
    const dd = tag(doc, 'dd');
    dd.append(...value);
    const dt = tag(doc, 'dt', '', name);
    dt.title = name;                             // a name cut short by its column, whole on hover
    r.append(dt, dd);
    rows.append(r);
    return r;
  };
  const words = (text: string, cls = ''): HTMLSpanElement => tag(doc, 'span', `fx-asset-value ${cls}`.trim(), text);

  const inspector = tag(doc, 'div', 'fx-inspector fx-section fx-asset-inspector');
  inspector.hidden = true;
  const head = tag(doc, 'div', 'fx-inspect-head');
  const headName = tag(doc, 'div', 'fx-inspect-name', '');
  const headKind = tag(doc, 'span', 'fx-inspect-kind', '');
  head.append(headName, headKind);
  const empty = tag(doc, 'div', 'fx-dim fx-asset-empty', 'Pick an asset in the Assets dock to open it here.');
  const foot = tag(doc, 'div', 'fx-asset-foot');

  const assetSec = section('Asset');
  const sourceWords = words(''), sizeWords = words('');
  row(assetSec.rows, 'Source', sourceWords);
  const assetSizeRow = row(assetSec.rows, 'Size (m)', sizeWords);
  /** The session's own rows (`facts`), after Size; Play and its timeline last. */
  const factRows = tag(doc, 'div', 'fx-asset-facts');
  factRows.style.display = 'contents';
  assetSec.rows.append(factRows);
  const playBtn = button('Play', 'Play it (the asset browser\u2019s Loop sounds and volume)');
  const timeline = tag(doc, 'div', 'fx-asset-timeline');
  const timelineFill = tag(doc, 'span');
  timeline.append(timelineFill);
  const playBox = tag(doc, 'div', 'fx-asset-buttons');
  playBox.append(playBtn, timeline);
  const playRow = row(assetSec.rows, 'Preview', playBox);
  let playingNow = false;
  /** The Play row and the timelines (the Inspector's and a sound card's) as the session's play stands, each frame. */
  const drawPlay = (): void => {
    const p = session?.play;
    const now = !!p?.playing();
    if (now !== playingNow) {
      playingNow = now;
      playBtn.textContent = now ? 'Stop' : 'Play';
      playBtn.setAttribute('aria-label', now ? 'Stop' : 'Play');
      playBtn.title = now ? 'Stop it' : 'Play it (the asset browser\u2019s Loop sounds and volume)';
      playBtn.classList.toggle('is-on', now);
    }
    const f = (p ? p.progress() : null) ?? session?.progress?.() ?? null;
    const w = f === null ? '0%' : `${Math.round(Math.max(0, Math.min(1, f)) * 1000) / 10}%`;
    if (timelineFill.style.width !== w) timelineFill.style.width = w;
    if (flatBar.style.width !== w) flatBar.style.width = w;
  };
  playBtn.addEventListener('click', () => {
    const p = session?.play;
    if (!p) return;
    if (p.playing()) p.stop(); else p.start();
    drawPlay();
  });
  const viewSec = section('View');
  const showModel = check('Show model', true), showHull = check('Show collision', true);
  const wireIn = check('Wireframe', false), litIn = check('Lit', true), texIn = check('Textured', true), boundsIn = check('Bounds', false);
  const frameBtn = button('Frame', 'Frame the asset (F)');
  const bgIn = tag(doc, 'select', 'fx-select');
  bgIn.setAttribute('aria-label', 'Background');
  bgIn.title = 'What the stage is drawn on';
  for (const [v, label] of ASSET_BACKGROUNDS) { const o = tag(doc, 'option', '', label); o.value = v; bgIn.append(o); }
  const groundIn = check('Ground', false);
  groundIn.title = 'A grey plane under the asset';
  const zoomOut = button('\u2212', 'Zoom out (the wheel over the viewport)');
  zoomOut.setAttribute('aria-label', 'Zoom out');
  const zoomIn = button('+', 'Zoom in (the wheel over the viewport)');
  zoomIn.setAttribute('aria-label', 'Zoom in');
  const zoomFit = button('Fit', 'The picture whole, in the middle (F)');
  const zoomWords = words('100%', 'fx-asset-zoom-words');
  const zoomBox = tag(doc, 'div', 'fx-asset-buttons');
  zoomBox.append(zoomOut, zoomWords, zoomIn, zoomFit);
  row(viewSec.rows, 'Background', bgIn);
  const zoomRow = row(viewSec.rows, 'Zoom', zoomBox);
  /** The rows a model's look needs, hidden for a flat asset (`drawInspector`). */
  const modelRows = [
    row(viewSec.rows, 'Ground', groundIn),
    row(viewSec.rows, 'Model', showModel),
    row(viewSec.rows, 'Collision', showHull),
    row(viewSec.rows, 'Wireframe', wireIn),
    row(viewSec.rows, 'Lit', litIn),
    row(viewSec.rows, 'Textured', texIn),
    row(viewSec.rows, 'Bounds', boundsIn),
    row(viewSec.rows, 'Camera', frameBtn),
  ];
  const look = (): AssetLook => ({ lit: litIn.checked, textured: texIn.checked });
  for (const i of [litIn, texIn]) i.addEventListener('change', () => { host.setLook?.(look()); });
  // The model's triangles' edges over it (a browser adaptation, the world's Wireframe look: white lines), built once an asset.
  const wireMaterial = new LineBasicNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
  let wire: Group | null = null;
  const dropWire = (): void => {
    if (!wire) return;
    scene.remove(wire);
    for (const c of wire.children) (c as LineSegments).geometry.dispose();
    wire = null;
  };
  const drawWire = (): void => {
    if (!wireIn.checked || !session) { if (wire) wire.visible = false; return; }
    if (!wire) {
      wire = new Group();
      wire.name = 'asset-wireframe';
      session.model.updateMatrixWorld(true);
      session.model.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const l = new LineSegments(new WireframeGeometry(mesh.geometry), wireMaterial);
        l.matrixAutoUpdate = false;
        l.matrix.copy(mesh.matrixWorld);
        l.renderOrder = 1;
        wire!.add(l);
      });
      scene.add(wire);
    }
    wire.visible = true;
  };
  wireIn.addEventListener('change', drawWire);
  // The model's bounds (a browser adaptation): a box round what is drawn, its size the Asset section's.
  const boundsLines = new Box3Helper(bounds, BOUNDS_COLOUR);
  boundsLines.name = 'asset-bounds';
  boundsLines.visible = false;
  scene.add(boundsLines);
  boundsIn.addEventListener('change', () => { boundsLines.visible = boundsIn.checked && !bounds.isEmpty(); });
  showModel.addEventListener('change', () => { modelHolder.visible = showModel.checked; });
  showHull.addEventListener('change', () => { overlay.visible = showHull.checked; });
  frameBtn.addEventListener('click', frame);
  // The background and the ground (`ASSET_BACKGROUNDS`), kept from one asset to the next.
  let sky: DataTexture | null = null;
  const drawBackground = (): void => {
    const v = bgIn.value as AssetBackground;
    if (v === 'sky') { sky ??= skyTexture(); scene.background = sky; }
    else scene.background = new Color(v === 'grey' ? GREY_BACKDROP : BACKDROP);
  };
  bgIn.addEventListener('change', drawBackground);
  const groundMaterial = new MeshBasicNodeMaterial({ color: GROUND_COLOUR });
  const ground = new Mesh(new PlaneGeometry(1, 1), groundMaterial);
  ground.name = 'asset-ground';
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = -1;
  ground.visible = false;
  scene.add(ground);
  const drawGround = (): void => {
    ground.visible = groundIn.checked && !!session && !session.flat;
    if (!ground.visible) return;
    const r = Math.max(reach, 1e-3) * 6;
    ground.scale.set(r, r, 1);
    const c = bounds.isEmpty() ? new Vector3() : bounds.getCenter(new Vector3());
    ground.position.set(c.x, (bounds.isEmpty() ? 0 : Math.min(bounds.min.y, 0)) - reach * 0.002, c.z);
  };
  groundIn.addEventListener('change', drawGround);
  // A texture's zoom and pan (the Forge's owner (crispy, OT.R112), 2026-12-18: "for the texture, allow us to zoom in/out of the texture in
  // the viewport"): the wheel over the viewport, the View section's buttons, a left drag to move it; Fit (F) puts it back.
  let zoom = 1, panX = 0, panY = 0;
  const drawZoom = (): void => {
    const pic = flatCard.querySelector<HTMLElement>('.fx-asset-stage-picture');
    if (pic) pic.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    zoomWords.textContent = `${Math.round(zoom * 100)}%`;
  };
  const zoomBy = (f: number): void => {
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom * f));
    panX *= next / zoom; panY *= next / zoom;
    zoom = next;
    drawZoom();
  };
  const fitPicture = (): void => { zoom = 1; panX = 0; panY = 0; drawZoom(); };
  zoomOut.addEventListener('click', () => zoomBy(1 / ZOOM_STEP));
  zoomIn.addEventListener('click', () => zoomBy(ZOOM_STEP));
  zoomFit.addEventListener('click', fitPicture);
  const pictureOpen = (): boolean => !!session?.flat && 'picture' in session.flat;
  const onWheel = (e: WheelEvent): void => {
    if (!on || !pictureOpen()) return;
    e.stopImmediatePropagation();                // the camera never hears it
    e.preventDefault();
    if (e.deltaY) zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
  };
  host.pointer.addEventListener('wheel', onWheel, { capture: true, passive: false });
  let panFrom: { x: number; y: number; px: number; py: number; id: number } | null = null;
  const hullSec = section('Collision');
  const pickSec = section('Hull');
  const xyz = (label: string, min: number, unit = 'metres', rate = 0.01, digits = 3): HTMLInputElement[] => ['X', 'Y', 'Z'].map((a) => {
    const i = tag(doc, 'input', 'fx-num fx-stepper');
    i.type = 'number';
    i.step = String(rate);
    if (min > 0) i.min = String(min);
    i.setAttribute('aria-label', `${label} ${a}`);
    i.title = `${label} ${a}, ${unit} · drag to change, click to type`;
    scrubNumber(i, { rate, digits });
    return i;
  });
  /** A shape picker: its kinds by their words. */
  const shapePicker = (label: string): HTMLSelectElement => {
    const sel = tag(doc, 'select', 'fx-select');
    sel.setAttribute('aria-label', label);
    for (const k of SHAPE_KINDS) { const o = tag(doc, 'option', '', SHAPE_NAMES[k]); o.value = k; sel.append(o); }
    return sel;
  };
  /**
   * An X / Y / Z row as the regular Inspector's Transform draws one (`./panels/inspectorPanel`): its caption, then its three
   * fields across the panel's width, in the section's own `.fx-fields` block.
   */
  const fieldRow = (fields: HTMLElement, caption: string, ins: HTMLInputElement[]): HTMLDivElement => {
    const r = tag(doc, 'div', 'fx-field-row');
    r.append(tag(doc, 'div', 'fx-field-caption', caption));
    ins.forEach((i, k) => { const f = tag(doc, 'label', `fx-field fx-field--${'xyz'[k]}`); f.append(tag(doc, 'span', '', 'XYZ'[k]!), i); r.append(f); });
    fields.append(r);
    return r;
  };
  const centreIn = xyz('Centre', 0), sizeIn = xyz('Size', 0.001), turnIn = xyz('Rotation', 0, 'degrees', 1, 1);
  const kindIn = shapePicker('Shape');
  const sidesIn = tag(doc, 'input', 'fx-num fx-stepper');
  sidesIn.type = 'number';
  sidesIn.min = String(SHAPE_SIDES_MIN);
  sidesIn.max = String(SHAPE_SIDES_MAX);
  sidesIn.step = '1';
  sidesIn.setAttribute('aria-label', 'Sides');
  sidesIn.title = `Sides round it, ${SHAPE_SIDES_MIN}-${SHAPE_SIDES_MAX}: each is collision faces the game tests · drag to change, click to type`;
  scrubNumber(sidesIn, { rate: 0.2, digits: 0 });
  const addKind = shapePicker('Shape to add');
  const surfaceIn = tag(doc, 'select', 'fx-select');
  surfaceIn.setAttribute('aria-label', 'Surface');
  { const o = tag(doc, 'option', '', 'Default'); o.value = ''; surfaceIn.append(o); }
  for (const m of host.materials) { const o = tag(doc, 'option', '', m.label); o.value = String(m.index); surfaceIn.append(o); }
  const kindRow = row(pickSec.rows, 'Shape', kindIn);
  const shapeRow = row(pickSec.rows, 'Shape', words('Convex: Fit round it to size it', 'fx-dim'));
  const pickFields = tag(doc, 'div', 'fx-fields');
  const centreRow = fieldRow(pickFields, 'Centre (m)', centreIn);
  const sizeRow = fieldRow(pickFields, 'Size (m)', sizeIn);
  const turnRow = fieldRow(pickFields, 'Rotation (°)', turnIn);
  const pickMore = tag(doc, 'dl', 'fx-inspect-data');
  pickSec.fold.append(pickFields, pickMore);
  const sidesRow = row(pickMore, 'Sides', sidesIn);
  row(pickMore, 'Surface', surfaceIn);
  const addBox = button('Add', 'Add the shape picked beside it, the size of the model');
  const boxRound = button('Fit round it', 'Replace every hull with one of the shape picked beside it, round the model');
  const wrap = button('Wrap convex', 'Replace every hull with one convex hull wrapped round the model');
  const remove = button('Delete hull', 'Delete the picked hull (Delete)');
  const reimportBtn = button('Re-import…', 'Open the import window again (its collision is made anew there)');
  const revertBtn = button('Revert', 'Put back the collision as it was last saved');
  const saveBtn = button('Save', 'Write the collision into the prop', 'fx-tool fx-primary');
  inspector.append(head, empty, assetSec.fold, viewSec.fold, hullSec.fold, pickSec.fold, foot);

  /** A surface's name alone (the table's label up to its ` · ` note, which its row's hover keeps). */
  const surfaceWords = (m: number | null): string => (m === null ? 'Default' : (host.materials.find((x) => x.index === m)?.label ?? `Material ${m}`).split(' · ')[0]!);
  const surfaceNote = (m: number): string => host.materials.find((x) => x.index === m)?.label ?? `Material ${m}`;
  const metres = (v: number): string => (v / upm).toFixed(2);

  /* ---------- drawing the hulls ---------- */
  const drawOverlay = (): void => {
    clearOverlay();
    fills.length = 0; handles.length = 0;
    if (!session) return;
    if (session.readOnly) {
      const e = hullViewBuffers(session.readOnly.polys.map((p) => ({ ...p }))).edges;
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(e.positions, 3));
      g.setAttribute('color', new BufferAttribute(e.colors, 3));
      overlay.add(new LineSegments(g, lineMaterial));
      return;
    }
    const ep: number[] = [], ec: number[] = [];
    hulls.forEach((h, i) => {
      const { vertices, faces } = hullPoints(h);
      const c = rgb(i === picked ? SELECTED_COLOUR : HULL_PROP_COLOUR);
      const tp: number[] = [];
      for (const f of faces) {
        for (let k = 0; k < f.length; k++) { ep.push(...units(vertices[f[k]!]!), ...units(vertices[f[(k + 1) % f.length]!]!)); ec.push(...c, ...c); }
        for (let k = 1; k + 1 < f.length; k++) tp.push(...units(vertices[f[0]!]!), ...units(vertices[f[k]!]!), ...units(vertices[f[k + 1]!]!));
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(Float32Array.from(tp), 3));
      const fill = new Mesh(g, i === picked ? pickedFill : fillMaterial);
      fill.userData['hull'] = i;
      fill.renderOrder = 1;
      overlay.add(fill);
      fills.push(fill);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(ep), 3));
    g.setAttribute('color', new BufferAttribute(Float32Array.from(ec), 3));
    const lines = new LineSegments(g, lineMaterial);
    lines.renderOrder = 2;
    overlay.add(lines);
    const h = hulls[picked];
    if (h?.kind === 'box') {
      for (const axis of [0, 1, 2] as const) for (const s of [-1, 1] as const) {
        const at = units(h.centre);
        at[axis] += s * h.size[axis] / 2 * upm;
        const m = new Mesh(handleBox, handleMaterials[axis]!);
        m.position.set(...at);
        handleScale(m);
        m.renderOrder = HANDLE_RENDER_ORDER;
        m.userData['face'] = { axis, side: s };
        overlay.add(m);
        handles.push(m);
      }
    }
  };

  /* ---------- drawing the Inspector ---------- */
  /** A hull's word: its shape's, Box for a straight box, Convex for any other hull. */
  const hullName = (h: PropHullEdit): string => (h.kind === 'shape' ? SHAPE_NAMES[h.shape] : h.kind === 'box' ? 'Box' : 'Convex');
  const drawFields = (): void => {
    const h = session?.edit ? hulls[picked] : undefined;
    pickSec.fold.hidden = !h;
    if (!h) return;
    const sized = h.kind !== 'convex';
    centreRow.hidden = sizeRow.hidden = turnRow.hidden = kindRow.hidden = pickFields.hidden = !sized;
    shapeRow.hidden = sized;
    sidesRow.hidden = h.kind !== 'shape' || h.shape === 'box' || h.shape === 'wedge';
    const put = (i: HTMLInputElement, v: number, step: number): void => { if (doc.activeElement !== i) i.value = String(Math.round(v / step) * step === 0 ? 0 : Math.round(v / step) * step); };
    if (sized) {
      centreIn.forEach((i, k) => put(i, h.centre[k]!, 0.001));
      sizeIn.forEach((i, k) => put(i, h.size[k]!, 0.001));
      turnIn.forEach((i, k) => put(i, h.kind === 'shape' ? h.rotation[k]! : 0, 0.1));
      kindIn.value = h.kind === 'shape' ? h.shape : 'box';
    }
    if (h.kind === 'shape') put(sidesIn, h.sides, 1);
    surfaceIn.value = h.material === null ? '' : String(h.material);
    pickSec.fold.querySelector('summary')!.textContent = `${hullName(h)} ${picked + 1}`;
  };
  const drawInspector = (): void => {
    hullSec.rows.replaceChildren();
    foot.replaceChildren();
    empty.hidden = !!session;
    assetSec.fold.hidden = !session;
    // A flat asset has no model to look at round (no View); only a prop has collision of its own.
    viewSec.fold.hidden = !session;
    for (const r of modelRows) r.hidden = !!session?.flat;
    zoomRow.hidden = !session?.flat || !('picture' in session.flat);
    hullSec.fold.hidden = !session || (!session.readOnly && !session.edit);
    assetSizeRow.hidden = !session || !!session.flat;
    // An effect's play is its timeline bar over the viewport: no Preview row beside it.
    playRow.hidden = (!session?.play && !session?.progress) || !!session?.playback;
    playBtn.hidden = !session?.play;
    factRows.replaceChildren();
    for (const [k, v] of session?.facts ?? []) row(factRows, k, words(v));
    foot.hidden = !session?.edit;
    if (!session) {
      headName.textContent = 'No asset open';
      headKind.textContent = 'Asset';
      pickSec.fold.hidden = true;
      return;
    }
    headName.textContent = session.title;
    headKind.textContent = session.kind;
    sourceWords.textContent = session.source ?? (session.readOnly ? 'The disc\'s, read-only' : 'The project\'s');
    sizeWords.textContent = `${metres(size.x)} × ${metres(size.y)} × ${metres(size.z)}`;
    if (session.readOnly) {
      const polys = session.readOnly.polys;
      row(hullSec.rows, 'Faces', words(String(polys.length)));
      const used = new Map<number, number>();
      for (const p of polys) used.set(p.material, (used.get(p.material) ?? 0) + 1);
      for (const [m, n] of [...used].sort((a, b) => b[1] - a[1])) {
        const r = row(hullSec.rows, surfaceWords(m), words(`${n} face${n === 1 ? '' : 's'}`));
        r.querySelector('dt')!.title = surfaceNote(m);
      }
      if (!polys.length) row(hullSec.rows, 'Faces', words('None: visual only', 'fx-dim'));
      drawFields();
      return;
    }
    if (!session.edit) { drawFields(); return; }
    hulls.forEach((h, i) => {
      const r = row(hullSec.rows, `${hullName(h)} ${i + 1}`, words(surfaceWords(h.material)));
      r.classList.add('fx-asset-hull');
      r.classList.toggle('is-on', i === picked);
      r.tabIndex = 0;
      r.setAttribute('role', 'button');
      r.setAttribute('aria-label', `Pick ${hullName(h).toLowerCase()} ${i + 1}`);
      r.setAttribute('aria-pressed', String(i === picked));
      const choose = (): void => { picked = i; drawOverlay(); drawInspector(); };
      r.addEventListener('click', choose);
      r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { choose(); e.preventDefault(); } });
    });
    if (!hulls.length) row(hullSec.rows, 'Hulls', words('None: visual only', 'fx-dim'));
    const add = tag(doc, 'div', 'fx-asset-buttons');
    add.append(addKind, addBox, boxRound, wrap);
    row(hullSec.rows, 'Add', add);
    row(hullSec.rows, 'Picked', remove);
    remove.disabled = picked < 0;
    saveBtn.disabled = revertBtn.disabled = !dirty();
    foot.append(reimportBtn, tag(doc, 'span', 'fx-asset-spacer'), revertBtn, saveBtn);
    drawFields();
  };

  /* ---------- edits ---------- */
  const commit = (next: PropHullEdit[], nextPicked: number): void => {
    hulls = next;
    picked = Math.min(nextPicked, hulls.length - 1);
    history.push({ hulls, picked });
    drawOverlay();
    drawInspector();
  };
  const restore = (s: { hulls: PropHullEdit[]; picked: number }): void => { hulls = s.hulls; picked = s.picked; drawOverlay(); drawInspector(); };
  /** The shape picked to add, round the model (a box a straight box: its face handles). */
  const boundsBox = (): PropHullEdit => {
    const b = session!.edit!.bounds;
    const material = hulls[picked]?.material ?? null;
    const kind = addKind.value as ShapeKind;
    if (kind !== 'box') return fitShape(kind, b, material);
    let box: PropHullEdit = { kind: 'box', centre: [0, 1, 2].map((i) => (b.min[i]! + b.max[i]!) / 2) as V3, size: [0, 1, 2].map((i) => b.max[i]! - b.min[i]!) as V3, material };
    // A flat side widened, as the import widens it, by the face handles' own least.
    for (const a of [0, 1, 2] as const) if (box.kind === 'box' && box.size[a] <= 0) box = moveBoxFace(box, a, 1, box.centre[a]);
    return box;
  };
  addBox.addEventListener('click', () => commit([...hulls, boundsBox()], hulls.length));
  boxRound.addEventListener('click', () => commit([boundsBox()], 0));
  wrap.addEventListener('click', () => {
    const w = session?.edit?.wrap();
    if (w) commit([{ ...w, material: hulls[picked]?.material ?? null }], 0);
  });
  remove.addEventListener('click', () => { if (picked >= 0) commit(hulls.filter((_, i) => i !== picked), Math.max(0, picked - 1)); });
  /**
   * The picked hull from its fields: its shape, place, size, rotation and sides. A straight box stays a box (its face
   * handles); turned, or picked as another shape, it is a shape; a shape picked as an upright box is a box again.
   */
  const fromFields = (): void => {
    const h = hulls[picked];
    if (!h || h.kind === 'convex') return;
    const num = (i: HTMLInputElement, was: number, ok: (v: number) => boolean = Number.isFinite): number => (ok(i.valueAsNumber) ? i.valueAsNumber : was);
    const centre = centreIn.map((i, k) => num(i, h.centre[k]!)) as V3;
    const size = sizeIn.map((i, k) => num(i, h.size[k]!, (v) => Number.isFinite(v) && v > 0)) as V3;
    const rotation = turnIn.map((i, k) => num(i, h.kind === 'shape' ? h.rotation[k]! : 0)) as V3;
    const shape = kindIn.value as ShapeKind;
    const sides = h.kind === 'shape' && shape !== 'box' && shape !== 'wedge' && h.shape !== 'box' && h.shape !== 'wedge'
      ? Math.max(SHAPE_SIDES_MIN, Math.min(SHAPE_SIDES_MAX, Math.round(num(sidesIn, h.sides)))) : SHAPE_SIDES_DEFAULT[shape];
    const next: PropHullEdit = shape === 'box' && rotation.every((d) => d === 0)
      ? { kind: 'box', centre, size, material: h.material }
      : { kind: 'shape', shape, centre, size, rotation, sides, material: h.material };
    commit(hulls.map((x, i) => (i === picked ? next : x)), picked);
  };
  for (const i of [...centreIn, ...sizeIn, ...turnIn, sidesIn]) i.addEventListener('change', fromFields);
  kindIn.addEventListener('change', fromFields);
  surfaceIn.addEventListener('change', () => {
    if (!hulls[picked]) return;
    const m = surfaceIn.value === '' ? null : Number(surfaceIn.value);
    commit(hulls.map((x, i) => (i === picked ? { ...x, material: m } : x)), picked);
  });
  revertBtn.addEventListener('click', () => {
    const edit = session?.edit;
    if (!edit) return;
    hulls = edit.hulls;
    picked = hulls.length ? 0 : -1;
    history = new EditHistory({ hulls, picked });
    drawOverlay();
    drawInspector();
  });
  saveBtn.addEventListener('click', () => {
    const edit = session?.edit;
    if (!edit) return;
    saveBtn.disabled = true;
    void edit.save(hulls).then((ok) => {
      // Saved: what is saved is now the prop's own, so nothing is unsaved.
      if (ok && session?.edit === edit) { edit.hulls = hulls; history = new EditHistory({ hulls, picked }); }
      drawInspector();
    });
  });
  reimportBtn.addEventListener('click', () => { session?.edit?.reimport(); });

  /* ---------- the viewport's left button: a hull's pick, a face handle's drag ---------- */
  const ray = new Raycaster();
  const ndc = (e: { clientX: number; clientY: number }): Vector2 => {
    const r = host.pointer.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const pointUnder = (x: number, y: number): Vector3 | null => {
    ray.setFromCamera(ndc({ clientX: x, clientY: y }), host.camera());
    const hit = ray.intersectObjects([modelHolder, ...fills], true)[0];
    return hit ? hit.point.clone() : bounds.isEmpty() ? null : bounds.getCenter(new Vector3());
  };
  let drag: { axis: 0 | 1 | 2; side: -1 | 1; base: PropHullEdit; origin: Vector3; offset: number; id: number } | null = null;
  let down: { x: number; y: number } | null = null;
  /** Where along the axis line through `origin` the pointer's ray passes nearest (the line's own parameter). */
  const alongAxis = (e: PointerEvent, origin: Vector3, axis: 0 | 1 | 2): number => {
    ray.setFromCamera(ndc(e), host.camera());
    const d = new Vector3().setComponent(axis, 1);
    const w0 = origin.clone().sub(ray.ray.origin);
    const b = d.dot(ray.ray.direction), dd = d.dot(w0), ee = ray.ray.direction.dot(w0);
    const den = 1 - b * b;
    return den < 1e-9 ? 0 : (b * ee - dd) / den;
  };
  // Heard first (capture) and kept from the page's own left press (its selection, its placing) while the mode is on;
  // the camera's buttons (right, middle, Alt) pass to the camera.
  const onDown = (e: PointerEvent): void => {
    if (!on || e.button !== 0 || e.altKey || host.navigating()) return;
    if (transport.contains(e.target as Node)) return;                // the timeline bar's own press (a drag along its track)
    e.stopImmediatePropagation();
    e.preventDefault();
    down = { x: e.clientX, y: e.clientY };
    if (pictureOpen()) { panFrom = { x: e.clientX, y: e.clientY, px: panX, py: panY, id: e.pointerId }; host.pointer.setPointerCapture?.(e.pointerId); return; }
    if (!session?.edit || !showHull.checked) return;
    ray.setFromCamera(ndc(e), host.camera());
    const hit = ray.intersectObjects(handles, false)[0];
    const h = hulls[picked];
    if (!hit || !h) return;
    const face = hit.object.userData['face'] as { axis: 0 | 1 | 2; side: -1 | 1 };
    const origin = hit.object.position.clone();
    drag = { ...face, base: h, origin, offset: alongAxis(e, origin, face.axis), id: e.pointerId };
    host.pointer.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent): void => {
    if (on && panFrom && e.pointerId === panFrom.id) {
      e.stopImmediatePropagation();
      panX = panFrom.px + e.clientX - panFrom.x;
      panY = panFrom.py + e.clientY - panFrom.y;
      drawZoom();
      return;
    }
    if (!on || !drag || e.pointerId !== drag.id) return;
    e.stopImmediatePropagation();
    const t = alongAxis(e, drag.origin, drag.axis) - drag.offset;
    const to = (drag.origin.getComponent(drag.axis) + t) / upm;
    hulls = hulls.map((h, i) => (i === picked ? moveBoxFace(drag!.base, drag!.axis, drag!.side, to) : h));
    drawOverlay();
    drawFields();
  };
  const onUp = (e: PointerEvent): void => {
    if (!on) return;
    if (panFrom && e.pointerId === panFrom.id) panFrom = null;
    if (drag && e.pointerId === drag.id) {
      e.stopImmediatePropagation();
      drag = null;
      down = null;
      commit(hulls, picked);
      return;
    }
    if (!down) return;
    e.stopImmediatePropagation();
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < CLICK_SLOP && session?.edit && showHull.checked) {
      // A click: the hull under it picked, the nearest first; on nothing, none.
      ray.setFromCamera(ndc(e), host.camera());
      const hit = ray.intersectObjects(fills, false)[0];
      const at = hit ? hit.object.userData['hull'] as number : -1;
      if (at !== picked) { picked = at; drawOverlay(); drawInspector(); }
    }
    down = null;
  };
  host.pointer.addEventListener('pointerdown', onDown, true);
  host.pointer.addEventListener('pointermove', onMove, true);
  host.pointer.addEventListener('pointerup', onUp, true);
  host.pointer.addEventListener('pointercancel', onUp, true);

  /* ---------- opening an asset ---------- */
  /** The open session let go: its play stopped, its model off the stage, its own things released. */
  const release = (): void => {
    if (!session) return;
    if (session.play?.playing()) session.play.stop();
    modelHolder.remove(session.model);
    session.dispose?.();
  };
  const load = (s: AssetSession | null): void => {
    release();
    session = s;
    drawFlat(s);
    buildTransport(s?.playback);
    zoom = 1; panX = 0; panY = 0; panFrom = null;
    drawZoom();
    playingNow = !playingNow;                    // the Play row drawn anew (`drawPlay`)
    if (grid) { scene.remove(grid); grid.geometry.dispose(); (grid.material as { dispose(): void }).dispose(); grid = null; }
    bounds.makeEmpty();
    if (s) {
      upm = s.unitsPerMetre;
      modelHolder.add(s.model);
      // An effect's on its preview's own frame, as the hover frames it (`previewFrameOf`); any other asset on itself.
      bounds.setFromObject(previewFrameOf(s.model) ?? s.model);
      size.copy(bounds.isEmpty() ? new Vector3(10, 10, 10) : bounds.getSize(new Vector3()));
      reach = Math.max(size.x, size.y, size.z, 1e-3);
      const cell = 10 ** Math.floor(Math.log10(reach / 2));
      const cells = Math.max(4, Math.ceil((reach * 2) / cell / 2) * 2);
      grid = new GridHelper(cells * cell, cells, GRID_CENTRE, GRID_LINE);
      grid.visible = !s.flat;
      scene.add(grid);
      host.prepare([s.model], scene);
    }
    boundsLines.visible = boundsIn.checked && !bounds.isEmpty();
    drawGround();
    dropWire();
    drawWire();
    hulls = s?.edit ? s.edit.hulls : [];
    picked = hulls.length ? 0 : -1;
    history = new EditHistory({ hulls, picked });
    drawOverlay();
    drawInspector();
    if (s?.play && s.autoplay && on) s.play.start();
    drawPlay();
    if (s && on) frame();
    drawEmpty();
  };

  const mode: AssetMode = {
    scene,
    inspector,
    look,
    setActive(next) {
      if (next === on) return;
      on = next;
      inspector.hidden = !on;
      drag = null; down = null;
      if (!on && session?.play?.playing()) { session.play.stop(); drawPlay(); }
      if (on && session) frame();
      drawEmpty();
    },
    active: () => on,
    async open(asset) {
      if (session?.asset === asset) { frame(); return true; }
      if (dirty() && !(await host.confirmDiscard())) return false;
      const s = await host.session(asset);
      if (!s) return false;
      load(s);
      return true;
    },
    current: () => session?.asset ?? null,
    dirty,
    frame,
    undo: () => { if (session?.edit) restore(history.undo()); },
    redo: () => { if (session?.edit) restore(history.redo()); },
    remove: () => { if (session?.edit && picked >= 0) remove.click(); },
    pointUnder,
    frameTick: () => { for (const m of handles) handleScale(m); drawPlay(); drawTransport(); },
    timeline: transport,
    dispose() {
      host.pointer.removeEventListener('pointerdown', onDown, true);
      host.pointer.removeEventListener('pointermove', onMove, true);
      host.pointer.removeEventListener('pointerup', onUp, true);
      host.pointer.removeEventListener('pointercancel', onUp, true);
      release();
      session = null;
      host.pointer.removeEventListener('wheel', onWheel, true);
      sky?.dispose();
      ground.geometry.dispose();
      groundMaterial.dispose();
      clearOverlay();
      handleBox.dispose();
      for (const m of [lineMaterial, fillMaterial, pickedFill, ...handleMaterials]) m.dispose();
      if (grid) { grid.geometry.dispose(); (grid.material as { dispose(): void }).dispose(); }
      dropWire();
      wireMaterial.dispose();
      emptyNote.remove();
      flatCard.remove();
      boundsLines.geometry.dispose();
      (boundsLines.material as { dispose(): void }).dispose();
    },
  };
  load(null);
  return mode;
}

/**
 * The Assets dock's tiles in Asset mode (the Forge's owner (crispy, OT.R112), 2026-12-17: "when I am in asset mode, and I
 * click an asset in the asset browser, don't add it to the scene. now it is purely just for selecting to see which asset
 * I should show"): while `on()`, a tile's press and its click are the mode's alone -- heard first (capture) and kept from
 * the page's own (the placing a click arms, the drag a press starts) -- and the click (a pointer's or a key's) opens the
 * tile's asset, lit as picked. A tile's star and play buttons keep theirs. Off, nothing is taken.
 */
export function bindAssetTilePicks(list: HTMLElement, on: () => boolean, open: (asset: string) => void): () => void {
  const tileOf = (e: Event): HTMLElement | null => {
    const t = e.target as Element | null;
    if (!t || t.closest('.fx-star, .fx-asset-play')) return null;
    const tile = t.closest<HTMLElement>('[data-asset]');
    return tile && list.contains(tile) && tile.dataset['asset'] ? tile : null;
  };
  const press = (e: PointerEvent): void => {
    if (!on() || e.button !== 0 || !tileOf(e)) return;
    e.stopImmediatePropagation();                // no drag to place
  };
  const click = (e: MouseEvent): void => {
    if (!on()) return;
    const tile = tileOf(e);
    if (!tile) return;
    e.stopImmediatePropagation();
    e.stopPropagation();                         // the tile's own click (its placing) never runs
    e.preventDefault();
    for (const t of list.querySelectorAll('[data-asset].is-on')) t.classList.remove('is-on');
    tile.classList.add('is-on');
    open(tile.dataset['asset']!);
  };
  list.addEventListener('pointerdown', press, true);
  list.addEventListener('click', click, true);
  return () => { list.removeEventListener('pointerdown', press, true); list.removeEventListener('click', click, true); };
}
