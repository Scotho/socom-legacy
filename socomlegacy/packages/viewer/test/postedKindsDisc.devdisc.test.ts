// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { effectsFromDisc } from '../src/effectData';
import { loadMap } from '../src/loadMap';
import { playFromDisc } from '../src/motionTable';
import { PLAY_CLIPS } from '../src/animator';
import {
  allowedLines, allowedShapedItems, boundaryRefusalItems, fileOfStem, refusalLines, refusalText, stemsOf, unionLines,
  type AllowedItem, type RefusalItem,
} from './support/postedRefusals';

/**
 * XBOX-PERF piece 3, part (ii) (a browser adaptation, product track; no original): the boundary rule (src/postedKinds.ts)
 * over the worker's REAL payloads, built by the worker's own builders (src/worker.ts: `effectsFromDisc`, `loadMap`,
 * `playFromDisc`), structured-cloned as postMessage would, each wrapped as the worker posts it. Skips without the disc
 * (SOCOM_DISC with its RUN directory).
 *
 * The maps it runs are S2U_POSTED_STEMS (test/support/postedRefusals.ts `stemsOf`): unset, MP1; a comma list of stems
 * (`MP1,MP5,M11`), those in that order (a stem with no RUN/<stem>.ZDB is one failed case, and nothing else runs); `ALL`,
 * every map archive of RUN. Over the whole disc, from socomlegacy/:
 *   SOCOM_DISC=<the disc's root> S2U_POSTED_STEMS=ALL npx vitest run packages/viewer/test/postedKindsDisc.devdisc.test.ts
 * One case a map (its effects and map messages), one for the play message (PLAY), and a last one for the union.
 * What it prints (console.log, before each case asserts no refusal), every refusal by its pattern (`patternOf`: an
 * index is `*`, a node-path Map key is `<key>`):
 *   postedKindsDisc <STEM>: <count> x <the refusal's text, its path as a pattern>
 *   postedKindsDisc <STEM>: TOTAL <n> refusals in <p> patterns (declared <d>, shaped <s>)
 *   postedKindsDisc <STEM>: ALLOWED <count> x class <a|b|c> (<length>) <the allow list entry's pattern>
 *     (after a map's refusal lines: every matrix-shaped plain array the allow list let through, by class;
 *     test/support/postedRefusals.ts's header says what each class is)
 *   postedKindsDisc <STEM>: LOAD FAILED <message>      (a map whose load throws; that case fails)
 *   postedKindsDisc ALL: <count> x <text by pattern> in <m> maps: <the stems, comma separated, at most 40>
 */
const DISC = process.env.SOCOM_DISC;
const RUN = DISC ? resolve(DISC, 'RUN') : '';
const has = !!DISC && existsSync(RUN);
const runFiles = has ? readdirSync(RUN) : [];
let stems: string[] = [];
let listError = '';
if (has) {
  try { stems = stemsOf(process.env.S2U_POSTED_STEMS, runFiles); } catch (e) { listError = e instanceof Error ? e.message : String(e); }
}
const print = (lines: string[]): void => { for (const line of lines) console.log(line); };
/** The refusals of every map that loaded, in the order run (the per-map cases fill it; the last case prints it). */
const ran = new Map<string, RefusalItem[]>();

describe.skipIf(!has)(`the worker's posted payloads keep the boundary rule${has ? ` (${listError ? 'the map list is refused' : stems.join(',')})` : ' (SOCOM_DISC with its RUN directory absent)'}`, () => {
  if (listError) {
    it('the map list names only maps of the disc', () => { expect.fail(listError); });
    return;
  }
  for (const stem of stems) {
    it(`${stem}: the effects and map messages: no plain number array at a declared path, none of a matrix shape`, async () => {
      let items: RefusalItem[];
      let allowed: AllowedItem[];
      try {
        const source = new FsAssetSource(DISC as string);
        const file = `RUN/${fileOfStem(stem, runFiles)}`;
        const effects = structuredClone({ kind: 'effects', id: 1, data: await effectsFromDisc(source, file, stem) });
        const map = structuredClone({ kind: 'map', id: 2, map: await loadMap(source, file) });
        items = [...boundaryRefusalItems(effects), ...boundaryRefusalItems(map)];
        allowed = [...allowedShapedItems(effects), ...allowedShapedItems(map)];
      } catch (e) {
        console.log(`postedKindsDisc ${stem}: LOAD FAILED ${e instanceof Error ? e.message : String(e)}`);
        throw e;
      }
      ran.set(stem, items);
      print(refusalLines(stem, items));
      print(allowedLines(stem, allowed));
      expect(items.map(refusalText)).toEqual([]);
    }, 600_000);
  }
  it('PLAY: the play message: no plain number array at a declared path, none of a matrix shape', async () => {
    let items: RefusalItem[];
    try {
      const source = new FsAssetSource(DISC as string);
      items = boundaryRefusalItems(structuredClone({ kind: 'play', id: 3, data: await playFromDisc(source, PLAY_CLIPS) }));
    } catch (e) {
      console.log(`postedKindsDisc PLAY: LOAD FAILED ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
    print(refusalLines('PLAY', items));
    expect(items.map(refusalText)).toEqual([]);
  }, 600_000);
  it('ALL: the union of the refusals over every map run, printed (it asserts only that a map ran)', () => {
    print(unionLines(ran));
    console.log(`postedKindsDisc ALL: ${ran.size} of ${stems.length} maps loaded: ${[...ran.keys()].slice(0, 40).join(',')}`);
    expect(ran.size).toBeGreaterThan(0);
  });
});
