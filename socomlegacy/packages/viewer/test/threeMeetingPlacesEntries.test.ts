import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { allEntries, closureOf, firstImport, PACKAGES, VIEWER } from './support/importClosure';

/**
 * XBOX-PERF piece 3 (a browser adaptation, product track; no original): three's meeting places must be closed before
 * any three code runs, so every ENTRY whose import graph reaches three imports `threeMeetingPlacesInstall` as its first
 * import, and an entry that reaches no three takes nothing. The entries and their closures are walked, not listed by
 * hand (./support/importClosure: the HTML pages' module scripts, the service worker the PWA build names in
 * pwaFiles.ts, every Worker they start, the static and dynamic import closure through the workspace's packages); the
 * table below pins the walk's result, so a new entry or one that starts to reach three fails here until it is decided.
 */

const INSTALL = 'threeMeetingPlacesInstall';
const rel = (f: string): string => relative(PACKAGES, f).replace(/\\/g, '/');

// The walk's result, pinned: entry -> reaches three.
const TABLE: Record<string, boolean> = {
  'viewer/src/console/main.ts': true,
  'viewer/src/entry.ts': true,
  'viewer/src/xboxPrototype/main.ts': true,
  'viewer/src/worker.ts': true,
  'viewer/src/hdMenuDecodeWorker.ts': true,
  'viewer/src/forge/forgeWorker.ts': true,
  'viewer/src/projectSite/index.ts': false,
  'viewer/src/leaderboard/main.ts': false,
  'viewer/src/match/main.ts': false,
  'viewer/src/player/main.ts': false,
  'viewer/src/discExtractWorker.ts': false,
  'viewer/src/discCopyWorker.ts': false,
  'viewer/src/soundRenderWorker.ts': false,
  'viewer/src/voice/voiceDecodeWorker.ts': false,
  'viewer/src/voice/captureWorklet.ts': false,
  'viewer/src/frontEndTextureWorker.ts': false,
  'viewer/src/movieWorker.ts': false,
  'viewer/src/pwa/sw.ts': false,   // the service worker, built apart by pwaFiles.ts (esbuild), registered as /sw.js
};

describe("the entries close three's meeting places first", () => {
  const entries = allEntries();
  const walked: Record<string, boolean> = {};
  for (const e of entries) walked[rel(e.entry)] = closureOf(e.entry).reachesThree;

  it('the walk finds the pinned entries, each reaching three or not as pinned', () => {
    expect(walked).toEqual(TABLE);
  });

  it("the viewer's package.json declares no sideEffects field (a bare import of the install is kept by the bundler)", () => {
    expect(JSON.parse(readFileSync(join(VIEWER, 'package.json'), 'utf8')).sideEffects).toBeUndefined();
  });

  it('every entry that reaches three imports the install first; no other entry imports it', () => {
    const wrong: string[] = [];
    for (const e of entries) {
      const first = firstImport(e.entry);
      const installs = first !== null && first.replace(/\.(ts|js)$/, '').endsWith(INSTALL);
      if (walked[rel(e.entry)] && !installs) wrong.push(`${rel(e.entry)} reaches three but its first import is ${first}`);
      if (!walked[rel(e.entry)] && readFileSync(e.entry, 'utf8').includes(INSTALL)) wrong.push(`${rel(e.entry)} reaches no three but imports the install`);
    }
    expect(wrong).toEqual([]);
  });
});
