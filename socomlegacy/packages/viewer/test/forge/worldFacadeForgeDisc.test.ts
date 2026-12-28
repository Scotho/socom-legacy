// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { archiveParts, composeForgeSimMap } from '../../../match/src/forgeSimMap';
import { loadMap } from '../../src/loadMap';
import { palette, prototypeMap } from '../../src/forge/library';
import { placementOf, placementsOf } from '../../src/forge/hide';
import { assetId, LAYOUT_VERSION, placementKey, type Layout } from '../../src/forge/layout';

/**
 * FACADES-2 F1 (the fresh review; a browser adaptation's consistency, product track): since LATER 112 `loadMap` draws the
 * world model's own facade nodes as props named `worldmodel`. The forge's server reads no `worldmodel` placement
 * (`archiveParts`, `composeForgeSimMap`), so the page must not offer, place or hide one either, or the two part: a piece the
 * page draws and the room leaves out, a hidden node the page drops and the room keeps. Off the dev disc (`SOCOM_DISC`,
 * else `<SOCOM_PC_ROOT>/game/disc`; skipped -- and said so -- without it): none of the fixtures (MP2, MP6, MP72) carries a
 * world-model facade node, MP7 (its moon and five stars) does.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const HAVE_DISC = DISC !== '';
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe.skipIf(!HAVE_DISC)(`FACADES-2 F1: the forge's page and server agree on the world model's facade nodes${HAVE_DISC ? '' : ' (no dev disc: SOCOM_DISC or SOCOM_PC_ROOT -- skipped)'}`, () => {
  it('MP7: neither the page nor the composed lobby map lists, places or hides a worldmodel facade node, nor the banded world-model node (chump_house)', async () => {
    const file = join(DISC, 'RUN', 'MP7.ZDB');
    expect(existsSync(file), `${file} on the dev disc`).toBe(true);
    const bytes = new Uint8Array(readFileSync(file));
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP7.ZDB');
    // The six nodes LATER 112 turns (the moon and five stars), drawn as `worldmodel` props: the facade nodes.
    const placements = (props: typeof map.props) => props.flatMap((p) => Array.from({ length: p.matrices.length / 16 }, (_, i) => Array.from(p.matrices.subarray(i * 16, i * 16 + 16))));
    const worldNodes = map.props.filter((p) => p.modelName === 'worldmodel');
    const facades = worldNodes.filter((p) => p.facade !== 0);
    expect(placements(facades)).toHaveLength(6);
    // Research 439 (s1, s4; s3 :146-147 names the node): a world-model node with a banded visual is drawn apart as a
    // `worldmodel` prop too (`loadMap` `place`'s `apart`) -- on MP7 one, `chump_house`: facade 0 with a banded part, as
    // asserted below (its part counts were read by the re-pin's throwaway listing, not held here).
    // It is no facade, and the forge leaves it out as it does the facades (`isWorldFacadeProp` is by name).
    const banded = worldNodes.filter((p) => p.facade === 0);
    expect(banded.map((p) => p.paths)).toEqual([['worldmodel/chump_house']]);
    expect(banded[0]!.parts.some((part) => part.lod)).toBe(true);
    expect(worldNodes).toHaveLength(facades.length + banded.length);
    const bandedMatrices = placements(banded);
    expect(bandedMatrices).toHaveLength(1);
    const matrices = [...placements(facades), ...bandedMatrices];
    const keys = matrices.map((m) => placementKey('worldmodel', m[12]!, m[13]!, m[14]!));
    const bandedKey = keys[keys.length - 1]!;

    // The server: no `worldmodel` placement read, a `worldmodel` piece left out (`missing`).
    expect(archiveParts(bytes, 'RUN/MP7.ZDB').props.some((p) => p.modelName === 'worldmodel')).toBe(false);
    const layout: Layout = { forge: LAYOUT_VERSION, base: { kind: 'map', archive: 'MP7' }, pieces: [{ asset: assetId('MP7', 'worldmodel'), m: IDENTITY }], spawns: [], hidden: keys };
    const composed = await composeForgeSimMap(layout, async (stem) => new Uint8Array(readFileSync(join(DISC, 'RUN', `${stem}.ZDB`))));
    expect(composed.missing).toBe(1);

    // The page: the same -- no palette entry, no piece, nothing to select or hide.
    expect(palette(map).some((e) => e.model === 'worldmodel')).toBe(false);
    expect(prototypeMap(map, 'worldmodel')).toBeNull();
    for (const m of matrices) expect(placementOf(map, 'worldmodel', m)).toBeNull();
    expect([...placementsOf(map, keys)]).toEqual([]);
    // The banded node on its own: nothing to select or hide either.
    expect(placementOf(map, 'worldmodel', bandedMatrices[0]!)).toBeNull();
    expect([...placementsOf(map, [bandedKey])]).toEqual([]);
  }, 300_000);
});
