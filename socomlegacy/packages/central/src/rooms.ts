/**
 * SA-17 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R4; research 342; **simulation track**): THE
 * BRIEFING ROOMS central lists. The retail client reads no room table -- nothing on the disc reads `mp_rooms.rdr`
 * (R342.1) -- and draws whatever rooms the server's channel list answers (R342.5, `FUN_002e3cc0` D:L184974-185054), so
 * the set is the server's to choose; SA.R4 (the owner, 2026-10-17; it supersedes OT.R17's OC-4, Horizon's
 * Alpha..Delta) makes them the regions, named as the disc's table names them:
 *
 * - the table's eight regional rooms, in its order, no test room (R342.10; the four test rooms ZIPPER, RTime TEST,
 *   SONY TEST and "Bob's Test Pit" are never listed, though the client would draw them, R342.5);
 * - MaxPlayers the table's `LIMIT`, GenericField1 0, no password (R342.7);
 * - none of the table's `GAMELIST` made as games: a room holds only the games its players create (R342.10).
 *
 * Each room's region (the host directory's `HOST_REGIONS`, a host's `--region`) is its name lower-cased, its space a
 * hyphen -- the CLI's form, an adaptation: regions as rooms is ours (SA.R4), the original's rooms had no region.
 *
 * SA-54 ROOMS-LISTED (an adaptation over this reading; the owner, 2026-10-21): central lists only the rooms its setting
 * `CENTRAL_BRIEFING_ROOMS` names, US CENTRAL by default (`BRIEFING_ROOMS_LISTED_ADAPTATION` below); the eight stay the
 * reading.
 */

/**
 * The rooms' names: the eight regional rooms of `mp_rooms.rdr` in the table's order, spelled as it spells them
 * (`tools/test/onlineDialogs.pinned.json` `mpRooms[4..11]`, research 128 §5, re-derived from the disc by
 * `onlineDialogsDisc.test.ts`) -- a reading of the disc. That retail's servers listed these is not known: no capture of
 * a retail BRIEFING ROOMS list is held (R342.9), so the set stands in for retail's (research 342 §6). [reading]
 */
export const BRIEFING_ROOM_NAMES_READING = ['US CENTRAL', 'US EAST', 'US WEST', 'EU EAST', 'EU WEST', 'AUSTRALIA', 'ASIA EAST', 'ASIA WEST'] as const;

/**
 * Each room's MaxPlayers (the 0xed answer's +0x22): the table's `LIMIT`, 256 on every room (research 128 §5), whose
 * meaning nothing reads (R342.2); the client's own fresh room record defaults to the same 256 (D:L185223) and enforces
 * none -- a full room is the server's JoinChannel refusal (R342.6, `ROOM_FULL_STATUS_READING`). [reading]
 */
export const BRIEFING_ROOM_LIMIT_READING = 256;

/**
 * Each room's GenericField1 (the 0xed answer's +0x28): 0 -- every rank admitted, all four ELIGIBLE RANKS icons drawn,
 * and the client's own order (its high half equal, then the name's length, then the name without case: R342.4,
 * D:L185059-185086). What retail's rooms carried is not known; the table holds no such field. [placeholder]
 */
export const BRIEFING_ROOM_GENERIC_FIELD1_PLACEHOLDER = 0;

/**
 * What a room's # of PLAYERS counts (the 0xed answer's +0x20, which the client draws as sent, D:L185010): the room's
 * members -- every account that joined it and has not left it or the lobby, a player in one of its games among them
 * (JoinGame leaves no room). Whether retail counted those in its games too is not read (research 342 §5). [placeholder]
 */
export const ROOM_PLAYER_COUNT_PLACEHOLDER: 'members' = 'members';

/** A room's region: its name lower-cased, its space a hyphen (`US EAST` -> `us-east`), the host CLI's form. An adaptation (SA.R4). */
export const roomRegion = (name: string): string => name.toLowerCase().replace(/ /g, '-');

/**
 * The briefing rooms, in the table's order: each its name, MaxPlayers, GenericField1, no password, and its region -- the
 * reading's eight. Which of them central lists is `BRIEFING_ROOMS_LISTED_ADAPTATION`'s (the setting below); each keeps
 * its place here, so its world id (`lobby.ts` `ROOM_WORLD_ID_FIRST_READING` + its place) never shifts with the setting.
 */
export const BRIEFING_ROOMS = BRIEFING_ROOM_NAMES_READING.map((name) => ({
  name, maxPlayers: BRIEFING_ROOM_LIMIT_READING, password: '', genericField1: BRIEFING_ROOM_GENERIC_FIELD1_PLACEHOLDER, region: roomRegion(name),
}));

/** A briefing room's name: one of the reading's eight, spelled as the disc's table spells it. */
export type BriefingRoomName = (typeof BRIEFING_ROOM_NAMES_READING)[number];

/**
 * SA-54 ROOMS-LISTED (**an adaptation**, product track: it lists a subset of the reading, never a room the disc lacks): the
 * briefing rooms central lists by default -- US CENTRAL alone, the one region hosted. The owner, 2026-10-21, in the
 * merge controller's seat: "the online lane created all of the original rooms from the original game disc. That's
 * accurate to the game, but we only have US-CENTRAL hosting right now. Please hide the rest for the time being." A room
 * not listed is hidden everywhere: not in the 0xed answer, its world id refused at JoinChannel as an id no room holds
 * (ChannelNotFound), not found by its name, no game created or restored in it (`lobby.ts` `RoomService`). Central reads
 * the set from `BRIEFING_ROOMS_SETTING`; opening a room is a settings edit, not a release.
 */
export const BRIEFING_ROOMS_LISTED_ADAPTATION: readonly BriefingRoomName[] = ['US CENTRAL'];

/**
 * OT.R78 (**an adaptation**, product track; LATER 360): the name a briefing room is drawn with where it is not the disc's.
 * The owner, 2026-10-23, in the merge controller's seat: "would it be possible to rename the EU server to EUROPE? we're
 * deviating from original names with this call". Only the drawn name moves (the 0xed answer, FindWorldByName,
 * CreateChannel1's name check, the members view): the room keeps its place, so its world id, and its region (`eu-west`,
 * the host directory's), and the reading keeps the disc's eight.
 */
export const BRIEFING_ROOM_DISPLAY_NAMES_ADAPTATION: Readonly<Partial<Record<BriefingRoomName, string>>> = { 'EU WEST': 'EUROPE' };

/** OT.R78: a briefing room's drawn name -- its `BRIEFING_ROOM_DISPLAY_NAMES_ADAPTATION` name, else the disc's. */
export const briefingRoomDisplayName = (name: BriefingRoomName): string => BRIEFING_ROOM_DISPLAY_NAMES_ADAPTATION[name] ?? name;

/** OT.R78: the reading's name a drawn name stands for (`EUROPE` -> `EU WEST`); a reading name is itself; else undefined. */
const readingNameOf = (name: string): BriefingRoomName | undefined =>
  BRIEFING_ROOM_NAMES_READING.find((n) => n === name || BRIEFING_ROOM_DISPLAY_NAMES_ADAPTATION[n] === name);

/**
 * SA-54: central's setting of the rooms it lists (`main.ts`; `deploy/central/central.env.example`): names comma-separated,
 * each one of the reading's eight, its exact spelling, or its drawn name (OT.R78). Unset or empty (or only commas): the
 * default above.
 */
export const BRIEFING_ROOMS_SETTING = 'CENTRAL_BRIEFING_ROOMS';

/** Whether a name is one of the reading's eight, exactly spelled. */
export const isBriefingRoomName = (name: string): name is BriefingRoomName => (BRIEFING_ROOM_NAMES_READING as readonly string[]).includes(name);

/**
 * SA-54: `CENTRAL_BRIEFING_ROOMS` read -- the names in the reading's order (whatever order the setting gives), each once;
 * unset or empty, the default (`BRIEFING_ROOMS_LISTED_ADAPTATION`); a name not of the eight, an error naming it (central
 * refuses its start, exit 2, as its other settings).
 */
export function briefingRoomsSetting(value: string | undefined): { names: BriefingRoomName[] } | { error: string } {
  const given = (value ?? '').split(',').map((n) => n.trim()).filter((n) => n !== '');
  if (given.length === 0) return { names: [...BRIEFING_ROOMS_LISTED_ADAPTATION] };
  const unknown = given.filter((n) => readingNameOf(n) === undefined);
  if (unknown.length > 0) {
    return { error: `${BRIEFING_ROOMS_SETTING} names a room that is not a briefing room: ${unknown.map((n) => `'${n}'`).join(', ')} (the rooms: ${BRIEFING_ROOM_NAMES_READING.join(', ')})` };
  }
  const named = given.map((n) => readingNameOf(n));
  return { names: BRIEFING_ROOM_NAMES_READING.filter((n) => named.includes(n)) };
}

/** SA-54: the briefing rooms a listed set names, in the reading's order (each with its place in `BRIEFING_ROOMS`). */
export function listedBriefingRooms(names: readonly string[] = BRIEFING_ROOMS_LISTED_ADAPTATION): { place: number; room: (typeof BRIEFING_ROOMS)[number] }[] {
  const unknown = names.filter((n) => !isBriefingRoomName(n));
  if (unknown.length > 0) throw new Error(`not a briefing room: ${unknown.map((n) => `'${n}'`).join(', ')}`);
  return BRIEFING_ROOMS.flatMap((room, place) => (names.includes(room.name) ? [{ place, room }] : []));
}
