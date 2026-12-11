/**
 * LUI-21 (LUI.R8; PRODUCT track, a browser adaptation with no original): the page side of the overhead render tool
 * (`./map-overheads.ts`). Loaded into a blank page on the tool's own Vite dev server (`/@fs/` this file), as the e2e
 * scenes are (`packages/viewer/e2e/bodyResourcesScene.ts`): it loads a map through the repository's own readers -- the
 * disc through `HttpAssetSource` at `OVERHEAD_DISC_ROUTE`, which the tool answers from `SOCOM_DISC` / `SOCOM_ISO`, then
 * `loadMap` and `buildWorld`, as the test room does -- and draws it through the orthographic camera of
 * `./mapOverheadProjection` `overheadCamera` with the viewer's own `createRenderer`, until the tool takes its screenshot.
 *
 * What it draws, and what it leaves out (the README's "What straight above shows"): every world and prop draw the
 * map builds (`revealWorld`, `revealProps`), billboards at their disc pose (`setBillboards(false)`), the map's own light
 * rig (`buildWorld`'s), no fog (a scene of our own: the page's fog is laid by `liftFog` on its own scene only), no
 * bodies, effects, HUD or sky beyond what the clip planes keep. Nothing here changes how the game draws.
 */
import { OrthographicCamera, Scene } from 'three';
import { HttpAssetSource } from '@s2u/archive';
import { loadMap, type LoadedMap } from '../packages/viewer/src/loadMap';
import { createRenderer, type ViewerRenderer } from '../packages/viewer/src/renderer';
import { buildWorld, type WorldView } from '../packages/viewer/src/world';
import { hullOf, OVERHEAD_DISC_ROUTE, overheadCamera, type OverheadHull, type OverheadProjection } from './mapOverheadProjection';

/** OVERHEAD_SETTLE_FRAMES_ADAPTATION: frames drawn before the picture is ready, so every program is compiled and every texture is up. */
export const OVERHEAD_SETTLE_FRAMES_ADAPTATION = 60;
/** The canvas the tool screenshots. */
export const OVERHEAD_CANVAS_ID = 'map-overhead';

interface Held {
  map: LoadedMap;
  world: WorldView;
  app: ViewerRenderer | null;
  canvas: HTMLCanvasElement | null;
  running: boolean;
}
let held: Held | null = null;

/** Loads `path` (`RUN/MP2.ZDB`) from the disc route and builds its world; answers its name and collision hull. */
export async function loadOverhead(path: string): Promise<{ name: string; archive: string; hull: OverheadHull | null; triangles: number }> {
  stopOverhead();
  const map = await loadMap(new HttpAssetSource(OVERHEAD_DISC_ROUTE), path);
  const world = buildWorld(map);
  held = { map, world, app: null, canvas: null, running: false };
  return { name: map.name, archive: map.archive, hull: map.ground ? hullOf(map.ground.points) : null, triangles: world.triangles };
}

/** Draws the loaded map through `p`'s camera at `p`'s size, every frame, until `stopOverhead`; resolves once it has settled. */
export async function renderOverhead(p: OverheadProjection): Promise<{ width: number; height: number; backend: string; frames: number }> {
  if (!held) throw new Error('renderOverhead: no map loaded');
  const h = held;
  document.body.style.margin = '0';
  document.body.style.background = '#000';
  const canvas = document.createElement('canvas');
  canvas.id = OVERHEAD_CANVAS_ID;
  canvas.style.display = 'block';
  canvas.style.width = `${p.width}px`;
  canvas.style.height = `${p.height}px`;
  document.body.append(canvas);
  const app = await createRenderer(canvas);
  app.setPresentation('native');
  app.setPixelRatio(1);
  app.resize(p.width, p.height);
  app.setClearColor([0, 0, 0]);
  h.app = app; h.canvas = canvas;

  const c = overheadCamera(p);
  const camera = new OrthographicCamera(c.left, c.right, c.top, c.bottom, c.near, c.far);
  camera.position.set(c.position[0], c.position[1], c.position[2]);
  camera.rotation.set(c.rotation[0], c.rotation[1], c.rotation[2]);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const scene = new Scene();
  scene.add(h.world.group);
  for (const task of [...h.world.revealWorld, ...h.world.revealProps]) task();
  h.world.setBillboards(false);
  scene.updateMatrixWorld(true);
  await app.renderer.compileAsync(scene, camera);

  let frames = 0;
  h.running = true;
  await new Promise<void>((settled) => {
    const tick = (): void => {
      if (!h.running) { settled(); return; }
      h.world.frame(camera, 0);
      app.render(scene, camera);
      frames++;
      if (frames === OVERHEAD_SETTLE_FRAMES_ADAPTATION) settled();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return { width: canvas.width, height: canvas.height, backend: app.backend, frames };
}

/** Stops the drawing and lets the map go (the next `loadOverhead` starts clean). */
export function stopOverhead(): void {
  if (!held) return;
  held.running = false;
  held.world.dispose();
  held.canvas?.remove();
  held = null;
}
