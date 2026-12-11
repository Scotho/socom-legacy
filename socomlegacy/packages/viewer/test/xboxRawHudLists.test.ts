import { describe, expect, it, vi } from 'vitest';
import type { Rgba } from '@s2u/gs';
import type { HudBitmaps } from '../src/hudAssets';
import { WHITE, type HudQuad, type HudTri } from '../src/hudLayout';
import { PayloadBudget } from '../src/xboxPrototype/budget';
import { RawHud } from '../src/xboxPrototype/rawHud';

/**
 * LW-ALLOC (a browser adaptation, `../src/xboxPrototype/rawHud` `RawHud.render`): the lightweight HUD's lists by layer
 * and bitmap are kept between frames and emptied at each, so a bitmap with no quads this frame draws nothing of the
 * last frame's; only layers 0 and 1 are drawn, a quad of another layer and a triangle with no layer not at all.
 */

/** A WebGL2 stand-in: every draw's bound bitmap (by the image uploaded into it) and vertex count, in order. */
function fakeGl(names: Map<Uint8ClampedArray, string>) {
  const draws: [string, number][] = [];
  const uploaded = new Map<object, string>();
  let bound: object | null = null;
  const own: Record<string, unknown> = {
    isContextLost: () => false, getError: () => 0, NO_ERROR: 0,
    getShaderParameter: () => true, getProgramParameter: () => true,
    bindTexture: (_target: number, texture: object | null) => { bound = texture; },
    texImage2D: (...args: unknown[]) => { uploaded.set(bound!, names.get(args.at(-1) as Uint8ClampedArray) ?? WHITE); },
    drawArrays: (_mode: number, _first: number, count: number) => { draws.push([uploaded.get(bound!)!, count]); },
  };
  const gl = new Proxy(own, { get: (target, key: string) => key in target ? target[key]
    : /^[A-Z0-9_]+$/.test(key) ? 0 : key.startsWith('create') || key.startsWith('get') ? () => ({}) : () => undefined });
  return { gl: gl as unknown as WebGL2RenderingContext, draws };
}

const image = (): Rgba => ({ width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) });
const quad = (texture: string, layer?: number): HudQuad => ({ element: 'test' as HudQuad['element'], texture,
  x: 10, y: 10, w: 4, h: 4, turn: 0, u0: 0, v0: 0, u1: 1, v1: 1, rgba: [1, 1, 1, 1], ...(layer === undefined ? {} : { layer }) });
const tri = (layer?: number): HudTri => ({ p: [0, 0, 4, 0, 0, 4], rgba: [1, 1, 1, 1], ...(layer === undefined ? {} : { layer }) } as HudTri);

describe('the lightweight HUD\'s kept lists', () => {
  it('draw nothing of a bitmap absent from the next frame, nor a layer-2 quad or a triangle with no layer', () => {
    const bitmaps: HudBitmaps = { 'one.tif': image(), 'two.tif': image() };
    const names = new Map(Object.entries(bitmaps).map(([name, rgba]) => [rgba.data, name] as const));
    const { gl, draws } = fakeGl(names);
    const hud = new RawHud(gl, new PayloadBudget(1 << 20));
    hud.setBitmaps(bitmaps);
    const frames: { quads: HudQuad[]; tris: HudTri[] }[] = [
      { quads: [quad('one.tif'), quad('two.tif'), quad('two.tif', 0)], tris: [tri(0)] },
      { quads: [quad('one.tif'), quad('two.tif', 2)], tris: [tri()] },
    ];
    const layout = vi.spyOn(hud, 'layoutFrame');
    layout.mockReturnValueOnce(frames[0] as never);
    hud.render(640, 448, 1 / 30);
    expect(draws.splice(0)).toEqual([[WHITE, 3], ['one.tif', 6], ['two.tif', 12]]);
    layout.mockReturnValueOnce(frames[1] as never);
    hud.render(640, 448, 1 / 30);
    expect(draws.splice(0)).toEqual([['one.tif', 6]]);
    expect(hud.stats).toMatchObject({ drawCalls: 1, vertices: 6 });
  });
});
