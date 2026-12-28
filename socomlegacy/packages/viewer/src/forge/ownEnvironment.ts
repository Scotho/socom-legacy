import { SKY_DOME_TEXTURE_ADAPTATION, ownSkyOf, skyDomeOver, skyPartsOf } from './skyDome';
import type { GlobalLighting } from '@s2u/scene';
import type { LoadedMap } from '../loadMap';
import type { LayoutBase, LayoutSettings } from './layout';
import { withSettings } from './matchMap';
import type { skyDomeFor } from './skyDome';

/**
 * The layout's environment on the match map Play and a Forge lobby compose (`./page` `composeForMatch`, through
 * `./composeLayout`; a browser adaptation, FG.R2 -- the game has no editor), by the base's kind (`LayoutBase.kind`).
 * Every base: the layout's fog distance (`./matchMap` `withSettings`, FG-24). A new empty map (`blank`) and a disc map
 * (`map`): its own light rig, drop-shadow direction and fog colour over the base's (a blank floor's library's), then its
 * fog's on, near distance and height band and its night (`NightMission`, `LensFX_NVG`) -- set last, so the near it names
 * is the near played; the sky dome (`./skyDome`, `skyFrom`) a new empty map's, and a disc map's where `skyFrom` names
 * another map: its own sky world parts and sky props then not drawn, the chosen dome over their middle (`skyDomeOver`) [browser adaptation,
 * FG.R2; the owner, 2026-12-19: "use blizzards sky and fog"]. Another base (`content`, an authored
 * map) none of the six (`lightRig`, `fogColor`, `shadowVector`, `skyFrom`, `fog`, `night`), as the contributor's chain
 * left it. A disc map relit in a match started from the Forge, Play or a Forge lobby, is the owner's ruling (FC2.R2 (2),
 * 2026-11-13, MISSION OT.R112): FP-1b's "a disc map keeps its own" holds for a match NOT started from the Forge, which
 * never comes through this chain (pinned, `test/forge/ownEnvironment.test.ts`).
 */
/**
 * The sky's clouds at `speed` times the map's own drift (`LayoutSettings.cloudSpeed`): each world part of a sky or cloud
 * texture (`SKY_DOME_TEXTURE_ADAPTATION`) that scrolls, its band scaled; null or 1, the map as it is.
 */
export function withCloudSpeed(map: LoadedMap, speed: number | null | undefined): LoadedMap {
  if (speed === null || speed === undefined || speed === 1) return map;
  const sky = (m: LoadedMap['world'][number]): boolean => !!m.scroll && m.textureName !== null && SKY_DOME_TEXTURE_ADAPTATION.test(m.textureName);
  if (!map.world.some(sky)) return map;
  return { ...map, world: map.world.map((m) => (sky(m) ? { ...m, scroll: [m.scroll![0] * speed, m.scroll![1] * speed] as [number, number] } : m)) };
}

export function withLayoutEnvironment(
  aimed: LoadedMap, own: LayoutSettings, base: LayoutBase['kind'], skyDome: ReturnType<typeof skyDomeFor> | null,
): LoadedMap {
  if (base !== 'blank' && base !== 'map') return withSettings(aimed, own);
  // The copied dome: a new empty map's over its floor; a disc map's only where another map's sky is chosen, placed over
  // its own sky's middle, its own sky parts not drawn [browser adaptation, FG.R2; the owner, 2026-12-19: "use blizzards
  // sky and fog"]. None chosen, its own, or a chosen map with no sky: the disc map's own sky as it is.
  const swap = base === 'map' && !!skyDome && skyDome.world.length > 0 && !!own.skyFrom && own.skyFrom !== aimed.archive;
  const sky = base === 'blank' ? skyDome : swap ? skyDomeOver(skyDome!, aimed) : null;
  // Its own sky out: its sky world parts and its sky props (`ownSkyOf`; several disc maps' skies are props -- Crossroads'
  // `mp72_sky`, Blizzard's `alaska4d_sky`, Chain Reaction's `sky_follow`).
  const ownSky = swap ? new Set(skyPartsOf(aimed)) : null;
  const ownProps = swap ? ownSkyOf(aimed).models : null;
  const kept = ownSky ? aimed.world.filter((m) => !ownSky.has(m)) : aimed.world;
  // Its fog colour (the camera record's) and drop-shadow direction likewise.
  const lit: LoadedMap = {
    ...aimed,
    ...(own.lightRig ? { lightRig: own.lightRig as GlobalLighting } : {}),
    ...(ownProps?.size ? { props: aimed.props.filter((p) => !ownProps.has(p.modelName)) } : {}),
    ...(sky ? { world: [...kept, ...sky.world], textures: { ...aimed.textures, ...sky.textures },
      textureFlags: { ...aimed.textureFlags, ...sky.textureFlags },
      ...(aimed.textureMips || sky.textureMips ? { textureMips: { ...(aimed.textureMips ?? {}), ...(sky.textureMips ?? {}) } } : {}) } : {}),
    ...(own.shadowVector ? { shadowVector: [...own.shadowVector] as [number, number, number] } : {}),
    // A colour chosen is a fog to see: on, whatever the built-from map's camera had.
    ...(own.fogColor && aimed.camera ? { camera: { ...aimed.camera, fogEnabled: true, fogColor: [...own.fogColor] as [number, number, number] } } : {}),
  };
  const m = withCloudSpeed(withSettings(lit, own), own.cloudSpeed);
  const f = own.fog, cam = m.camera;
  return {
    ...m,
    ...(f && cam ? { camera: { ...cam, fogEnabled: f.on, fogNear: Math.max(0, Math.min(f.near, cam.fogFar - 1)), fogAltitude: f.height !== null,
      ...(f.height ? { fogTop: f.height.top, fogBottom: f.height.bottom } : {}) } } : {}),
    ...(own.night ? { night: { mission: own.night.mission, lens: own.night.lens ? [...own.night.lens] as [number, number, number, number] : null } } : {}),
  };
}
