import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * One long test over the menu corpus as several test files that run side by side (a test instrument, product track; LATER
 * 2129). Every part walks the whole corpus and compares its own share of the frames; nothing is sampled away by the
 * split. The part that finishes last has every part's numbers and asserts the whole corpus's pins on their sum.
 */

/** Deals the comparisons out: the i-th comparison of a scale is part (i mod parts) + 1's, so each part has its share of the dear ones. */
export function dealer(part: number, parts: number): (scale: number) => boolean {
  const next = new Map<number, number>();
  return (scale) => {
    const i = next.get(scale) ?? 0;
    next.set(scale, i + 1);
    return i % parts === part - 1;
  };
}

/**
 * Hand in this part's numbers. The one call that finds every part of the run handed in gets them all, in order; every
 * other call gets null. `S2U_RUN_ID` (vitest.config.ts) names the run, so a part never meets another run's numbers.
 */
export function handIn<T>(what: string, part: number, parts: number, mine: T, run = process.env.S2U_RUN_ID): T[] | null {
  if (!run) throw new Error('S2U_RUN_ID is not set: the parts of a run cannot find each other (packages/viewer/vitest.config.ts sets it)');
  const dir = join(tmpdir(), `s2u-parts-${run}-${what}`);
  mkdirSync(dir, { recursive: true });
  const file = (k: number): string => join(dir, `${k}.json`);
  writeFileSync(`${file(part)}.tmp`, JSON.stringify(mine));
  renameSync(`${file(part)}.tmp`, file(part));            // whole or not there: another part may be looking
  const all = Array.from({ length: parts }, (_, i) => file(i + 1));
  if (!all.every((f) => existsSync(f))) return null;
  try {
    mkdirSync(join(dir, 'taken'));                        // two parts may both see the last file: one of them takes it
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'ENOENT') return null;
    throw e;
  }
  const got = all.map((f) => JSON.parse(readFileSync(f, 'utf8')) as T);
  rmSync(dir, { recursive: true, force: true });
  return got;
}

/** An entry of the corpus: its name, its distinct frames, and the frames compared at each scale. */
export type EntryLine = [string, number, number[]];

/** The parts' entry lines as one: the same entries in the same order in every part, the frames compared added up. */
export function sumEntries(parts: readonly (readonly EntryLine[])[]): EntryLine[] {
  const names = (p: readonly EntryLine[]): string => JSON.stringify(p.map(([name, distinct]) => [name, distinct]));
  for (const p of parts) if (names(p) !== names(parts[0]!)) throw new Error('two parts walked different corpora');
  return parts[0]!.map(([name, distinct, counts], i) => [name, distinct, counts.map((_, s) => parts.reduce((n, p) => n + p[i]![2][s]!, 0))]);
}
