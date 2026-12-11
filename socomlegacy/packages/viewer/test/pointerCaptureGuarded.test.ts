import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * A field fault (product track, a browser adaptation): `Failed to execute setPointerCapture on Element: InvalidStateError`,
 * uncaught, on one page. A pointer the browser no longer holds cannot be captured, and an unguarded call threw out of its
 * pointerdown handler. Every capture in the viewer is guarded: `src/pointer.ts` `capturePointer`, or `try {` earlier on the
 * same line as the call (the idiom of every guarded site). A source scan, so a new unguarded call is named here.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const tree = (d: string): string[] => readdirSync(resolve(SRC, d), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? tree(d === '' ? e.name : `${d}/${e.name}`) : [d === '' ? e.name : `${d}/${e.name}`]));
const CALL = /\.setPointerCapture(\?\.)?\(/;

describe('every setPointerCapture call in the viewer is guarded', () => {
  it('each line that calls setPointerCapture has try { earlier on the same line (src/pointer.ts aside)', () => {
    const files = tree('').filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'pointer.ts');
    const offenders: string[] = [];
    let calls = 0;
    for (const f of files) {
      readFileSync(resolve(SRC, f), 'utf8').split('\n').forEach((line, i) => {
        const at = line.search(CALL);
        if (at < 0) return;
        calls++;
        const guard = line.indexOf('try {');
        if (guard < 0 || guard > at) offenders.push(`src/${f}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(calls).toBeGreaterThan(10);                                  // the scan reads the tree, not nothing
    expect(offenders, `unguarded setPointerCapture calls:\n${offenders.join('\n')}`).toEqual([]);
  });
});
