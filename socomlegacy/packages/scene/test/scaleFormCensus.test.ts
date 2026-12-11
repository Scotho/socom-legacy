import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, zdbMember, Zar } from '@s2u/archive';
import { interpretChainPartsAs, SCALE_FORM_ARCHIVES, walkChain } from '@s2u/mesh';
import { boxFill, flattenScene, insideBox, loadModelLibrary, MIN_BOX_FILL, parseSceneGraph } from '../src/index';

/**
 * The guard on `SCALE_FORM_ARCHIVES` (research 79 §2; mesh `interpret.ts`): the original's selector between the position
 * commands `0x68` ('bias') and `0x70` ('scale') is unread, so the list is an inference from bbox fits, and this census is
 * what holds it. Over every `RUN/*.ZDB` map archive, for each model library that is neither `CLIB` nor `EFFE` (`EFFE` is
 * mixed and fitted per node), every visual node of every `<LIB>_GEO.ZED` model is decoded both ways and tested against its
 * own `nparams` bbox. A library is a scale-form one when some chunk fits only `'scale'` and none fits only `'bias'`; that
 * set must equal the list. DEV-DISC test (reads `SOCOM_DISC`, skips without it -- a skip is not a pass).
 */

const disc = process.env.SOCOM_DISC;
const run = disc ? resolve(disc, 'RUN') : '';
const have = !!disc && existsSync(run);

interface Tally { scaleOnly: number; biasOnly: number; both: number; neither: number }

function census(): Map<string, Tally> {
  const tally = new Map<string, Tally>();
  const last = (n: string) => n.split('\\').pop()!.split('/').pop()!.toUpperCase();
  for (const file of readdirSync(run).filter((f) => /^[^.]+\.ZDB$/i.test(f)).sort()) {
    const bytes = new Uint8Array(readFileSync(resolve(run, file)));
    const toc = parseZdb(bytes);
    for (const e of toc) {
      const m = /^(.+)_GEO\.ZED$/.exec(last(e.name));
      if (!m) continue;
      const lib = m[1]!;
      if (lib === 'CLIB' || lib === 'EFFE') continue;
      const mdl = toc.find((t) => last(t.name) === `${lib}_MDL.ZED`);
      if (!mdl) continue;
      const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, e.name)));
      const library = loadModelLibrary([Zar.parse(zdbMember(bytes, toc, mdl.name))]);
      const t = tally.get(lib) ?? { scaleOnly: 0, biasOnly: 0, both: 0, neither: 0 };
      tally.set(lib, t);
      for (const model of models) {
        const entry = library.get(model.name);
        if (!entry) continue;
        const seen = new Set<number>();
        for (const f of flattenScene(models, model.name).filter((x) => x.modelName === model.name)) {
          if (f.node.visuals === 0 || seen.has(f.nodeIndex)) continue;
          seen.add(f.nodeIndex);
          const pre = `N${String(f.nodeIndex).padStart(3, '0')}_`;
          const chunk = entry.nodes.find((n) => n.name.startsWith(pre));
          if (!chunk) continue;
          const chain = walkChain(entry.buffer, chunk.offset, chunk.name);
          const fits = (form: 'scale' | 'bias') => {
            const ms = interpretChainPartsAs(chain, form).meshes;
            return ms.length > 0 && insideBox(ms, f.node.bbox) && boxFill(ms, f.node.bbox) >= MIN_BOX_FILL;
          };
          const s = fits('scale'), b = fits('bias');
          if (s && b) t.both++; else if (s) t.scaleOnly++; else if (b) t.biasOnly++; else t.neither++;
        }
      }
    }
  }
  return tally;
}

describe.skipIf(!have)('SCALE_FORM_ARCHIVES against the 34 map archives (dev-disc census)', () => {
  const tally = have ? census() : new Map<string, Tally>();

  it('the libraries whose chunks fit only as scale are exactly the list, and none of them has a bias-only chunk', () => {
    const scaleForm = [...tally].filter(([, t]) => t.scaleOnly > 0 && t.biasOnly === 0).map(([k]) => k).sort();
    expect(scaleForm).toEqual([...SCALE_FORM_ARCHIVES].sort());
    for (const k of SCALE_FORM_ARCHIVES) expect({ lib: k, biasOnly: tally.get(k)?.biasOnly }).toEqual({ lib: k, biasOnly: 0 });
  });

  it('no unlisted library has a scale-only chunk', () => {
    const stray = [...tally].filter(([k, t]) => !SCALE_FORM_ARCHIVES.includes(k) && t.scaleOnly > 0).map(([k]) => k);
    expect(stray).toEqual([]);
  });
});

if (!have) it.skip('SCALE_FORM_ARCHIVES census: SOCOM_DISC not set -- SKIPPED, not a pass', () => {});
