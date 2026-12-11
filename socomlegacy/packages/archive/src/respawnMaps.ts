/**
 * DGR A1 / A2 (MISSION OT.R137; `docs/plans/2026-11-22-desert-glory-respawn.md`): the owner's respawn maps -- ONE
 * definition, read by the room and the server (through `packages/viewer/src/net/rules.ts`, which re-exports it), the
 * page's CREATE GAME rows and its HUD, and central's lobby card (`packages/central/src/lobbyData.ts`).
 *
 * This module imports NOTHING and uses only erasable TypeScript: the page's `vite.config.ts` loads central's
 * `lobbyData.ts`, and Node loads the `@s2u/*` files it reaches natively, where no extensionless import resolves (the DGR
 * fold, 2026-12-05: `ERR_MODULE_NOT_FOUND './sceneGraph'` through `@s2u/scene`). Pinned by central's
 * `test/viteConfigNativeImports.test.ts`. The rules' `Rules` is written out (`'respawn' | 'classic'`, viewer
 * `net/protocol.ts`'s) so nothing is imported.
 */

/**
 * DESERT_GLORY_RESPAWN_ADAPTATION -- the owner's INTENTIONAL DIVERGENCE (MISSION OT.R137; the Desert Glory respawn plan,
 * `docs/plans/2026-11-22-desert-glory-respawn.md`, DGR.R1, task A1). Keyed by the map's archive stem: a map named here
 * and `true`, whose `missionlist.rdr` TYPE is EXTRACTION (4), plays RESPAWN when the host's respawn option is on -- as a
 * SUPPRESSION room plays it (`playedGameType`: game type 5, Suppression's mode rules), with no hostage, no extraction
 * authority and no hostage objective, its players respawning at the disc's own respawn records through the room's
 * existing respawn path (no position invented), one round of 20 minutes (`RESPAWN_ROUND_SECONDS`, `RESPAWN_MAX_ROUNDS`).
 * Only Desert Glory (MP6), the plain map, which is the day map: Fish Hook (MP71) stays classic, and Desert Glory (Night)
 * stays parked (OT.R139: a variant room is not exempted, `ownerRespawnMap`'s callers pass no stem for one).
 *
 * What the original does, which this departs from: CREATE GAME offers no EXTRACTION row with RESPAWN on (`FUN_00274940`
 * D:L121528-121530: SUPPRESSION only) and a respawn create on Desert Glory plays classic (`FUN_002a7560`
 * D:L149405-149431: the `Respawn` valve only with the host option and game type 5). Set `MP6` false (or remove it) and
 * every reader -- the room, the server's room keys and replay header, the page's room key and its CREATE GAME rows,
 * central's lobby card -- is the original's again.
 *
 * The owner's words, typed 2026-11-22 (OT.R137, verbatim): "Desert Glory as a respawn mode option, an intentional
 * divergence - when it is selected for this mode, the hostages do not spawn and it plays as a traditional respawn match
 * otherwise." His answers (OT.R137): "CREATE GAME + 24/7 (Recommended)"; "Base respawn, disc points (Recommended)" ("Use
 * the disc's points as they are; no invented positions."); "Frostfire's (Recommended)" ("Same as the existing respawn
 * maps: Suppression rules, 1 round of 20 minutes."). His order of 2026-12-05, verbatim: "i would like to get more maps
 * into the rotation for respawn. we prepared night desert glory before, but i've changed my mind and would like the next
 * allowable respawn map to be day desert glory modified as we had done the night one. as a selectable respawn map,
 * carefully implemented and available for the 24/7 respawn rotation on sunday." [adaptation: the owner's ruling]
 */
export const DESERT_GLORY_RESPAWN_ADAPTATION: Readonly<Record<string, boolean>> = { MP6: true };

/** EXTRACTION's `missionlist.rdr` TYPE (`FUN_002c9540` D:L168877-168906; `@s2u/scene` `GAME_TYPE_BY_NAME`). */
const EXTRACTION_TYPE = 4;
/** SUPPRESSION's: the type respawn keeps in the original (`FUN_002a7560` D:L149405-149431). */
const SUPPRESSION_TYPE = 5;

/**
 * The one test every reader of `DESERT_GLORY_RESPAWN_ADAPTATION` makes (OT.R137): whether a respawn create on the map
 * `stem` (case-blind) of the read type `gameType` is the owner's respawn map -- named `true` in the constant and an
 * EXTRACTION map. A caller passes no stem for a map variant's room (OT.R139: Desert Glory (Night) stays parked).
 */
export function ownerRespawnMap(stem: string, gameType: number | undefined): boolean {
  return gameType === EXTRACTION_TYPE && Object.prototype.hasOwnProperty.call(DESERT_GLORY_RESPAWN_ADAPTATION, stem.toUpperCase())
    && DESERT_GLORY_RESPAWN_ADAPTATION[stem.toUpperCase()] === true;
}

/**
 * DGR A2 (OT.R137): whether a page's room on `map` (a stem, `MP6`, or an archive path, `RUN/MP6.ZDB`; case-blind) under
 * the room's `rules` is the owner's respawn room -- respawn rules on a map `DESERT_GLORY_RESPAWN_ADAPTATION` names. A
 * respawn room on such a map exists only by the constant (`playedRules`), so the map's read type is not needed here. The
 * page reads it where the map's own script would speak of hostages: no `start2` intro is invented (`roundAudio.ts`) and
 * `start`'s EXTRACTION objective lines are not posted (`netPage.ts` `roundBanner`).
 */
export function ownerRespawnRoom(map: string, rules: 'respawn' | 'classic'): boolean {
  const stem = map.replace(/^.*[\\/]/, '').replace(/\..*$/, '');
  return rules === 'respawn' && ownerRespawnMap(stem, EXTRACTION_TYPE);
}

/**
 * The game type a room plays for the rules it was asked (OT.R137): SUPPRESSION's (5) where `playedRules` keeps respawn
 * on the owner's respawn map (`ownerRespawnMap`), so its mode rules, its welcome's `gameType`, its tactical commands, its
 * objectives and the `mp_game_type` valve are SUPPRESSION's; the map's read type everywhere else.
 */
export function playedGameType<T extends number | undefined>(rules: 'respawn' | 'classic', gameType: T, stem?: string): T | 5 {
  return rules === 'respawn' && stem !== undefined && ownerRespawnMap(stem, gameType) ? SUPPRESSION_TYPE : gameType;
}
