import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Scene } from 'three';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseCameraParams } from '@s2u/scene';
import { ELF_DEFAULT_FOGCOL, fogForExtent, type FogSettings } from '../src/fog';
import { DEFAULT_LIGHTING } from '../src/lighting';
import type { LoadedMap } from '../src/loadMap';
import { CameraFog, liftFog } from '../src/matchCore';

/**
 * The clear-colour rule's reach, pinned by the disc (research 456 s6; reading, pending review): every multiplayer map's
 * `cameras/camera` record (`MP<N>.ZDB` -> `MP<N>.ZED`, `@s2u/scene` `parseCameraParams`: the colour 0x10, the enable bit
 * 0x8C bit 29) through the camera store's load (`CameraFog.load`, its `mapFog`) and `liftFog`. With the match page's rule
 * (`liftFog`'s `followsFog`, its fifth argument since the merge with MP62-LENS-FOG's carry: the clear follows
 * the fog colour whatever the enable, D4:L257936-257945) every map clears to its own record colour; the maps where that
 * differs from the old grey-100 fallback are the fog-disabled ones, MP51 VIGILANCE and MP81 CHAIN REACTION alone, at
 * 12,16,21 and 121,123,138. A dev-disc test (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`); skipped -- and said so --
 * without it, and a skip is not a pass.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const MAPS = [1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 51, 52, 53, 61, 62, 64, 71, 72, 73, 81, 82, 83] as const;
const zdbPath = (m: number): string => join(DISC, 'RUN', `MP${m}.ZDB`);
const present = DISC !== '' && MAPS.every((m) => existsSync(zdbPath(m)));

function loadedOf(m: number): LoadedMap {
  const zdb = new Uint8Array(readFileSync(zdbPath(m)));
  const camera = parseCameraParams(Zar.parse(zdbMember(zdb, parseZdb(zdb), `MP${m}.ZED`)));
  return { name: `MP${m}`, archive: `MP${m}`, camera } as unknown as LoadedMap;
}

function clearOf(map: LoadedMap, followsFog: boolean, lens: readonly number[] | null): { fog: FogSettings; clear: number[] } {
  const fog: FogSettings = { enabled: true, ...fogForExtent(1200), color: [...ELF_DEFAULT_FOGCOL], altitude: null };
  const store = new CameraFog(fog.color);   // the page's one store: the load, then the goggles' lens write over it (no lens argument)
  expect(store.load(fog, map)).toBe(true);
  if (lens) store.lens({ lens });
  const clears: number[][] = [];
  if (followsFog) liftFog(new Scene(), store.on(fog), DEFAULT_LIGHTING, (rgb) => clears.push(rgb), true);
  else liftFog(new Scene(), store.on(fog), DEFAULT_LIGHTING, (rgb) => clears.push(rgb));
  return { fog, clear: clears[0]! };
}

describe.skipIf(!present)(`the clear colour on the 22 multiplayer maps off the disc${present ? '' : ' (no disc: SOCOM_DISC / SOCOM_PC_ROOT absent)'}`, () => {
  const maps = present ? new Map(MAPS.map((m) => [m, loadedOf(m)] as const)) : new Map<number, LoadedMap>();

  it('the fog-disabled records are MP51 and MP81 alone, at 12,16,21 and 121,123,138', () => {
    expect(MAPS.filter((m) => !maps.get(m)!.camera!.fogEnabled)).toEqual([51, 81]);
    expect([maps.get(51)!.camera!.fogColor, maps.get(81)!.camera!.fogColor]).toEqual([[12, 16, 21], [121, 123, 138]]);
  });

  it('the match page\'s clear is each map\'s record colour (lifted), goggles off and on; it differs from the old fallback on MP51 and MP81 alone', () => {
    for (const lens of [null, [0.4, 1.6, 0.5, 1]]) {
      const differs: number[] = [];
      for (const m of MAPS) {
        const rule = clearOf(maps.get(m)!, true, lens), old = clearOf(maps.get(m)!, false, lens);
        const own = clearOf({ ...maps.get(m)!, camera: { ...maps.get(m)!.camera!, fogEnabled: true } } as LoadedMap, false, lens);
        expect([m, rule.clear]).toEqual([m, own.clear]);   // the record's own colour, the same lift as a fog-on map's
        if (JSON.stringify(rule.clear) !== JSON.stringify(old.clear)) differs.push(m);
      }
      expect(differs).toEqual([51, 81]);
    }
  });
});
