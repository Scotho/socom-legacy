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
 * Since OT.R282 (`RESPAWN_EVERY_MAP_ADAPTATION`, below) this table decides for Forge layouts and with that switch off.
 *
 * DESERT_GLORY_RESPAWN_ADAPTATION -- the owner's INTENTIONAL DIVERGENCE (MISSION OT.R137; the Desert Glory respawn plan,
 * `docs/plans/2026-11-22-desert-glory-respawn.md`, DGR.R1, task A1). Keyed by the map's archive stem: a map named here
 * and `true`, whose `missionlist.rdr` TYPE is EXTRACTION (4), plays RESPAWN when the host's respawn option is on -- as a
 * SUPPRESSION room plays it (`playedGameType`: game type 5, Suppression's mode rules), with no hostage, no extraction
 * authority and no hostage objective, its players respawning at the disc's own respawn records through the room's
 * existing respawn path (no position invented), one round of 20 minutes (`RESPAWN_ROUND_SECONDS`, `RESPAWN_MAX_ROUNDS`).
 * Only Desert Glory (MP6), the plain map, which is the day map: Fish Hook (MP71) stays classic, and Desert Glory (Night)
 * stays parked (OT.R139: the exemption is only for the plain map).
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

/**
 * RESPAWN_EVERY_MAP_ADAPTATION -- the owner's INTENTIONAL DIVERGENCE (MISSION OT.R282, widening OT.R137, OT.R139 and
 * OT.R197). His words, typed 2026-12-23, verbatim: "One more task - allow ALL maps as respawn matches, disabling
 * VIPS/HOSTAGES/BOMBS throughout. Until other bot work finishes we're just keeping ff/vig/dg for now." Every multiplayer
 * map, in every version of it, plays RESPAWN when the host's respawn option is on, as a SUPPRESSION room plays it
 * (`playedGameType`): no VIP, no hostage, no bomb, none of its mission's words or voices. A wall blown gives 1 point
 * the first time, as Desert Glory's respawn has had it: OUR choice, not the original's rule, whose award also adds 1 to the
 * side's total for each living player of it (`FUN_00545530`, `FUN_00544d60` D:L411236-411306; r0004 `FUN_00549f50`
 * D4:L451741) and which never plays such a match. A rule over the mission type, never a list of maps, so a later map has it
 * on the day it is listed. Bots are not part of it (`match/src/botGates.ts` `BOT_MAPS`).
 *
 * What the original does, which this departs from: respawn is SUPPRESSION's alone (`FUN_00274940` D:L121528-121530 lists no
 * other map with RESPAWN on; `FUN_002a7560` D:L149405-149431 sets the `Respawn` valve only with game type 5). `on` false: the
 * rule before it is back -- Desert Glory by day and the Christmas Crossroads alone.
 */
export const RESPAWN_EVERY_MAP_ADAPTATION: { readonly on: boolean } = { on: true };

/** BREACH, `missionlist.rdr`'s lowest mission TYPE; 1 to 4 are the maps with a mission of their own (`FUN_002c9540`). */
const BREACH_TYPE = 1;
/** Browser adaptation requested on 2026-12-19. MP72's missionlist.rdr type is DEMOLITION (MAP_TABLE). */
const DEMOLITION_TYPE = 2;
/** EXTRACTION's `missionlist.rdr` TYPE (`FUN_002c9540` D:L168877-168906; `@s2u/scene` `GAME_TYPE_BY_NAME`). */
const EXTRACTION_TYPE = 4;
/** SUPPRESSION's: the type respawn keeps in the original (`FUN_002a7560` D:L149405-149431). */
const SUPPRESSION_TYPE = 5;
/** A multiplayer archive's stem. */
const MULTIPLAYER_STEM = /^MP\d+$/i;

/**
 * Whether respawn on this map is the owner's exception: a multiplayer map whose own TYPE is a mission's (1 to 4), in any
 * version (`RESPAWN_EVERY_MAP_ADAPTATION`). SUPPRESSION is none (the original's own respawn), nor is a type not read.
 */
export function ownerRespawnMap(stem: string, gameType: number | undefined, variant?: string | null): boolean {
  if (RESPAWN_EVERY_MAP_ADAPTATION.on) return MULTIPLAYER_STEM.test(stem) && gameType !== undefined && gameType >= BREACH_TYPE && gameType <= EXTRACTION_TYPE;
  if (variant != null) return variant === 'xmas' && stem.toUpperCase() === 'MP72' && gameType === DEMOLITION_TYPE;
  return authoredRespawnMap(stem, gameType);
}

/**
 * The exception for an authored (Forge) layout on a disc map: Desert Glory's hostages alone, as before OT.R282. An author
 * who placed a bomb, hostages or a VIP and left RESPAWN on keeps the round he saved; Forge rooms are not in that ruling.
 */
export function authoredRespawnMap(stem: string, gameType: number | undefined): boolean {
  return gameType === EXTRACTION_TYPE && Object.prototype.hasOwnProperty.call(DESERT_GLORY_RESPAWN_ADAPTATION, stem.toUpperCase())
    && DESERT_GLORY_RESPAWN_ADAPTATION[stem.toUpperCase()] === true;
}

/**
 * The page has confirmed rules and a variant from the welcome, and the map's own `gameType` from the map table. Skip the
 * base map's objective text and any classic intro fallback that would still ask players to rescue, escort, plant or defuse.
 */
export function ownerRespawnRoom(map: string, rules: 'respawn' | 'classic', variant?: string | null, gameType?: number): boolean {
  const stem = map.replace(/^.*[\\/]/, '').replace(/\..*$/, '');
  return rules === 'respawn' && ownerRespawnMap(stem, gameType, variant);
}

/**
 * The game type a room plays for the rules it was asked (OT.R137, OT.R282): SUPPRESSION's (5) where `playedRules` keeps
 * respawn on the owner's word (`ownerRespawnMap`), so its mode rules, its welcome's `gameType`, its tactical commands, its
 * objectives and the `mp_game_type` valve are SUPPRESSION's; the map's read type everywhere else.
 */
export function playedGameType<T extends number | undefined>(rules: 'respawn' | 'classic', gameType: T, stem?: string, variant?: string | null): T | 5 {
  return rules === 'respawn' && stem !== undefined && ownerRespawnMap(stem, gameType, variant) ? SUPPRESSION_TYPE : gameType;
}
