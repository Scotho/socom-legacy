import './assetPreview.css';
import {
  Box3, DataTexture, Group, LinearFilter, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, RGBAFormat, Scene, SRGBColorSpace,
  UnsignedByteType, Vector3, type BufferGeometry, type Object3D,
} from 'three';
import { setHidden } from './domWrite';

/**
 * Browser adaptation: an isolated visual inspection of a real staged prototype, with borrowed source materials. FUI-22
 * (D1, the owner 2026-10-27: "keep the object preview and add it as a tooltip overlay"): the canvas, name and
 * source/collision line power the asset list's tooltip and the grid's static captures. A tooltip takes no input, so it
 * has no orbit, no buttons and no keys of its own. Its renderer and disposal discipline stay panel-owned: one lazy
 * renderer per preview surface, the asynchronous (WebGPU) shutdown observed, and each staged handle released.
 */
export interface PreviewRenderer {
  render(scene: Scene, camera: PerspectiveCamera): void;
  resize(width: number, height: number): void;
  dispose(): void | Promise<void>;
  /** The clear behind the staged asset, 0-255 sRGB (read each render where `ground` is given). */
  setClearColor?(rgb: [number, number, number]): void;
}
export interface PreviewAsset {
  object: Object3D;
  name: string;
  source: string;
  collision: string;
  /** Release the staged handle, not a borrowed Object3D clone. */
  dispose(): void;
  /** Where its own play stands, 0 to 1, or null (an effect's: `./previewAssets` `ambientPreview`). */
  progress?(): number | null;
}
export interface AssetPreviewOptions {
  resolve(asset: string): Promise<PreviewAsset | null>;
  renderer?(canvas: HTMLCanvasElement): Promise<PreviewRenderer>;
  clearColor?: [number, number, number];
  /**
   * No background at all (the Forge's owner (OT.R112), 2026-12-02: "is it at all possible to have an alpha background"): the asset drawn
   * twice a frame, on black and on white, and its alpha read off the difference (`matte`) into a picture with a clear
   * ground, so it sits on whatever card, stripe or hover is behind it. The renderer's canvas is opaque (`../renderer`:
   * no draw writes alpha), hence the two draws. Needs the renderer's `setClearColor`; without it, the radial ground.
   */
  alpha?: boolean;
  /**
   * Where the shown asset's sound stands, 0 to 1 (an ambient effect's while it plays), or null: drawn as a thin bar under
   * the picture, never pressed (the owner, 2026-11-11: "a little slider (non interactable) ... of the sound timeline").
   */
  progress?(asset: string): number | null;
  /**
   * A sound's card in the picture's stead (the Forge's owner (crispy, OT.R112), 2026-11-13: "for sounds ... the same hover preview window ... with
   * the preview progress bar"): its name and its art (a speaker), or null -- the asset no sound, drawn as a model.
   */
  sound?(asset: string): { name: string; art: string } | null;
  /**
   * A flat asset's picture in the stage's stead (a texture: the Forge's owner (crispy, OT.R112), 2026-11-17, "do that for each asset type preview
   * ... show any meta data"): its name and its picture's URL (null while it is read), or null -- the asset drawn as a model.
   */
  picture?(asset: string): { name: string; url: string | null } | null;
}
/**
 * The alpha matte of two draws of one picture, on black (`dark`) and on white (`light`), into `out` (RGBA, straight
 * alpha): where the two agree the picture is opaque; the white showing through is what the asset left uncovered.
 */
export function matte(dark: Uint8ClampedArray, light: Uint8ClampedArray, out: Uint8ClampedArray): void {
  for (let i = 0; i < out.length; i += 4) {
    const seen = ((light[i]! - dark[i]!) + (light[i + 1]! - dark[i + 1]!) + (light[i + 2]! - dark[i + 2]!)) / 765;
    const a = Math.max(0, Math.min(1, 1 - seen));
    out[i + 3] = Math.round(a * 255);
    if (a <= 0) { out[i] = out[i + 1] = out[i + 2] = 0; continue; }
    out[i] = Math.min(255, Math.round(dark[i]! / a));
    out[i + 1] = Math.min(255, Math.round(dark[i + 1]! / a));
    out[i + 2] = Math.min(255, Math.round(dark[i + 2]! / a));
  }
}
/** The preview's slow turn, radians a second (the panel's Rotate as it was); never while reduced motion is asked for. */
export const PREVIEW_SPIN_RATE = .35;
/**
 * The preview's ground (the owner, 2026-11-11: "make it pop and stand out" -- the checkerboard was "very jarring"): a
 * neutral mid-grey, lightest behind the prop and darkening to the corners -- a dark prop's silhouette against the light
 * middle, a pale one against the grey, no pattern to fight its detail, no tint to shift its colours. A browser
 * adaptation's own look, as the content browsers of engine editors draw theirs.
 */
const GROUND_SIZE = 128;
// Lighter than a mid-grey (the owner, 2026-11-11: still no pop, the props "quite dark"): it draws darker than its
// numbers on the page's picture, and a dark prop wants a light ground behind it.
const GROUND_CENTRE = 168;                                     // #a8a8a8 behind the prop
const GROUND_EDGE = 92;                                        // #5c5c5c in the corners
function groundTexture(): DataTexture {
  const pixels = new Uint8Array(GROUND_SIZE * GROUND_SIZE * 4);
  const half = (GROUND_SIZE - 1) / 2;
  for (let y = 0; y < GROUND_SIZE; y++) {
    for (let x = 0; x < GROUND_SIZE; x++) {
      // A touch above the middle (the prop's light from above); eased, so the middle stays wide and bright.
      const d = Math.min(1, Math.hypot((x - half) / half, (y - half * 0.9) / half) / Math.SQRT2);
      const shade = Math.round(GROUND_CENTRE + (GROUND_EDGE - GROUND_CENTRE) * d * d * (3 - 2 * d));
      const offset = (y * GROUND_SIZE + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = shade;
      pixels[offset + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, GROUND_SIZE, GROUND_SIZE, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
/** A soft round shadow under the prop (its contact shadow): black, its alpha falling from the middle to nothing. */
function shadowTexture(): DataTexture {
  const size = 64, half = (size - 1) / 2;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.min(1, Math.hypot((x - half) / half, (y - half) / half));
      const offset = (y * size + x) * 4;
      pixels[offset + 3] = Math.round(150 * (1 - d) * (1 - d));
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
/**
 * What of a staged prop is drawn: its visible meshes' bounds alone -- an unseen pick box, a hidden guide or an editor
 * mark would make a small prop a speck in its tile (the owner, 2026-11-11: small props "hard to see").
 */
/**
 * A preview's own frame (`./previewAssets` `ambientPreview`'s unseen box, `forgePreviewFrame`), or null: an effect's
 * particles come and go -- and its batches still hold its dry run's cloud when it is shown -- so the hover and the
 * Asset Inspector (`./assetMode`) frame on this box, never on what the effect has drawn.
 */
export function previewFrameOf(object: Object3D): Object3D | null {
  let framed: Object3D | null = null;
  object.traverse((child) => { if (!framed && child.userData['forgePreviewFrame'] === true) framed = child; });
  return framed;
}

function drawnBounds(object: Object3D): Box3 {
  const box = new Box3(), part = new Box3();
  object.updateMatrixWorld(true);
  // A preview that names its own frame (an effect's: its particles come and go) is framed on that.
  const framed = previewFrameOf(object);
  if (framed) return new Box3().setFromObject(framed, true);
  const seen = (o: Object3D): boolean => { for (let at: Object3D | null = o; at; at = at.parent) if (!at.visible) return false; return true; };
  object.traverse((child) => {
    if (!(child instanceof Mesh) || !seen(child)) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    if (materials.every((m) => !m || m.visible === false)) return;
    part.setFromObject(child, true);
    if (!part.isEmpty()) box.union(part);
  });
  return box.isEmpty() ? new Box3().setFromObject(object, true) : box;
}/** Shutdown may be asynchronous (WebGPU). Observe both late creation and ordinary teardown without reopening UI. */
function disposeRenderer(renderer: PreviewRenderer): void {
  try { void Promise.resolve(renderer.dispose()).catch(() => undefined); }
  catch { /* A renderer shutdown failure does not retain the staged handle or resurrect its detached view. */ }
}
/** Bounds/culling caches and instance buffers belong to this private view, never the page's staged object. */
function privateView(source: Object3D): { object: Object3D; dispose(): void } {
  // A live preview (an ambient effect's particles, `./previewAssets` `ambientPreview`): drawn as itself -- it is the
  // preview's own already, made for it alone, and a copy would freeze it (its buffers apart, its step hook lost). Its
  // handle's `dispose` lets it go.
  if (source.userData['forgeLivePreview'] === true) return { object: source, dispose() { source.removeFromParent(); } };
  const object = source.clone(true), geometries = new Map<BufferGeometry, BufferGeometry>();
  object.traverse(child => {
    if (!(child instanceof Mesh)) return;
    const borrowed: BufferGeometry = child.geometry;
    let geometry = geometries.get(borrowed);
    if (!geometry) { geometry = borrowed.clone(); geometries.set(borrowed, geometry); }
    child.geometry = geometry;
  });
  return { object, dispose() {
    object.removeFromParent();
    object.traverse(child => child.dispose());
    for (const geometry of geometries.values()) geometry.dispose();
  } };
}

export type AssetPreview = ReturnType<typeof createAssetPreview>;

/** The preview mounted in `host`: its root, live `show`/`frame`, static `capture`, `setActive` and `dispose`. */
export function createAssetPreview(host: HTMLElement, options: AssetPreviewOptions) {
  const doc = host.ownerDocument;
  const root = doc.createElement('div'); root.className = 'fx-asset-preview';
  const canvas = doc.createElement('canvas'); canvas.setAttribute('aria-hidden', 'true');
  const name = doc.createElement('p'); name.className = 'fx-preview-name';
  // Its metadata under the picture (the Forge's owner (crispy, OT.R112), 2026-11-17: "do that for each asset type preview, in the preview window,
  // under it show any meta data"): the tile's own words as tags, then what the preview reads of the asset itself.
  const detail = doc.createElement('div'); detail.className = 'fx-preview-detail fx-preview-meta';
  /** The metadata drawn: `info`'s parts (the tile's words, ` \u00b7 `-joined) as tags, then `rows` as label and value. */
  const drawMeta = (info: string | null, rows: readonly (readonly [string, string])[] = []): void => {
    detail.replaceChildren();
    const parts = (info ?? '').split(' \u00b7 ').map((t) => t.trim()).filter((t, i, all) => !!t && all.indexOf(t) === i);   // each once (a map and its library alike)
    if (parts.length) {
      const tags = doc.createElement('div'); tags.className = 'fx-preview-tags';
      for (const t of parts) { const tag = doc.createElement('span'); tag.className = 'fx-preview-tag'; tag.textContent = t; tags.append(tag); }
      detail.append(tags);
    }
    if (rows.length) {
      const dl = doc.createElement('dl'); dl.className = 'fx-preview-rows';
      for (const [k, v] of rows) { const dt = doc.createElement('dt'); dt.textContent = k; const dd = doc.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
      detail.append(dl);
    }
  };
  const status = doc.createElement('p'); status.className = 'fx-preview-status'; status.setAttribute('role', 'status');
  // The sound's timeline (progress): a track and its fill, shown while the asset's sound plays.
  const timeline = doc.createElement('div'); timeline.className = 'fx-preview-timeline'; timeline.hidden = true;
  timeline.setAttribute('aria-hidden', 'true');
  const timelineFill = doc.createElement('span'); timeline.append(timelineFill);
  // The picture and, over its lower left, the tile's own badges (an ambient effect's particles, sound: show's adges).
  const stage = doc.createElement('div'); stage.className = 'fx-preview-stage';
  const badgeSlot = doc.createElement('div'); badgeSlot.className = 'fx-preview-badges'; badgeSlot.setAttribute('aria-hidden', 'true');
  // A sound's card (`options.sound`): its speaker where the picture stands, its timeline under it as a model's.
  const soundCard = doc.createElement('div'); soundCard.className = 'fx-preview-sound'; soundCard.hidden = true;
  soundCard.setAttribute('aria-hidden', 'true');
  // A flat asset's picture (`options.picture`): a texture's, whole, in the stage.
  const pictureCard = doc.createElement('img'); pictureCard.className = 'fx-preview-picture'; pictureCard.hidden = true; pictureCard.alt = '';
  // `alpha`: the picture shown is this 2D canvas, the matte of the renderer's two draws (the renderer's canvas kept, unseen).
  const matted = doc.createElement('canvas'); matted.className = 'fx-preview-matte'; matted.setAttribute('aria-hidden', 'true');
  const mattedPen = options.alpha ? matted.getContext('2d') : null;
  const darkPen = options.alpha ? doc.createElement('canvas').getContext('2d', { willReadFrequently: true }) : null;
  const lightPen = options.alpha ? doc.createElement('canvas').getContext('2d', { willReadFrequently: true }) : null;
  if (options.alpha) root.classList.add('is-alpha');
  stage.append(canvas, ...(options.alpha ? [matted] : []), soundCard, pictureCard, badgeSlot);
  root.append(stage, timeline, name, detail, status); host.append(root);
  const drawTimeline = (): void => {
    const f = (shown && options.progress ? options.progress(shown) : null) ?? current?.handle.progress?.() ?? null;
    setHidden(timeline, f === null || (canvas.hidden && soundCard.hidden));   // each frame: written only on a change
    soundCard.classList.toggle('is-playing', f !== null);
    if (f !== null) timelineFill.style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 1000) / 10}%`;
  };
  const scene = new Scene(), pivot = new Group(), camera = new PerspectiveCamera(38, 1, .1, 10000);
  const background = groundTexture();
  scene.background = options.alpha ? null : background;   // `alpha`: no ground, its matte clear
  scene.add(pivot);
  // The contact shadow under the prop: laid flat at its foot, as wide as its footprint (show).
  const shadowMap = shadowTexture();
  const shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, fog: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = -1;
  shadow.visible = false;
  pivot.add(shadow);
  let renderer: PreviewRenderer | null = null, creating: Promise<PreviewRenderer> | null = null;
  let disposed = false, active = true, generation = 0, shown: string | null = null;
  let current: { handle: PreviewAsset; view: ReturnType<typeof privateView> } | null = null;
  const pending = new Set<PreviewAsset>(), released = new WeakSet<PreviewAsset>();
  let radius = 1, yaw = Math.PI / 5, widthNow = 0, heightNow = 0;
  const pitch = Math.PI / 10;
  const reduced = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const releaseHandle = (handle: PreviewAsset): void => {
    pending.delete(handle);
    if (!released.has(handle)) { released.add(handle); handle.dispose(); }
  };
  const clear = (): void => {
    if (current) { const old = current; current = null; old.view.dispose(); releaseHandle(old.handle); }
    shadow.visible = false;
    for (const handle of [...pending]) releaseHandle(handle);
  };
  const position = (): void => {
    const aspect = Math.max(.2, camera.aspect);
    // Close on the prop (its drawn bounds' sphere, a little margin): a small prop fills its tile as a large one does.
    const distance = radius * 1.04 / Math.sin(Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, aspect)));
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * distance, Math.sin(pitch) * distance, Math.cos(yaw) * Math.cos(pitch) * distance);
    camera.near = Math.max(.01, distance / 1000); camera.far = distance + radius * 8;
    camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
  };
  const resetView = (): void => { yaw = Math.PI / 5; position(); };
  const renderFrame = (dt: number, visible: boolean, captureSize?: { width: number; height: number }): boolean => {
    if (disposed || !active || !visible || doc.visibilityState === 'hidden' || !renderer || !current
      || (!captureSize && !root.getClientRects().length)) return false;
    const width = captureSize?.width ?? Math.max(1, canvas.clientWidth);
    const height = captureSize?.height ?? Math.max(1, canvas.clientHeight);
    if (camera.aspect !== width / height) { camera.aspect = width / height; position(); }
    if (width !== widthNow || height !== heightNow) { widthNow = width; heightNow = height; renderer.resize(width, height); }
    if (dt > 0 && !reduced?.matches) { yaw += Math.min(dt, .1) * PREVIEW_SPIN_RATE; position(); }
    try {
      if (mattedPen && darkPen && lightPen && renderer.setClearColor) {
        // The two draws, each copied while it is the canvas's picture (the draw is synchronous), then their matte.
        const w = canvas.width, h = canvas.height;
        if (!w || !h) return false;
        for (const pen of [darkPen, lightPen, mattedPen]) if (pen.canvas.width !== w || pen.canvas.height !== h) { pen.canvas.width = w; pen.canvas.height = h; }
        renderer.setClearColor([0, 0, 0]); renderer.render(scene, camera);
        darkPen.clearRect(0, 0, w, h); darkPen.drawImage(canvas, 0, 0);
        renderer.setClearColor([255, 255, 255]); renderer.render(scene, camera);
        lightPen.clearRect(0, 0, w, h); lightPen.drawImage(canvas, 0, 0);
        const out = mattedPen.createImageData(w, h);
        matte(darkPen.getImageData(0, 0, w, h).data, lightPen.getImageData(0, 0, w, h).data, out.data);
        mattedPen.putImageData(out, 0, 0);
        return true;
      }
      renderer.render(scene, camera); return true;
    }
    catch {
      clear(); canvas.hidden = true; status.textContent = 'Preview unavailable. You can still choose this asset in the list.';
      return false;
    }
  };
  const nextFrame = (): Promise<void> => new Promise(resolve => {
    const request = doc.defaultView?.requestAnimationFrame;
    if (request) request.call(doc.defaultView, () => resolve());
    else setTimeout(resolve, 16);
  });
  const getRenderer = (): Promise<PreviewRenderer> => {
    if (!creating) creating = (options.renderer ?? (async (element: HTMLCanvasElement) => {
      const view = await (await import('../renderer')).createRenderer(element);
      view.setClearColor(options.clearColor ?? [11, 20, 24]);
      return { render: (s: Scene, c: PerspectiveCamera) => view.render(s, c), resize: (w: number, h: number) => view.resize(w, h), dispose: () => view.renderer.dispose(),
        setClearColor: (rgb: [number, number, number]) => view.setClearColor(rgb) };
    }))(canvas).then(value => {
      if (disposed) disposeRenderer(value); else renderer = value;
      return value;
    }).catch((error: unknown) => { creating = null; throw error; });
    return creating;
  };
  canvas.hidden = true;
  return {
    root,
    /** The asset shown, or null. */
    shown: (): string | null => shown,
    /** `info`: the tile's own words (its kind and map, what it does), shown before the source and collision line. */
    async show(asset: string | null, info: string | null = null, badges: readonly Node[] = []): Promise<void> {
      if (disposed || !active || asset === shown) return;
      shown = asset; const token = ++generation; clear();
      canvas.hidden = true; soundCard.hidden = true; pictureCard.hidden = true; name.textContent = ''; drawMeta(null);
      badgeSlot.replaceChildren(...badges);
      if (!asset) { status.textContent = ''; return; }
      const picture = options.picture?.(asset) ?? null;
      if (picture) {
        // A flat asset: its picture, its name, its words (a texture's size and format among them) -- no model to stage.
        if (picture.url) { pictureCard.src = picture.url; pictureCard.hidden = false; }
        name.textContent = picture.name;
        drawMeta(info);
        status.textContent = picture.url ? '' : 'Preparing preview\u2026';
        return;
      }
      const sound = options.sound?.(asset) ?? null;
      if (sound) {
        // A sound: nothing to stage -- its card, its name, its words; its timeline while it plays (`progress`).
        soundCard.innerHTML = sound.art;
        soundCard.hidden = false;
        name.textContent = sound.name;
        drawMeta(info);
        status.textContent = '';
        return;
      }
      status.textContent = 'Preparing preview…';
      let handle: PreviewAsset | null = null, view: ReturnType<typeof privateView> | null = null;
      try {
        handle = await options.resolve(asset);
        if (disposed || !active || token !== generation) return;
        if (!handle) { status.textContent = 'This asset is not loaded. Choose a prop from the current palette.'; return; }
        pending.add(handle);
        await getRenderer();
        if (disposed || !active || token !== generation) return;
        view = privateView(handle.object); view.object.updateMatrixWorld(true);
        const bounds = drawnBounds(view.object);
        if (bounds.isEmpty()) { status.textContent = 'This asset has no visible geometry to preview.'; return; }
        const size = bounds.getSize(new Vector3());
        radius = Math.max(.01, size.length() / 2);
        view.object.position.sub(bounds.getCenter(new Vector3())); pivot.add(view.object);
        // Its shadow at its foot, a little wider than it, never wider than the frame.
        const foot = Math.max(size.x, size.z, size.y * .35) * 1.35;
        shadow.scale.set(foot, foot, 1);
        shadow.position.set(0, -size.y / 2 + Math.max(.001, size.y * .002), 0);
        shadow.visible = true;
        name.textContent = handle.name;
        // What the model itself says: its size (game units: across, deep, high), its triangles and its meshes.
        let triangles = 0, meshes = 0;
        view.object.traverse((o) => {
          if (!(o instanceof Mesh) || o === shadow) return;
          const g = o.geometry as BufferGeometry;
          const n = g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
          if (n > 0) { triangles += Math.round(n); meshes++; }
        });
        const r1 = (v: number): string => String(Math.round(v * 10) / 10);
        drawMeta(info ?? handle.source, [
          ['Size', `${r1(size.x)} \u00d7 ${r1(size.z)} \u00d7 ${r1(size.y)} units`],
          ...(triangles ? [['Triangles', triangles.toLocaleString()] as const] : []),
          ...(meshes > 1 ? [['Meshes', String(meshes)] as const] : []),
          ...(info ? [['Source', handle.source] as const] : []),
          ['Collision', handle.collision],
        ]);
        status.textContent = '';
        current = { handle, view }; pending.delete(handle); handle = null; view = null;
        canvas.hidden = false; resetView();
      } catch {
        if (!disposed && token === generation) status.textContent = 'Preview unavailable. You can still choose this asset in the list.';
      } finally { view?.dispose(); if (handle) releaseHandle(handle); }
    },
    async capture(asset: string, width: number, height: number): Promise<string | null> {
      if (disposed || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
      const captureWidth = Math.round(width), captureHeight = Math.round(height);
      root.style.width = `${captureWidth}px`;
      root.style.height = `${captureHeight}px`;
      canvas.style.width = `${captureWidth}px`;
      canvas.style.height = `${captureHeight}px`;
      await this.show(asset);
      if (disposed || shown !== asset || !current) return null;
      if (!renderFrame(0, true, { width: captureWidth, height: captureHeight })) return null;
      if (mattedPen && renderer?.setClearColor) return canvas.hidden ? null : matted.toDataURL('image/png');   // drawn in this task
      await nextFrame();
      if (disposed || shown !== asset || !current || canvas.hidden) return null;
      return canvas.toDataURL('image/png');
    },
    frame(dt: number, visible: boolean): void {
      renderFrame(dt, visible);
      drawTimeline();
    },
    /** Inactive outside admitted Build: what it holds released, nothing shown until it is active again. */
    setActive(enabled: boolean): void {
      if (active === enabled || disposed) return;
      active = enabled; root.inert = !enabled; root.setAttribute('aria-disabled', String(!enabled));
      if (!enabled) { generation++; shown = null; clear(); canvas.hidden = true; soundCard.hidden = true; pictureCard.hidden = true; name.textContent = ''; drawMeta(null); status.textContent = ''; }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true; generation++; clear();
      background.dispose(); shadowMap.dispose(); shadow.geometry.dispose(); (shadow.material as MeshBasicMaterial).dispose();
      if (renderer) disposeRenderer(renderer);
      renderer = null; root.remove();
    },
  };
}
