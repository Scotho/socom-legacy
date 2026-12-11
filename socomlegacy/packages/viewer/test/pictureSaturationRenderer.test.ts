import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, RenderTarget, Scene } from 'three';
import { matchExperimentalOf, MATCH_EXPERIMENTAL_OFF } from '../src/picture';

/**
 * LATER 1899 PICTURE-SATURATION-SETTING (product track, a browser adaptation): the launcher's Saturation reaches the
 * renderer under both pictures. At 1.00 the match hands the off settings, so neither path changes (no experiment graph is
 * made, the PS2 frame is copied as before); another value runs the test room's colour pass over the Modern frame and over
 * the PS2 picture's 640 x 448 frame. CPU submission assertions on a fake renderer; no rendered proof.
 */
const seen = vi.hoisted(() => ({ passes: 0, updates: [] as unknown[], colours: [] as unknown[], draws: [] as { scene: unknown; target: RenderTarget | null }[],
  compiles: [] as { scene: unknown; target: RenderTarget | null; drawsBefore: number }[] }));
vi.mock('three/webgpu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three/webgpu')>();
  class FakeRenderer {
    samples = 4; stencil = false; outputColorSpace = ''; autoClear = true; target: RenderTarget | null = null;
    backend = { isWebGLBackend: true, createRenderPipeline() {} };
    async init() {} setPixelRatio() {} setSize() {} setDrawingBufferSize() {} setClearColor() {}
    getRenderTarget() { return this.target; } setRenderTarget(t: RenderTarget | null) { this.target = t; }
    getDrawingBufferSize(v: { set(x: number, y: number): unknown }) { return v.set(640, 360); }
    getSize(v: { set(x: number, y: number): unknown }) { return v.set(640, 360); }
    clear() {} setScissorTest() {} setViewport() {} setScissor() {}
    render(scene: unknown) { seen.draws.push({ scene, target: this.target }); }
    // LATER 1900: each compile recorded with the target in effect and how many draws came before it.
    async compileAsync(scene: unknown) { seen.compiles.push({ scene, target: this.target, drawsBefore: seen.draws.length }); }
    async dispose() {}
  }
  return { ...actual, WebGPURenderer: FakeRenderer };
});
vi.mock('../src/experimentalPass', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/experimentalPass')>();
  return {
    ...actual,
    experimentalPass: (...args: Parameters<typeof actual.experimentalPass>) => {
      seen.passes++;
      const p = actual.experimentalPass(...args);
      seen.colours.push(p.colour);
      return { ...p, update: (s: Parameters<typeof p.update>[0]) => { seen.updates.push(s); p.update(s); } };
    },
  };
});
import { createRenderer } from '../src/renderer';

/** The number-valued uniforms a pass's colour reads (sharpness, exposure, contrast, saturation), sorted. */
function numberUniforms(colour: unknown): number[] {
  type N = { isUniformNode?: boolean; value?: unknown };
  const nodes = new Set<N>();
  (colour as { traverse(f: (n: N) => void): void }).traverse((n) => { if (n.isUniformNode && typeof n.value === 'number') nodes.add(n); });
  return [...nodes].map((n) => n.value as number).sort((a, b) => a - b);
}

describe('LATER 1899: the saturation pass under both pictures', () => {
  beforeEach(() => { seen.passes = 0; seen.updates = []; seen.colours = []; seen.draws = []; seen.compiles = []; });

  it('at 1.00 neither picture makes a pass: Modern draws the world on the canvas, PS2 copies its frame as before', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    v.setExperimental(matchExperimentalOf(1));
    v.render(scene, camera);
    expect(seen.draws).toEqual([{ scene, target: null }]);
    v.setPresentation('ps2'); seen.draws = [];
    v.render(scene, camera);
    expect(seen.draws).toHaveLength(2);
    expect(seen.draws[0]!.target?.width).toBe(640);
    expect(seen.draws[1]!.target).toBeNull();
    const copy = seen.draws[1]!.scene;
    // the same off settings again, and off again after a non-default value: the very same copy
    v.setExperimental(MATCH_EXPERIMENTAL_OFF); seen.draws = []; v.render(scene, camera);
    expect(seen.draws[1]!.scene).toBe(copy);
    expect(seen.passes).toBe(0);
    v.setExperimental(matchExperimentalOf(1.2)); v.setExperimental(matchExperimentalOf(1)); seen.draws = []; v.render(scene, camera);
    expect(seen.draws).toHaveLength(2);
    expect(seen.draws[1]!.scene).toBe(copy);
    await v.renderer.dispose();
  });

  it('1.20 under PS2: the pass runs over the 640 x 448 frame onto the canvas, its saturation 1.20, exposure 1, contrast 1', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    v.setPresentation('ps2');
    v.render(scene, camera);
    const copy = seen.draws[1]!.scene;
    v.setExperimental(matchExperimentalOf(1.2)); seen.draws = [];
    v.render(scene, camera);
    expect(seen.draws).toHaveLength(2);
    expect(seen.draws[0]).toMatchObject({ scene });
    expect([seen.draws[0]!.target?.width, seen.draws[0]!.target?.height]).toEqual([640, 448]);
    expect(seen.draws[1]!.target).toBeNull();
    expect(seen.draws[1]!.scene).not.toBe(copy);
    const ps2Pass = seen.colours.at(-1);
    expect(numberUniforms(ps2Pass)).toEqual([0, 1, 1, 1.2]);   // sharpness 0, exposure 2^0, contrast 1, saturation 1.2
    // a live change moves the same pass's uniform, no new graph
    const passes = seen.passes;
    v.setExperimental(matchExperimentalOf(0.5)); seen.draws = []; v.render(scene, camera);
    expect(seen.passes).toBe(passes);
    expect(numberUniforms(ps2Pass)).toEqual([0, 0.5, 1, 1]);
    // and back to 1.00: the copy again
    v.setExperimental(matchExperimentalOf(1)); seen.draws = []; v.render(scene, camera);
    expect(seen.draws[1]!.scene).toBe(copy);
    await v.renderer.dispose();
  });

  it('1.20 under Modern: the test room\'s post pass at the canvas size, the same uniforms', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    v.setExperimental(matchExperimentalOf(1.2));
    v.render(scene, camera);
    expect(seen.draws).toHaveLength(2);
    expect([seen.draws[0]!.target?.width, seen.draws[0]!.target?.height]).toEqual([640, 360]);   // renderScale 1: no supersampling
    expect(seen.draws[1]!.target).toBeNull();
    const last = seen.updates.at(-1) as { saturation: number; exposure: number; contrast: number; enabled: boolean };
    expect(last).toMatchObject({ enabled: true, saturation: 1.2, exposure: 0, contrast: 1 });
    expect(numberUniforms(seen.colours[0])).toEqual([0, 1, 1, 1.2]);
    await v.renderer.dispose();
  });

  it('split views under PS2 take the pass too, and at 1.00 the copy', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene();
    const views = [{ rect: { x: 0, y: 0, w: 0.5, h: 1 }, camera: new PerspectiveCamera() }, { rect: { x: 0.5, y: 0, w: 0.5, h: 1 }, camera: new PerspectiveCamera() }];
    v.setPresentation('ps2');
    v.renderViews(scene, views);
    const copy = seen.draws.at(-1)!.scene;
    v.setExperimental(matchExperimentalOf(1.2)); seen.draws = [];
    v.renderViews(scene, views);
    expect(seen.draws.at(-1)!.target).toBeNull();
    expect(seen.draws.at(-1)!.scene).not.toBe(copy);
    v.setExperimental(matchExperimentalOf(1)); seen.draws = [];
    v.renderViews(scene, views);
    expect(seen.draws.at(-1)!.scene).toBe(copy);
    await v.renderer.dispose();
  });
});

/**
 * LATER 1900 SATURATION-PASS-WARMUP (product track, a browser adaptation): the colour pass a non-default Saturation draws is
 * compiled when the setting arrives, at the canvas target it will draw to, so its first frame links nothing. At 1.00
 * nothing is compiled and no pass is made. CPU submission assertions on a fake renderer; no rendered proof.
 */
describe('LATER 1900: the saturation pass compiled before its first draw', () => {
  beforeEach(() => { seen.passes = 0; seen.updates = []; seen.colours = []; seen.draws = []; seen.compiles = []; });

  it('PS2 at 1.20: the copy pass is compiled at the canvas before any draw, and the first draw uses that scene', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    v.setPresentation('ps2');
    seen.compiles = [];
    v.setExperimental(matchExperimentalOf(1.2));
    expect(seen.draws).toHaveLength(0);
    expect(seen.compiles).toHaveLength(1);
    expect(seen.compiles[0]).toMatchObject({ target: null, drawsBefore: 0 });
    v.render(scene, camera);
    expect(seen.draws[1]!.target).toBeNull();
    expect(seen.draws[1]!.scene).toBe(seen.compiles[0]!.scene);
    await v.renderer.dispose();
  });

  it('Modern at 1.20: the post blit is compiled at the canvas before any draw, and the first draw uses that scene', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    seen.compiles = [];
    v.setExperimental(matchExperimentalOf(1.2));
    expect(seen.draws).toHaveLength(0);
    expect(seen.compiles).toHaveLength(1);   // no bloom at the launcher's Saturation: the plain blit only
    expect(seen.compiles[0]).toMatchObject({ target: null, drawsBefore: 0 });
    v.render(scene, camera);
    expect(seen.draws[1]!.target).toBeNull();
    expect(seen.draws[1]!.scene).toBe(seen.compiles[0]!.scene);
    await v.renderer.dispose();
  });

  it('at 1.00 setExperimental compiles nothing and makes no pass, under either picture', async () => {
    const v = await createRenderer({} as HTMLCanvasElement);
    seen.compiles = [];
    v.setExperimental(matchExperimentalOf(1));
    v.setPresentation('ps2');
    v.setExperimental(MATCH_EXPERIMENTAL_OFF);
    expect(seen.compiles).toHaveLength(0);
    expect(seen.passes).toBe(0);
    await v.renderer.dispose();
  });

  it('the render target in effect before setExperimental is put back after its warm', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), held = new RenderTarget(8, 8);
    for (const picture of ['native', 'ps2'] as const) {
      v.setPresentation(picture);
      v.renderer.setRenderTarget(held);
      seen.compiles = [];
      v.setExperimental(matchExperimentalOf(picture === 'ps2' ? 0.5 : 1.3));
      expect(seen.compiles.length).toBeGreaterThan(0);
      expect(seen.compiles.every((c) => c.target === null)).toBe(true);
      expect(v.renderer.getRenderTarget()).toBe(held);
      v.setExperimental(MATCH_EXPERIMENTAL_OFF);
    }
    held.dispose();
    await v.renderer.dispose();
  });

  it('before the first frame a picture switch warms the new copy; at 1.00 a switch compiles nothing', async () => {
    const v = await createRenderer({} as HTMLCanvasElement);
    v.setExperimental(matchExperimentalOf(1.2));           // Modern, the post blit warmed
    seen.compiles = [];
    v.setPresentation('ps2');
    expect(seen.compiles.length).toBeGreaterThan(0);
    expect(seen.compiles.every((c) => c.target === null && c.drawsBefore === 0)).toBe(true);
    v.setExperimental(MATCH_EXPERIMENTAL_OFF);
    seen.compiles = [];
    v.setPresentation('native'); v.setPresentation('ps2');
    expect(seen.compiles).toHaveLength(0);
    await v.renderer.dispose();
  });

  // The batch review's F1: three draws NOTHING with a pipeline whose async compile is still pending (`./freedAttachments`
  // :23), so a warm fired mid-match would blank the picture's copy for a few frames where the old first draw made one slow
  // but whole frame. After the first frame nothing is warmed: a live change keeps the synchronous first draw.
  it('after the first frame a live change warms nothing (no blank frames): the next draw links the copy itself, as before', async () => {
    const v = await createRenderer({} as HTMLCanvasElement), scene = new Scene(), camera = new PerspectiveCamera();
    v.render(scene, camera);                                 // the match is running
    seen.compiles = []; seen.draws = [];
    v.setExperimental(matchExperimentalOf(1.2));             // a live Saturation change
    v.setPresentation('ps2');                                // a live picture switch
    v.setExperimental(matchExperimentalOf(0.8));
    expect(seen.compiles).toHaveLength(0);
    v.render(scene, camera);
    expect(seen.draws.at(-1)!.target).toBeNull();            // the copy still drawn, on the canvas
    await v.renderer.dispose();
  });
});
