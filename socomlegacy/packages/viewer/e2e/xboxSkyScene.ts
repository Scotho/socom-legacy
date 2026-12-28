import { Matrix4, PerspectiveCamera } from 'three';
import type { LoadedMap } from '../src/loadMap';
import type { LoadedBody } from '../src/body';
import { rawPrototype } from '../src/xboxPrototype/raw';
import { worldFrame } from '../src/xboxPrototype/worldFrame';
import type { SceneFrame } from '../src/xboxPrototype/sceneFrame';

/** Synthetic GPU regression for the two non-instanced sky shapes; not a console capture. */
export async function probeXboxSky() {
  const body = { parts: [], subMeshes: [], fittings: [], at: null } as unknown as LoadedBody;
  const camera = new PerspectiveCamera(55, 1, 1, 2000);
  camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const part = { positions: Float32Array.from([-20, -20, 0, 20, -20, 0, 0, 20, 0]), normals: null,
    uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), textureName: 'red',
    fog: false, cull: false, lit: false, order: 0, alternate: false, scroll: null };
  const results = [];
  for (const shape of ['chunk', 'facade']) {
      // raw.dispose deliberately loses its context: each renderer owns a new canvas.
      const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64; document.body.append(canvas);
      const map = { origin: [0, 0, 0], textureFlags: {}, camera: null,
        textures: { red: { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) } },
        world: shape === 'chunk' ? [{ ...part, movePath: 'worldmodel/sky' }] : [],
        props: shape === 'facade' ? [{ parts: [part], matrices: Float32Array.from(new Matrix4().elements),
          paths: ['worldmodel/sky/sun'], facade: 2, order: 0, alternate: false }] : [],
      } as unknown as LoadedMap;
      const renderer = await rawPrototype(canvas, map, body, 1024 * 1024), journal = worldFrame();
      try {
        const frame: SceneFrame = { camera, world: journal.frame, others: [], body: { id: 0, modelIndex: 0,
          visible: false, position: [0, 0, 0], yawRadians: 0, palette: new Float32Array(48 * 16), local: [], world: [] } };
        for (const x of [0, 100, 0]) {
          journal.move('worldmodel/sky', new Matrix4().makeTranslation(x, 0, 0).elements);
          renderer.render(frame);
          const gl = canvas.getContext('webgl2')!, pixel = new Uint8Array(4);
          gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          results.push({ shape, x, red: pixel[0]! - pixel[1]!, calls: renderer.stats.drawCalls });
        }
      } finally { renderer.dispose(); journal.dispose(); canvas.remove(); }
    }
  return results;
}
