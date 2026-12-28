import { afterEach, expect, it, vi } from 'vitest';
import { Hud, setHudChipDrawer, type HudQuad } from '../src/hud';
import { borrowHudSizes, HudDrawLists } from '../src/hudDrawLists';
import type { HudRenderer } from '../src/reticle';

afterEach(() => { setHudChipDrawer(null); vi.unstubAllGlobals(); });
const renderer: HudRenderer = { autoClear: true, render() {}, getDrawingBufferSize: v => v.set(1280, 720) };
const bitmap = { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) };

it.each([true, false])('only reuses sizes for read-only draws on a Game host (%s)', host => {
  vi.stubGlobal('__socomXboxGameHost', host);
  const hud = new Hud();
  hud.setBitmaps({ first: bitmap });
  hud.setVisible(true);
  const seen: ReturnType<Hud['sizes']>[] = [];
  hud.setOverlay(borrowHudSizes((_frame, sizes) => { seen.push(sizes); return null; }));
  setHudChipDrawer(borrowHudSizes((_frame, sizes) => { seen.push(sizes); return []; }));
  hud.render(renderer);
  hud.render(renderer);
  expect(seen).toHaveLength(4);
  expect(new Set(seen).size).toBe(host ? 1 : 4);
  expect(hud.sizes()).not.toBe(seen[0]);
  hud.setOverlay((_frame, sizes) => { delete sizes.first; return null; });
  hud.render(renderer);
  expect(seen[4]!.first).toEqual({ width: 1, height: 1 });
  setHudChipDrawer((_frame, sizes) => { delete sizes.first; return []; });
  hud.render(renderer);
  expect(seen[0]!.first).toBeDefined();
  hud.setBitmaps({ second: bitmap });
  setHudChipDrawer(borrowHudSizes((_frame, sizes) => { seen.push(sizes); return []; }));
  hud.render(renderer);
  expect(seen[5]).not.toBe(seen[0]);
  expect(seen[5]!.first).toBeUndefined();
  expect(seen[5]!.second).toEqual({ width: 1, height: 1 });
  hud.setBitmaps(null);
});

it('groups in first-use order, reuses bounded lists and drops stale keys', () => {
  const groups = new HudDrawLists(1);
  const a = { texture: 'a', layer: 1 } as HudQuad;
  const b = { texture: 'b' } as HudQuad;
  const first = groups.collect([a, b, a]);
  const borrowed = first.get('1:a');
  expect([...first]).toEqual([['1:a', [a, a]], ['0:b', [b]]]);
  const next = groups.collect([b]);
  expect([...next]).toEqual([['0:b', [b]]]);
  expect(next.get('0:b')).toBe(borrowed);
  groups.clear();
  expect(next.size).toBe(0);
  expect(groups.collect([a]).get('1:a')).not.toBe(borrowed);
});
