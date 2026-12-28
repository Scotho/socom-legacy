import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * XBOX-PERF piece 2, T5 (the pool's enablement plan, finding (c): "one frame late"; product track, the switch stays off).
 * The pool syncs in the world's frame (`./world` `frame`, `pool.sync`) and reads what the frame's writers left: the
 * doors', gates' and cranes' placements, the world's scene programs, the effect lights' holds (`./drawAlone`, taken at a
 * light's begin in the effects' frame). Every writer must run before it and the render after it, in both pages that ask
 * for a pool: the match (`./matchMount`) and the dev page (`./main`). And the pool starts only after the scene's warm.
 * Source pins in `build_cfbSwitches.test.ts`'s style: the code lines read, comments dropped.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '../src');
const comment = (l: string): boolean => /^(\*|\/\*|\/\/)/.test(l.trim());
const linesOf = (file: string): string[] => readFileSync(join(SRC, file), 'utf-8').split(/\r?\n/).map((l) => (comment(l) ? '' : l));
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx|mts)$/.test(f) ? [p] : [];
});

/** The world's frame line, its writers' last lines before it and the render's first line after it, within one frame. */
function frameOrder(file: string, writers: Record<string, string>, render: string): void {
  const lines = linesOf(file);
  const worldFrame = 'view?.frame(fly.camera, dt, firearm.renderView())';
  const at = lines.flatMap((l, i) => (l.includes(worldFrame) ? [i] : []));
  expect(at, `${file}: the world's frame, once`).toHaveLength(1);
  const frame = at[0]!;
  const NEAR = 40;                              // the same frame function: its lines lie within this many of the world's
  for (const [what, needle] of Object.entries(writers)) {
    let i = frame - 1;
    while (i >= 0 && !lines[i]!.includes(needle)) i--;
    expect(i, `${file}: ${what} (${needle}) before the world's frame`).toBeGreaterThanOrEqual(0);
    expect(frame - i, `${file}: ${what} in the same frame`).toBeLessThan(NEAR);
  }
  let r = frame + 1;
  while (r < lines.length && !lines[r]!.includes(render)) r++;
  expect(r, `${file}: the render after the world's frame`).toBeLessThan(lines.length);
  expect(r - frame, `${file}: the render in the same frame`).toBeLessThan(NEAR);
}

describe("XBOX-PERF piece 2, T5: the pool's place in the frame and its start", () => {
  it("in the match's frame and the dev page's, the world's frame follows the doors, gates, cranes, the world's programs and the effects, and precedes the render", () => {
    frameOrder('matchMount.ts', {
      doors: 'doors.frame(dt)', gates: 'gates.frame(dt)', cranes: 'cranes.frame(dt)',
      "the world's programs": 'world?.world.step(dt)', effects: 'firearm.effectsFrame(dt, fly.camera',
    }, 'renderer.render(scene, fly.camera)');
    frameOrder('main.ts', {
      doors: 'doors.frame(dt)', gates: 'gates.frame(dt)', cranes: 'cranes.frame(dt)',
      "the world's programs": 'pageWorld?.step(dt)', effects: 'firearm.effectsFrame(dt, fly.camera',
    }, 'render(scene, fly.camera)');
  });

  it("the match starts the pool at its scene's warm settle, the dev page at its warmed world, and nothing else starts it", () => {
    const settled = linesOf('matchMount.ts').filter((l) => l.includes('const settled = (): void =>'));
    expect(settled).toHaveLength(1);
    expect(settled[0]!.includes('view?.startLodPool?.()'), settled[0]).toBe(true);
    const warmed = linesOf('main.ts').filter((l) => l.includes('worldWarmed = built0;'));
    expect(warmed).toHaveLength(1);
    expect(warmed[0]!.includes('built0.startLodPool?.()'), warmed[0]).toBe(true);
    const callers = sourceFiles(SRC).filter((f) => /\bstartLodPool\b/.test(readFileSync(f, 'utf-8')))
      .map((f) => relative(SRC, f).replace(/\\/g, '/')).sort();
    expect(callers).toEqual(['main.ts', 'matchMount.ts', 'world.ts']);
  });
});
