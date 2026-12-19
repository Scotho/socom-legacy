import { AxesHelper, Box3, BufferGeometry, Float32BufferAttribute, GridHelper, LineBasicMaterial, LineSegments, PerspectiveCamera, Scene, Spherical, Vector3, WebGLRenderer, type Mesh, type Object3D } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * The 3D Model import window's preview (the Forge's owner (crispy, OT.R112), 2026-12-17: "do the 3d preview"; a browser
 * adaptation, no original): the model as its settings bake it (`./modelImport` `bakeModelImport`), drawn unlit as a
 * placed prop is (`../modelPackRuntime` `showUnlit`), on a ground grid through the origin, its pivot's axes, and its
 * collision's outline. Turned by a drag and nearer by the wheel (three's `OrbitControls`); drawn when something changes.
 * Metres, glTF's +Y up.
 */
export interface ModelImportPreview {
  /** The canvas, sized by its box (CSS). */
  readonly element: HTMLCanvasElement;
  /** The model's file drawn, and its collision's outline (null: none); the view kept turned as it was. */
  show(bytes: Uint8Array, collision: { vertices: readonly (readonly number[])[]; faces: readonly (readonly number[])[] } | null): Promise<void>;
  dispose(): void;
}

/** The outline's colour, the grid's lines and centre line (a browser adaptation: neutral greys, read on either theme). */
const HULL_COLOUR = 0x46c8ff, GRID_LINE = 0x6a6a6a, GRID_CENTRE = 0x9a9a9a;

export function modelImportPreview(doc: Document): ModelImportPreview {
  const canvas = doc.createElement('canvas');
  canvas.className = 'fx-model-import-preview';
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, doc.defaultView?.devicePixelRatio ?? 1));
  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 1, 0.01, 1e5);
  camera.position.set(3, 2, 4);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  let model: Object3D | null = null, grid: GridHelper | null = null, axes: AxesHelper | null = null, hull: LineSegments | null = null;
  let fitted = false, alive = true, ticket = 0;
  const draw = (): void => {
    if (!alive) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    renderer.render(scene, camera);
  };
  controls.addEventListener('change', draw);
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  const drop = (o: Object3D | null): void => {
    if (!o) return;
    scene.remove(o);
    o.traverse((x) => {
      const m = x as Mesh;
      m.geometry?.dispose?.();
      for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) mat.dispose();
    });
  };
  return {
    element: canvas,
    async show(bytes, collision) {
      const mine = ++ticket;
      let next: Object3D | null = null;
      try {
        const runtime = await import('../modelPackRuntime');
        next = await runtime.parseGlb(bytes);
        runtime.showUnlit(next);
      } catch { next = null; }
      if (!alive || mine !== ticket) { drop(next); return; }
      drop(model); drop(grid); drop(axes); drop(hull);
      model = next;
      if (model) scene.add(model);
      const box = model ? new Box3().setFromObject(model) : new Box3();
      const size = box.isEmpty() ? new Vector3(1, 1, 1) : box.getSize(new Vector3());
      const reach = Math.max(size.x, size.y, size.z, 1e-3);
      // A grid a power of ten a cell, twice the model's reach across, through the origin.
      const cell = 10 ** Math.floor(Math.log10(reach / 2));
      const cells = Math.max(4, Math.ceil((reach * 2) / cell / 2) * 2);
      grid = new GridHelper(cells * cell, cells, GRID_CENTRE, GRID_LINE);
      scene.add(grid);
      axes = new AxesHelper(reach * 0.35);
      scene.add(axes);
      if (collision && collision.faces.length) {
        const pts: number[] = [], seen = new Set<string>();
        for (const f of collision.faces) for (let i = 0; i < f.length; i++) {
          const a = f[i]!, b = f[(i + 1) % f.length]!, key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (seen.has(key)) continue;
          seen.add(key);
          pts.push(...collision.vertices[a]!, ...collision.vertices[b]!);
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(pts, 3));
        hull = new LineSegments(g, new LineBasicMaterial({ color: HULL_COLOUR, depthTest: false, transparent: true, opacity: 0.85 }));
        hull.renderOrder = 1;
        scene.add(hull);
      } else hull = null;
      // The view on the model's middle, as far as frames it; turned as the maker left it after the first.
      const centre = box.isEmpty() ? new Vector3() : box.getCenter(new Vector3());
      const dir = new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      if (!fitted) { dir.set(1, Math.PI / 3, Math.PI / 5); fitted = true; }
      dir.radius = (reach * 0.5) / Math.tan((camera.fov * Math.PI) / 360) * 1.6 + reach * 0.5;
      controls.target.copy(centre);
      camera.position.copy(centre).add(new Vector3().setFromSpherical(dir));
      camera.near = dir.radius / 1000; camera.far = dir.radius * 100;
      camera.updateProjectionMatrix();
      controls.update();
      draw();
    },
    dispose() {
      alive = false;
      resize.disconnect();
      controls.dispose();
      drop(model); drop(grid); drop(axes); drop(hull);
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
