import { aiCellIndex, parseAiMaps, type AiLoc, type AiMaps, type AiNamedPoint, type AiSpawnRecord, type AiSubMap } from './aimaps';
import {
  MP11_SOIL_RECTS_READING, MP81_SHADE_RECTS_READING, MP82_CELL_DATA_BLOCKS_READING, MP82_SOIL11_RECTS_READING, MP82_SOIL9_RECTS_READING,
} from './aiMapPatchImage';

export { MP11_SOIL_RECTS_READING, MP81_SHADE_RECTS_READING, MP82_CELL_DATA_BLOCKS_READING, MP82_SOIL11_RECTS_READING, MP82_SOIL9_RECTS_READING };

/**
 * AI-MAP-R0004-LOAD-PATCH (LATER 2527; research 75 section 12): r0004's load-time patch of the AI maps, a transcription
 * of r0004 `FUN_005294b0` (D4:L431523-432365). A reading, PENDING REVIEW: transcribed from the r0004 decompilation by
 * this file's author; the image's rectangle tables (the `*_RECTS_READING` constants) were decoded from the r0004 image
 * by the Shadow machine and NOT re-read by the author (the image's data is not on the author's host). mp82's overlay
 * blocks (`MP82_CELL_DATA_BLOCKS_READING`), the rows' floors and the marker nudge's length were read by the AI-map lane
 * from the served r0004 image through `tools/elfImage.ts` (research 75 s12.7); its overlay and bit-21 pass were
 * transcribed by that lane: also pending review.
 *
 * The online game is r0004 (OT.R97). `CMission::Open` (r0004 `FUN_002addd0`) reads the AI map set (`FUN_0052e1f0`,
 * D4:L160687) and at once hands it and the mission's name to this function (D4:L160688), which compares the name
 * against seven literals and edits the set in place for the one that matches. The port's other AI-map code is an r0001
 * transcription; this function has no r0001 twin as far as the reading goes (per the atlas's revision pairing, not
 * re-read). The evidence apart (research 75 s12.5): the author's own comparison of MP81 with 46 frames of the original
 * running (SHADE-RAMP-FIXTURE, `test/aiMapPatchDisc.test.ts`); the Shadow machine's runtime dumps, as THEY report them,
 * on mp81, mp11, mp71, mp52 and mp82, and its captures of mp10's and mp73's lists (s12.8). Applied: mp81 (the main
 * controller's ruling R2375), mp82, mp11, mp10 and mp73 (LATER 2527); mp52 and mp71 are held (`AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER`).
 *
 * Mutates `ai` in place and returns it, as the engine edits its loaded set in place (and as `applyR0004MapPatch` does
 * the scene graph): every caller parses a fresh set per load, so in place costs no copy and keeps one object for the
 * locator, the shade, the planners and the zones alike. Call it once per parse: `readAiMaps` does both.
 */

const f = Math.fround;

/** An IEEE-754 single's bits to its value. */
function singleOf(bits: number): number {
  return new Float32Array(new Uint32Array([bits >>> 0]).buffer)[0]!;
}

/**
 * The seven names, in the order the branches test them (D4:L431703, 431720, 431775, 431889, 431924, 431941, 432236; the
 * literals at r0004 0x65afd8, 0x65afe0, 0x65afe8, 0x65b018, 0x65b020, 0x65b028, 0x65b030). The literals are four bytes,
 * below the strings list's minimum: the names are as the Shadow machine decoded them, not re-read by the author (MP81's
 * is borne out by its runtime dump, research 75 s12.5; mp52's branch names Charlie..Romeo, MP52's own named points).
 */
export const AI_MAP_PATCH_NAMES = ['mp10', 'mp11', 'mp52', 'mp71', 'mp73', 'mp82', 'mp81'] as const;
export type AiMapPatchName = (typeof AI_MAP_PATCH_NAMES)[number];

/**
 * The branch a mission's name takes, or null: a whole-string compare, case-insensitive (`FUN_00198b80`, D4:L16109: a
 * `strcasecmp`, 0 on equal), the first equal name winning -- unlike the scene patch's `strstr` chain (`R0004_DISPATCH`),
 * `mp8` or `mp811` patches nothing here.
 */
export function aiMapPatchOf(mission: string): AiMapPatchName | null {
  const name = mission.toLowerCase();
  return AI_MAP_PATCH_NAMES.find((n) => n === name) ?? null;
}

/** A region of cells as `CAiMap::Tile` takes it: the corner cell, a width and a height (u16s at +4, +6). */
export interface AiTileRegion { x: number; z: number; w: number; h: number }

/**
 * [reading] The lowest row `CAiMap::Tile`'s clamps allow (the columns are held to each row's stored span): its start
 * row is held between the floor at r0004 0x64e150 and the row count, its end row between the floor at 0x64e158 and the
 * row count (`FUN_00519550`, D4:L423614; D4:L442232-442234); mp82's own region walk and `FUN_0052d950`'s two walks the
 * same with 0x64ded0 / 0x64ded8 (D4:L432006-432008, D4:L433665-433667, D4:L433761-433763). The four words read 0 in the
 * served r0004 image through `tools/elfImage.ts` (the AI-map lane, 2026-12-14; `tools/test/aiMapPatchImage.test.ts`),
 * and the export hands them to that clamp only (no write to any of the four in it). The value is the image's; before the
 * words were read it stood as a placeholder, 0 taken.
 */
export const AI_TILE_ROW_FLOOR_READING = 0;

/**
 * `CAiMap::Tile` (r0004 `FUN_0053ac80`, D4:L441990-442265) on layer 0 (`FUN_00517840(map, 0)`, the cells' first words):
 * one callback on every STORED cell of the region -- rows from the corner's z for `h` rows, clamped to the grid
 * (D4:L442227-442234); in each row, x from the larger of the row's first stored x and the corner's, to the smaller of
 * the row's end and the corner's x + `w` (`FUN_00519510` / `FUN_00519530`, D4:L442241-442248); the cell's index the
 * row's first index + (x - the row's first x) (D4:L442252). The flag word picks the callback, tested in this order
 * (D4:L442066-442069):
 * - **4, the soil** (`FUN_0053b630`, D4:L442318-442339): bits 0-4 set to `value`, only where they differ and -- unless
 *   flag bit 1 is set (5) -- only where the soil is 1, or (flag bit 2) 11. So flag 5 writes every cell; flag 4 only
 *   soil-1 cells.
 * - **8** (`FUN_0053b590`, D4:L442286-442296): bits 19-20 set to `value & 3` where they differ.
 * - **0x10, the shade** (`FUN_0053b5e0`, D4:L442302-442312): bits 22-23 set to `value & 3` where they differ.
 * - **0x20, the occupancy bit** (`FUN_0053b540`, D4:L442270-442280): bit 5 set to `value != 0` where it differs.
 * Returns whether any cell changed (the callbacks' flag at +8 of the argument, Tile's return). Given no region, Tile
 * walks the whole grid (the corner 0 and the sub-map's counts, `FUN_00517520`: D4:L442071-442072 and the like in each
 * callback's branch); every call the patch makes passes a region, so `region` here is always given.
 */
export function aiMapTile(sub: AiSubMap, region: AiTileRegion, value: number, flags: number): boolean {
  let changed = false;
  const write = (i: number, w: number): void => {
    if ((w >>> 0) !== sub.cells[i]) { sub.cells[i] = w >>> 0; changed = true; }
  };
  const cell = (i: number): void => {
    const w = sub.cells[i]!;
    if (flags & 4) {
      const soil = w & 0x1f;
      if (soil === value) return;
      if ((flags & 1) || soil === 1 || ((flags & 2) && soil === 0xb)) write(i, (w & ~0x1f) | (value & 0x1f));
    } else if (flags & 8) {
      if (((w >>> 19) & 3) !== value) write(i, (w & ~(3 << 19)) | ((value & 3) << 19));
    } else if (flags & 0x10) {
      if (((w >>> 22) & 3) !== value) write(i, (w & ~(3 << 22)) | ((value & 3) << 22));
    } else if (flags & 0x20) {
      if (((w & 0x20) !== 0) !== (value !== 0)) write(i, (w & ~0x20) | (value !== 0 ? 0x20 : 0));
    }
  };
  if (!(flags & (4 | 8 | 0x10 | 0x20))) return false;
  forStoredCells(sub, region, rowClamp(sub), cell);
  return changed;
}

/** `FUN_00519550` (D4:L423614) on a row: held between the image's floor (`AI_TILE_ROW_FLOOR_READING`) and the row count. */
function rowClamp(sub: AiSubMap): (z: number) => number {
  return (v: number): number => Math.min(Math.max(v, AI_TILE_ROW_FLOOR_READING), sub.rows.length);
}

/** The stored cells of a region, row by row, as `CAiMap::Tile` and mp82's own walk visit them. */
function forStoredCells(sub: AiSubMap, region: AiTileRegion, clamp: (z: number) => number, visit: (i: number) => void): void {
  for (let z = clamp(region.z), end = clamp(region.z + region.h); z < end; z++) {
    const row = sub.rows[z]!;
    for (let x = Math.max(row.x0, region.x), stop = Math.min(row.x1, region.x + region.w); x < stop; x++) visit(row.first + x - row.x0);
  }
}

/**
 * [reading] The height setter's divide constant (`FUN_005182f0`, D4:L422871, printed 0.000976563): the image's word is
 * 0x3a800004 -- `lui 0x3a80` at r0004 0x005183b8, `ori 0x0004` at 0x005183c0, moved to the FPU at 0x005183cc (read by
 * the main controller from the served image, R2362) -- the single this literal rounds to, NOT 2^-10 (0x3a800000). The
 * two differ only at a step edge: with bounds -40 and 30 a height of -5 gives 511 by this word, 512 by 1/1024.
 */
export const AI_HEIGHT_SCALE_READING = f(0.000976563);

/**
 * The cell height setter (r0004 `FUN_005182f0`, D4:L422842-422884): a stored cell's bits 9-18 from a world height -- 1023
 * at or over the sub-map's top y, 0 at or under its bottom, else `(y - bottom) / ((top - bottom) x 1/1024)` truncated,
 * in single precision (D4:L422865-422878); the other bits kept (D4:L422880). A cell the grid does not store is left
 * alone (`FUN_00512140`: its row's span, D4:L419941). Its other write, bit 1 of the sub-map's +0x58, is
 * `AI_MAP_DIRTY_BIT_PLACEHOLDER`.
 */
export function aiMapSetCellHeight(sub: AiSubMap, x: number, z: number, y: number): void {
  const i = aiCellIndex(sub, x, z);
  if (i < 0) return;
  const bottom = f(sub.min[1]), top = f(sub.max[1]), h = f(y);
  let q = 0;
  if (top <= h) q = 0x3ff;
  else if (bottom < h) q = Math.trunc(f(f(h - bottom) / f(f(top - bottom) * AI_HEIGHT_SCALE_READING)));
  sub.cells[i] = ((sub.cells[i]! & 0xfff801ff) | ((q & 0x3ff) << 9)) >>> 0;
}

/**
 * [placeholder] The sub-map's +0x58 bit 1 (the value 2), which the height setter sets (`FUN_005182f0` D4:L422881) and
 * the cell-name setter too (`FUN_00534160` via `FUN_00518470`, D4:L422889): the port's sub-map holds no such field,
 * and what reads it is not read. Not carried. Settled by the reader of that bit (`FUN_00518470`'s callers).
 */
export const AI_MAP_DIRTY_BIT_PLACEHOLDER = 'sub-map +0x58 bit 1 not carried';

/** One stored cell's soil (bits 0-4) written directly, as the branches' `& 0xe0 | v` on the cell's first byte do. */
function setSoil(ai: AiMaps, map: number, x: number, z: number, soil: number): void {
  const sub = ai.maps[map];
  if (!sub) return;
  const i = aiCellIndex(sub, x, z);   // FUN_00512140 + FUN_005120c0: the row's span, else no cell (D4:L419941, 419902)
  if (i >= 0) sub.cells[i] = ((sub.cells[i]! & ~0x1f) | (soil & 0x1f)) >>> 0;
}

/** A table record `[map, xa, za, xb, zb]`: the five shorts of 10 bytes each record holds. */
export type AiPatchRect = readonly [number, number, number, number, number];

/**
 * A record to `Tile`'s region: the corners (xb, zb) and (xa, za) (the record's +6/+8 and +2/+4), the smaller x and z the
 * corner, |dx| + 1 by |dz| + 1 -- inclusive on both ends (`FUN_0052b750` D4:L432410-432446; the same lines inline in
 * mp82's and mp81's loops, D4:L432082-432124, D4:L432303-432346).
 */
export function aiPatchRegion([, xa, za, xb, zb]: AiPatchRect): AiTileRegion {
  return { x: Math.min(xa, xb), z: Math.min(za, zb), w: Math.abs(xa - xb) + 1, h: Math.abs(za - zb) + 1 };
}

/** `Tile` on a record's sub-map; a sub-map the set does not hold is passed over (the `< count` test, D4:L432396). */
function tileRect(ai: AiMaps, rect: AiPatchRect, value: number, flags: number): void {
  const sub = ai.maps[rect[0]];
  if (sub) aiMapTile(sub, aiPatchRegion(rect), value, flags);
}

/*
 * mp11's nine records (the image's 0x64df10) live in the one generated module, `aiMapPatchImage.ts` (the review's F4
 * rule), re-read from the image through `tools/elfImage.ts` and equal to the Shadow machine's decode; re-exported above.
 */

/*
 * mp82's two rectangle tables (the image's 0x64df70, soil 11, and 0x64dfc0, soil 9) live in the one generated module,
 * `aiMapPatchImage.ts` (the review's F4), re-read from the image through `tools/elfImage.ts` and equal to the Shadow
 * machine's decode; re-exported above.
 */

/*
 * mp81's sixteen shade records (the image's 0x64e050, sixteen and a -1 terminator, D4:L432251-432281; tiled with value 1
 * and flag 0x10, D4:L432349) live in the one generated module, `aiMapPatchImage.ts`, with the other image tables (LATER
 * 2575; the review's F4 rule): re-read from the image through `tools/elfImage.ts` and equal to the Shadow machine's decode,
 * which stood inline here until 2026-12-14 (the same sixteen records: `test/aiMapPatch.test.ts` pins them by digest, taken
 * before the move); re-exported above. Applied to MP81's file they give the original's dump (research 75 s12.5).
 */

/**
 * mp10 and mp73 (D4:L431703-431718, D4:L431924-431938): in the AI set's spawn list (+0x34 count, +0x38 base: the
 * trailer's list, read last by `FUN_0051bc60` into +0x30, D4:L433898 -- the port's `AiMaps.spawns`), the FIRST record
 * whose x (bits 6-18) and z (bits 19-31) are the cell's -- its sub-map bits not compared -- has the u16 at +4 (the flags'
 * low half) set to its low 4 bits | `bits`; the loop stops there. Then `FUN_00533060` sorts the list, found or not
 * (`aiMapSortSpawns`).
 */
function markSpawn(ai: AiMaps, x: number, z: number, bits: number): void {
  const r = ai.spawns.find((s) => s.loc.x === x && s.loc.z === z);
  if (!r) return;
  r.flags = ((r.flags & 0xffff0000) | (r.flags & 0xf) | bits) >>> 0;
  r.side = ((r.flags >>> 5) & 1) as 0 | 1;
  r.twin = (r.flags & 0x10) !== 0;
  r.facing = r.flags & 7;
}

/**
 * The spawn list's comparator, the routine at r0004 0x5346f0 that `FUN_00533060` hands the sort (D4:L436725). The export
 * gives it no function of its own (it begins exactly at the exclusive end of `FUN_00534680`, 112 bytes); its eight
 * instruction words, 0x5346f0-0x53470c, were read from the served r0004 image through `tools/elfImage.ts` (the AI-map
 * lane): each record's u16 at +4 -- the flags' low half -- shifted down by 4 and compared signed, "less" when the first's
 * is below the second's. The low 4 bits and the high half are not read. A reading, pending review.
 */
export function aiSpawnKeyLess(a: AiSpawnRecord, b: AiSpawnRecord): boolean {
  return ((a.flags & 0xffff) >>> 4) < ((b.flags & 0xffff) >>> 4);
}

/**
 * [reading, pending review] The sort counter's value on the first load after a console's boot: -4, the word the image holds
 * at r0004 0x64e120 (`tools/elfImage.ts`), read there on the original running before the first load of a cold boot (the
 * Shadow machine's J2 C7, 2026-12-22, research 75 s12.8). `FUN_00535580` reads it to jitter its two pivot samples and steps
 * it once after each read, 4 wrapping to -4 (D4:L438956-438968); nothing else in the export reads or writes it.
 * THE DIFFERENCE, the main controller's decision of 2026-12-22: every load here sorts from this value. The original's
 * counter runs on from game to game until the console is turned off (-4, -1, 2, -2 over the capture's three loads), so a
 * console that has played MP10 or MP73 before can hold another of the orders: same-key records change places among
 * themselves, no record is added, lost or given to the other side. It replaces the placeholder of the same value.
 */
export const AI_MAP_SORT_COUNTER_READING = -4;

/** Two records of the list exchanged whole (the sorts' 12-byte swap: its instruction words build the copy from one record). */
function swapAt(l: AiSpawnRecord[], a: number, b: number): void {
  const t = l[a]!;
  l[a] = l[b]!;
  l[b] = t;
}

/** `aiSpawnKeyLess` on two places of the list. */
const lessAt = (l: readonly AiSpawnRecord[], a: number, b: number): boolean => aiSpawnKeyLess(l[a]!, l[b]!);

/**
 * `FUN_005371c0` (D4:L439671-439715): a selection sort of [lo, hi) -- for each place but the last, the first record behind
 * it that no later one is less than (a strict "less", so the first of equals) swapped in when it is not already there.
 */
function selectionSortRange(l: AiSpawnRecord[], lo: number, hi: number): void {
  if (lo === hi || !(lo < hi - 1)) return;
  for (let at = lo; at < hi - 1; at++) {
    let least = at;
    for (let k = at + 1; k !== hi; k++) if (lessAt(l, k, least)) least = k;
    if (least !== at) swapAt(l, least, at);
  }
}

/**
 * `FUN_00536bd0` (D4:L439563-439638): three sample places ordered so the middle record by key ends at `p3`: with neither
 * `p3 < p1` nor `p2 < p3` nothing moves; with both, `p1` and `p2` exchange; with exactly one, `p1` and `p2` exchange when
 * `p2 < p1`, then `p2` and `p3` (when `p3 < p1` was false) or `p1` and `p3`.
 */
function orderThree(l: AiSpawnRecord[], p1: number, p2: number, p3: number): void {
  const notThreeBelowOne = !lessAt(l, p3, p1), twoBelowThree = lessAt(l, p2, p3);
  if (notThreeBelowOne && !twoBelowThree) return;
  if (!notThreeBelowOne && twoBelowThree) { swapAt(l, p1, p2); return; }
  if (lessAt(l, p2, p1)) swapAt(l, p1, p2);
  if (notThreeBelowOne) swapAt(l, p2, p3);
  else swapAt(l, p1, p3);
}

/** `FUN_00535580`'s counter step (D4:L438956-438968): its value now, then one on, 4 wrapping to -4. */
function counterStep(state: { counter: number }): number {
  const now = state.counter % 5;   // C's remainder: the counter itself, -4..4
  state.counter++;
  if (state.counter > 4) state.counter = -4;
  return now;
}

/**
 * `FUN_00535580` (D4:L438918-439100) on [first, last): under 2 records nothing; under 21 the selection sort
 * (D4:L438945-438949); else two counter-jittered samples at a quarter and three quarters and the last place ordered
 * (`orderThree`, D4:L438956-438971), the last place's record the pivot; then from the left the first record not less than
 * it and from the right (below it) the first that is less, exchanged while they have not met (D4:L438975-439024). When no
 * record was less (D4:L439025), the pivot is brought to the front and the run of records not above it gathered after it,
 * the sort going on behind them (D4:L439025-439087); else the smaller side is sorted by recursion and the larger by the
 * loop (D4:L439088-439094).
 */
function quickSortRange(l: AiSpawnRecord[], first: number, last: number, state: { counter: number }): void {
  for (;;) {
    const n = last - first;
    if (n < 2) return;
    if (n < 21) { selectionSortRange(l, first, last); return; }
    const j1 = counterStep(state), j2 = counterStep(state);
    const pivot = last - 1;
    orderThree(l, first + (n >> 2) + j1, first + ((3 * n) >> 2) + j2, pivot);
    let i = first;
    while (lessAt(l, i, pivot)) i++;
    let j = pivot;
    for (;;) { j--; if (i === j || lessAt(l, j, pivot)) break; }
    if (i < j) {
      swapAt(l, i, j);
      i++;
      for (;;) {
        while (lessAt(l, i, pivot)) i++;
        do j--; while (!lessAt(l, j, pivot));
        if (j <= i) break;
        swapAt(l, i, j);
        i++;
      }
    }
    if (i === first) {
      swapAt(l, first, pivot);
      i = first + 1;
      let k = last - 1;
      if (!lessAt(l, first, k)) {
        while (i !== last && !lessAt(l, first, i)) i++;
        if (i < k) swapAt(l, i, k);
      }
      if (i < k) {
        for (;;) {
          while (!lessAt(l, first, i)) i++;
          let m = k;
          do { k = m; m = k - 1; } while (lessAt(l, first, m));
          if (m <= i) break;
          swapAt(l, i, m);
          i++;
          k = m;
        }
      }
      first = i;
    } else if (i - first < last - i) { quickSortRange(l, first, i, state); first = i; } else { quickSortRange(l, i, last, state); last = i; }
  }
}

/**
 * `FUN_00533060` (D4:L436722-436726): the whole spawn list sorted in place by `aiSpawnKeyLess` through `FUN_00535580`
 * (`quickSortRange`), from the sort counter's value `counter`; returns the counter's value after. Not stable: records of
 * equal key land by the counter's pivots (on MP10 and MP73's 96 records, 4 and 6 orders over its nine values -- the
 * figures ATLAS's emulation of the original's instructions gives, lead L174). A reading, pending review.
 */
export function aiMapSortSpawns(spawns: AiSpawnRecord[], counter: number): number {
  const state = { counter };
  quickSortRange(spawns, 0, spawns.length, state);
  return state.counter;
}

/**
 * [placeholder] A named-cell record the setter ADDS (none at the cell): r0004 builds it on the stack (`FUN_00534350`,
 * D4:L437483: the name's first byte 0, byte +0x14 8, byte +0x15 0; `FUN_005324e0`, D4:L436276: the loc word) and
 * appends it (`FUN_00534320`, D4:L437473). Its bytes +0x16 and +0x17 -- the high half of the port's `word` -- are never
 * written: whatever the stack held. The port takes 0. Settled by a dump of MP52's sub-map 0 named records after load.
 */
export const AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER = 0;

/**
 * [placeholder] The setter on a cell the grid does not store: r0004 finds or adds the record all the same and writes
 * bit 6 through a null cell pointer (D4:L437454 after D4:L437425-437431 left it null); the port adds the record and
 * writes no word. Never reached by mp52 on the disc (its five cells are stored: the MP52 dev-disc case). Settled only
 * if a branch ever names an unstored cell.
 */
export const AI_MAP_UNSTORED_NAMED_CELL_PLACEHOLDER = 'the record kept, no word written';

/**
 * The cell-name setter (r0004 `FUN_00534160`, D4:L437409-437459), as mp52 calls it (a name given): the sub-map's named
 * record at the cell found by x and z alone (`FUN_00534370`, D4:L437498; D4:L437444), or, when there is none, one ADDED
 * at the list's end (D4:L437446-437449: `AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER`); its name written, cut to 15
 * characters (D4:L437452-437453); the cell word's bit 6 set (D4:L437454); the sub-map's dirty bit set
 * (`AI_MAP_DIRTY_BIT_PLACEHOLDER`, D4:L437457). The records are the port's `AiSubMap.points` (24 bytes, the name at +4,
 * the word at +0x14: research 75 s5.1 -- a new record's byte +0x14 is 8, as the file's records' are). Returns the record.
 */
export function aiMapSetCellName(sub: AiSubMap, x: number, z: number, name: string): AiNamedPoint {
  let rec = sub.points.find((p) => p.loc.x === x && p.loc.z === z);
  if (!rec) {
    const word = ((AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER << 16) | 0x08) >>> 0;
    rec = { name: '', loc: { map: sub.index, x, z }, kind: (word >>> 8) & 0xff, word };
    sub.points.push(rec);
  }
  rec.name = name.slice(0, 15);
  const i = aiCellIndex(sub, x, z);
  if (i >= 0) sub.cells[i] = (sub.cells[i]! | 0x40) >>> 0;   // else AI_MAP_UNSTORED_NAMED_CELL_PLACEHOLDER
  return rec;
}

/** A named record's kind byte (+0x15, the port's `kind`: bits 8-15 of its word) set. */
function setKind(rec: AiNamedPoint, kind: number): void {
  rec.word = ((rec.word & ~0xff00) | ((kind & 0xff) << 8)) >>> 0;
  rec.kind = kind & 0xff;
}

/**
 * mp52's five named cells on sub-map 0 (D4:L431783-431807): the loc words 0x6783e80 (250, 207), 0x6505a80 (362, 202),
 * 0x9185a00 (360, 291), 0x30056c0 (347, 96), 0x9a06840 (417, 308), and the names at r0004 0x65aff0 Charlie, 0x65aff8
 * Delta, 0x65b000 Echo, 0x65b008 Juliet, 0x65b010 Romeo (in the image's string list but Echo, four bytes: as the Shadow
 * machine decoded it).
 */
const MP52_NAMED_CELLS: readonly (readonly [number, number, string])[] = [
  [250, 207, 'Charlie'], [362, 202, 'Delta'], [360, 291, 'Echo'], [347, 96, 'Juliet'], [417, 308, 'Romeo'],
];

/**
 * [placeholder] What is left unread of mp52's passes after its edits (research 75 s12.11, read whole 2026-12-14): the
 * planner reset `FUN_00510740` (D4:L431835; D4:L419051-419072: a request held in state 2 released and restarted) --
 * nothing in the port, whose planners hold no request at load; whether r0004 can hold one at mission open is not read.
 * The other two passes are read: the per-kind name tables (`FUN_0052e940`, D4:L431809; kinds 1-5 at the set's +0x48,
 * sorted by name) the port derives at use from `AiSubMap.points` and `kind` (on MP52 its kind-1 list equals the sorted
 * table); the forced graph rebuild `FUN_0052d140(set, 1)` (D4:L431885) is `AI_MAP_GRAPH_REBUILT_BY`'s exception, the
 * planner's graph then built on the patched cells. Settled by reading who fills the planner's queue (0x669b00) before
 * `CMission::Open`. (mp82's closing `FUN_0052d950` is a different pass, transcribed: `aiMapsRebuildOverlapFlags`.)
 */
export const AI_MAP_REBUILD_PLACEHOLDER = 'mp52\'s planner reset not run; the port holds no request at load';

/**
 * One of mp82's two cell-data blocks, as `FUN_00515750` reads it (D4:L421461-421486); the two are
 * `MP82_CELL_DATA_BLOCKS_READING`, decoded from the r0004 image (`tools/aiMapPatchImageGen.ts`, into `aiMapPatchImage.ts`).
 */
export interface AiCellDataBlock {
  /** The sub-map mp82 hands it to: its place in the set's list (D4:L431943-431978). */
  readonly map: number;
  /** Its address in the r0004 image. */
  readonly va: number;
  /** The word at +4: the block applies only when it is 0 (D4:L421461). */
  readonly tag: number;
  /** The u16 at +0xc: the row count it is for; it applies only when that is the sub-map's (D4:L421463). */
  readonly rowCount: number;
  /** The u16 at +0xe: its cell count; the cell array is made anew at that count when it holds fewer (D4:L421466). */
  readonly cellCount: number;
  /** From +0x10, the row table (its byte length the u16 at +8): each the file's row record's `[x0, x1, first]` (75 §4). */
  readonly rows: readonly (readonly [number, number, number])[];
  /** After the rows, the cells (byte length the u16 at +0xa), 8 bytes each as the file's: their first words. */
  readonly cells: readonly number[];
}

/**
 * [reading] A cell as `FUN_00515580` builds one (D4:L421415-421440) when the overlay makes the cell array anew: soil 1,
 * bit 31, every other bit of the word cleared -- but bit 21, which it does not write (the allocation's: 0 taken here) --
 * and the second word 0xffffffff. Never left in a set on the disc: MP82's sub-map 3 block covers every cell of its new
 * array (106 of 106) and `FUN_0052d950` clears bit 21 on every stored cell after.
 */
export const AI_CELL_CONSTRUCTED_WORD_READING = 0x80000001;

/**
 * [placeholder] What the overlay leaves of the sub-map's own fields: when it makes the cell array anew it sets the
 * in-memory +0x6c (whether the grid is sparse: the new count is not cellsX x cellsZ, D4:L421481) and leaves +0x70, the
 * cell count, at the file's (MP82's sub-map 3: 45, against an array of 106). The port keeps neither word (its count is
 * its array's length) and none of its readers walks a sub-map by a count; the original's readers of the two after load
 * are not read. Settled by reading those readers.
 */
export const AI_MAP_OVERLAY_COUNT_PLACEHOLDER = 'the sub-map\'s +0x6c and +0x70 not carried';

/**
 * mp82's overlay (r0004 `FUN_00515750`, D4:L421450-421491) of one sub-map with a block: only when the block's +4 word is
 * 0 and its row count is the sub-map's (`cellsZ`, the in-memory +0x1c: D4:L421461-421463). When the sub-map holds fewer
 * cells than the block's count (its in-memory count +0x70, the array's length on a freshly read set), the cell array is
 * made anew at the block's count, each cell built as `FUN_00515580` builds one (`AI_CELL_CONSTRUCTED_WORD_READING`;
 * D4:L421466-421480), the old one freed, not copied; then the block's row table is copied over the sub-map's rows and
 * its cells over the array's start (D4:L421485-421486), the rest of the array kept. The per-cell array the file stores
 * after the tables (`cellsB`) is not touched (`AI_MAP_OVERLAY_COUNT_PLACEHOLDER`'s fields aside). Returns whether it
 * applied.
 */
export function aiMapApplyCellDataPatch(sub: AiSubMap, block: AiCellDataBlock): boolean {
  if (block.tag !== 0 || block.rowCount !== sub.cellsZ) return false;
  if (sub.cells.length < block.cellCount) sub.cells = new Uint32Array(block.cellCount).fill(AI_CELL_CONSTRUCTED_WORD_READING);
  block.rows.forEach(([x0, x1, first], z) => { sub.rows[z] = { x0, x1, first }; });
  block.cells.forEach((w, i) => { sub.cells[i] = w >>> 0; });
  return true;
}

/**
 * [reading] The length of the marker nudge `FUN_00517190` gives a cell's centre (D4:L422369, `DAT_0065b090`): the
 * image's word 0x3f400000 (read through `tools/elfImage.ts`), 0.75; the export writes it nowhere.
 */
export const AI_MARKER_NUDGE_SCALE_READING = singleOf(0x3f400000);

/**
 * [reading] The diagonal component of the nudge's direction (`FUN_005193f0`'s codes 1, 3, 5 and 7, `DAT_00659638`):
 * 0x3f3504f3, the single nearest the square root of a half, written at start-up by `FUN_00667fb0` (D4:L606128, the write
 * D4:L606134); the image itself holds 0 there.
 */
export const AI_MARKER_DIAGONAL_READING = singleOf(0x3f3504f3);

/**
 * `FUN_005193f0` (D4:L423529-423588): a marker's offset code to its unit direction on the ground, (x, z) -- 0 -z, 2 +x,
 * 4 +z, 6 -x, the odd codes between at the diagonal (`AI_MARKER_DIAGONAL_READING`); any other code code 0's. The planner
 * holds the same table for its action offsets (match `hostagePath.ts`, `actionDirVec`); exported so a test holds the two
 * equal, code by code (match `test/markerDirectionTables.test.ts`).
 */
export function aiMarkerDirection(code: number): [number, number] {
  const d = AI_MARKER_DIAGONAL_READING;
  switch (code) {
    case 1: return [d, -d];
    case 2: return [1, 0];
    case 3: return [d, d];
    case 4: return [0, 1];
    case 5: return [-d, d];
    case 6: return [-1, 0];
    case 7: return [-d, -d];
    default: return [0, -1];
  }
}

/**
 * [placeholder] A cell under a marker (bit 7) where the sub-map holds no marker: `FUN_00533e80` gives none and
 * `FUN_00517190` reads the code through it (D4:L422364-422365), off a null record. The port moves nothing. Never reached
 * on MP82, the one map whose load runs the pass: its walk meets a cell under a marker on 18 of its 133,978 visits
 * (sub-map 0's nine such cells, each under two later sub-maps' walks), and each of the nine holds its marker record,
 * offset code 8 -- so none is nudged either (`test/aiMapPatchDisc.test.ts` holds the nine, their records and their code
 * apart from the nudge count, which alone cannot tell this case from that one; research 75 s12.7).
 * Settled only if a branch ever walks such a cell.
 */
export const AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER = 'no nudge';

/** `aiMapCellAcross`, and whether it moved the centre. */
function cellAcross(a: AiSubMap, x: number, z: number, b: AiSubMap): { loc: AiLoc | null; nudged: boolean } {
  if (a === b) return { loc: { map: a.index, x, z }, nudged: false };
  const i = aiCellIndex(a, x, z);
  if (i < 0) return { loc: null, nudged: false };
  let cx = f(f(a.min[0] + f(a.cellSize[0] * 0.5)) + f(x * a.cellSize[0]));
  let cz = f(f(a.min[2] + f(a.cellSize[1] * 0.5)) + f(z * a.cellSize[1]));
  let nudged = false;
  if (a.cells[i]! & 0x80) {
    const marker = a.markers.find((m) => m.loc.x === x && m.loc.z === z);
    const code = marker ? (marker.flags ?? 0) & 0xf : 8;   // none: AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER
    if (code !== 8) {
      const [dx, dz] = aiMarkerDirection(code);
      cx = f(cx + f(dx * AI_MARKER_NUDGE_SCALE_READING));
      cz = f(cz + f(dz * AI_MARKER_NUDGE_SCALE_READING));
      nudged = true;
    }
  }
  if (!(b.min[0] <= cx && cx <= b.max[0] && b.min[2] <= cz && cz <= b.max[2])) return { loc: null, nudged };
  const [sx, sz] = scaleOf(b);
  return { loc: { map: b.index, x: Math.trunc(f(sx * f(cx - b.min[0]))) & 0x1fff, z: Math.trunc(f(sz * f(cz - b.min[2]))) & 0x1fff }, nudged };
}

/** A sub-map's scale (`AiSubMap.scale`, the file's 1 / cell size), or `Math.fround(1 / cellSize)` for a set built by hand. */
function scaleOf(s: AiSubMap): [number, number] {
  return s.scale ?? [f(1 / s.cellSize[0]), f(1 / s.cellSize[1])];
}

/**
 * The cell of sub-map `b` under the centre of sub-map `a`'s cell (x, z), as r0004's `FUN_00517190` (D4:L422317-422419)
 * writes it: on the same sub-map the cell itself (D4:L422342); else, where `a` stores the cell (`FUN_00511f80`,
 * D4:L422347), its centre `min + size x 0.5 + x size` on each axis in single precision (D4:L422352-422357) -- first
 * moved `AI_MARKER_NUDGE_SCALE_READING` along `FUN_005193f0`'s direction when the cell's word carries bit 7 (under a
 * marker, `FUN_00516a60`) and the first marker at the cell by x and z (`FUN_00533e80`, its sub-map bits not compared)
 * has an offset code (`flags & 0xf`, `FUN_00516a50`) other than 8 (D4:L422362-422370) -- then, when it lies in `b`'s
 * box (both edges in, D4:L422379-422384), `trunc(scale x (centre - b's min))` on each axis (D4:L422392-422393), masked
 * to 13 bits, with `b`'s index. That loc is written whether or not it falls inside `b`'s grid (its return says that, and
 * the pass reads the loc, not the return). Null where nothing is written: `a` does not store the cell, or the centre is
 * off `b`'s box.
 */
export function aiMapCellAcross(a: AiSubMap, x: number, z: number, b: AiSubMap): AiLoc | null {
  return cellAcross(a, x, z, b).loc;
}

/**
 * [placeholder] A walked cell of sub-map 0 whose centre falls off the later sub-map's box: `FUN_00517190` writes no loc,
 * and `FUN_0052e0d0` tests the loc it was handed all the same (D4:L433809-433810: a local of its own, never set by this
 * call -- whatever the stack held). The port marks nothing there. Never reached on MP82, the one map whose load runs the
 * pass (`aiMapsRebuildOverlapFlags` counts it: 0 on MP82's 133,978 walked cells, `test/aiMapPatchDisc.test.ts`). Settled
 * only if a branch ever walks such a cell.
 */
export const AI_MAP_OVERLAP_STALE_LOC_PLACEHOLDER = 'not marked';

/** What `aiMapsRebuildOverlapFlags` walked: sub-map 0's cells tried, those whose centre fell off the other's box, those nudged. */
export interface AiOverlapPass { walked: number; outside: number; nudged: number }

/**
 * mp82's closing pass (r0004 `FUN_0052d950`, D4:L433581-433797), over cell bit 21 -- the bit `locateAiCell` reads on
 * sub-map 0 to pick between stacked sub-maps. Nothing on an empty set (D4:L433647). First, on every sub-map, every
 * stored cell of its whole grid (the corner 0 and its counts, `FUN_00517520`; the rows clamped as `Tile`'s,
 * `AI_TILE_ROW_FLOOR_READING`) has bit 21 cleared (`FUN_0052e1c0`, D4:L433654-433686; its body D4:L433828-433835).
 * Then, for each later sub-map whose minimum corner lies in sub-map 0's box (both edges in, D4:L433709-433714): the cell
 * of sub-map 0 the corner falls in, `trunc(sub-map 0's scale x (corner - its min))` (D4:L433722-433723), when it is
 * inside sub-map 0's grid (D4:L433735); from it, the LATER sub-map's cell counts (x by z, D4:L433745) of sub-map 0's
 * stored cells, walked as `Tile` walks (D4:L433761-433782); each takes bit 21 when the later sub-map stores the cell
 * under its centre (`FUN_0052e0d0`, D4:L433799-433826, through `aiMapCellAcross`). Then sub-map 0's dirty bit
 * (`FUN_00518470`, D4:L433793: `AI_MAP_DIRTY_BIT_PLACEHOLDER`). Returns what it walked (a port-side count, for the tests).
 */
export function aiMapsRebuildOverlapFlags(ai: AiMaps): AiOverlapPass {
  const pass: AiOverlapPass = { walked: 0, outside: 0, nudged: 0 };
  if (ai.maps.length === 0) return pass;
  for (const sub of ai.maps) {
    forStoredCells(sub, { x: 0, z: 0, w: sub.cellsX, h: sub.cellsZ }, rowClamp(sub), (i) => { sub.cells[i] = (sub.cells[i]! & ~(1 << 21)) >>> 0; });
  }
  const base = ai.maps[0]!, [sx, sz] = scaleOf(base);
  for (const other of ai.maps.slice(1)) {
    const [ox, oz] = [other.min[0], other.min[2]];
    if (!(base.min[0] <= ox && ox <= base.max[0] && base.min[2] <= oz && oz <= base.max[2])) continue;
    const x0 = Math.trunc(f(sx * f(ox - base.min[0]))) & 0x1fff, z0 = Math.trunc(f(sz * f(oz - base.min[2]))) & 0x1fff;
    if (!(z0 < base.cellsZ && x0 < base.cellsX)) continue;
    const region = { x: x0, z: z0, w: other.cellsX & 0xffff, h: other.cellsZ & 0xffff };
    for (let z = rowClamp(base)(region.z), end = rowClamp(base)(region.z + region.h); z < end; z++) {
      const row = base.rows[z]!;
      for (let x = Math.max(row.x0, region.x), stop = Math.min(row.x1, region.x + region.w); x < stop; x++) {
        pass.walked++;
        const { loc, nudged } = cellAcross(base, x, z, other);
        if (nudged) pass.nudged++;
        if (!loc) { pass.outside++; continue; }   // AI_MAP_OVERLAP_STALE_LOC_PLACEHOLDER
        if (aiCellIndex(other, loc.x, loc.z) >= 0) {
          const i = row.first + x - row.x0;
          base.cells[i] = (base.cells[i]! | (1 << 21)) >>> 0;
        }
      }
    }
  }
  return pass;
}

/**
 * mp10 (D4:L431703-431718): the spawn record at (164, 67) -- the loc word 0x2182900 -- takes 0x10 (`markSpawn`); then the
 * list is sorted (D4:L431717) from `AI_MAP_SORT_COUNTER_READING`.
 */
function mp10(ai: AiMaps): void {
  markSpawn(ai, 164, 67, 0x10);
  aiMapSortSpawns(ai.spawns, AI_MAP_SORT_COUNTER_READING);
}

/**
 * mp11 (D4:L431720-431772): the nine records tiled (four soil 0, five soil 1, flag 5), then sub-map 0's cells (64, 47)
 * and (65, 46) -- loc words 0x1781000 and 0x1701040 -- set to the height -16.0 (0xc1800000) by `FUN_005182f0`
 * (D4:L431753-431771).
 */
function mp11(ai: AiMaps, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): void {
  for (const r of tables.mp11Soil0) tileRect(ai, r, 0, 5);
  for (const r of tables.mp11Soil1) tileRect(ai, r, 1, 5);
  const base = ai.maps[0];
  if (!base) return;
  aiMapSetCellHeight(base, 64, 47, -16);
  aiMapSetCellHeight(base, 65, 46, -16);
}

/**
 * mp52 (D4:L431775-431886), its cell edits: with seven sub-maps or more (D4:L431820), sub-map 6's region (30, 32)
 * 37 x 1 (loc 0x1000786, u16s 0x25 and 1) tiled soil 0 with flag 5 (D4:L431810-431834); sub-map 6's cell (9, 22)
 * (0xb00246) soil 0 (D4:L431837-431860); sub-map 0's cell (374, 158) (0x4f05d80) soil 1 (D4:L431861-431884). First, its five
 * named cells: each through `aiMapSetCellName` on the set's first sub-map, the returned record's kind byte then set to 1
 * (D4:L431787, 431792, 431797, 431802, 431807). Its resets: `AI_MAP_REBUILD_PLACEHOLDER`.
 */
function mp52(ai: AiMaps): void {
  const base = ai.maps[0];
  if (base) for (const [x, z, name] of MP52_NAMED_CELLS) setKind(aiMapSetCellName(base, x, z, name), 1);
  const six = ai.maps.length >= 7 ? ai.maps[6] : undefined;
  if (six) aiMapTile(six, { x: 30, z: 32, w: 37, h: 1 }, 0, 5);
  setSoil(ai, 6, 9, 22, 0);
  setSoil(ai, 0, 374, 158, 1);
}

/**
 * mp71 (D4:L431889-431921): six cells of sub-map 0 -- loc words 0x2c839c0, 0x2c83a00, 0x3d03140, 0x3d03180, 0x2b82b80,
 * 0x2b82bc0 -- soil 0, each on the set's first sub-map whatever its own sub-map bits (D4:L431897-431916).
 */
function mp71(ai: AiMaps): void {
  for (const [x, z] of [[231, 89], [232, 89], [197, 122], [198, 122], [174, 87], [175, 87]] as const) setSoil(ai, 0, x, z, 0);
}

/**
 * mp73 (D4:L431924-431938): the spawn record at (105, 115) -- the loc word 0x3981a40 -- takes 0x30 (`markSpawn`); then the
 * list is sorted (D4:L431938) from `AI_MAP_SORT_COUNTER_READING`.
 */
function mp73(ai: AiMaps): void {
  markSpawn(ai, 105, 115, 0x30);
  aiMapSortSpawns(ai.spawns, AI_MAP_SORT_COUNTER_READING);
}

/**
 * mp82 (D4:L431941-432233): first the overlay (`aiMapApplyCellDataPatch`, `FUN_00515750`) of the list's second sub-map
 * with the image's block at 0x659ad0, when the set holds two or more (D4:L431943-431959), and of its fourth with the
 * block at 0x65aba0, when it holds four or more (D4:L431961-431977): `MP82_CELL_DATA_BLOCKS_READING`. Then on sub-map 0
 * the region (105, 75) 36 x 9 (loc 0x2581a40, u16s 0x24 and 9) walked as `Tile` walks, every cell whose soil is 11 set
 * to soil 0 (`FUN_0052ba30`, D4:L432455-432465; the walk D4:L431979-432036); then the soil-11 records and the soil-9
 * records tiled with flag 4 (only soil-1 cells change). Last, `FUN_0052d950` (D4:L432233): `aiMapsRebuildOverlapFlags`.
 */
function mp82(ai: AiMaps, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): void {
  for (const block of tables.mp82Blocks) {
    const sub = ai.maps[block.map];
    if (sub) aiMapApplyCellDataPatch(sub, block);
  }
  const base = ai.maps[0];
  if (base) {
    forStoredCells(base, { x: 105, z: 75, w: 36, h: 9 }, rowClamp(base), (i) => {
      const w = base.cells[i]!;
      if ((w & 0x1f) === 0xb) base.cells[i] = (w & ~0x1f) >>> 0;
    });
  }
  for (const r of tables.mp82Soil11) tileRect(ai, r, 0xb, 4);
  for (const r of tables.mp82Soil9) tileRect(ai, r, 9, 4);
  aiMapsRebuildOverlapFlags(ai);
}

/**
 * The image-decoded tables the branches need, every one from the one generated module `aiMapPatchImage.ts` (the review's
 * F4: whether the public repository may hold them is the owner's question, H537; until he answers, the public export
 * replaces that file with the same names bound to empty tables -- its overlay's stand-in, AI-MAP-IMAGE-WITHHELD, research
 * 75 s12.10). mp81's sixteen shade records are among them since LATER 2575 (they stood inline here before).
 */
export interface AiMapImageTables {
  readonly mp82Blocks: readonly AiCellDataBlock[];
  readonly mp82Soil11: readonly AiPatchRect[];
  readonly mp82Soil9: readonly AiPatchRect[];
  readonly mp11Soil0: readonly AiPatchRect[];
  readonly mp11Soil1: readonly AiPatchRect[];
  readonly mp81Shade: readonly AiPatchRect[];
}

/** The committed tables. */
export const AI_MAP_IMAGE_TABLES: AiMapImageTables = {
  mp82Blocks: MP82_CELL_DATA_BLOCKS_READING, mp82Soil11: MP82_SOIL11_RECTS_READING, mp82Soil9: MP82_SOIL9_RECTS_READING,
  mp11Soil0: MP11_SOIL_RECTS_READING.soil0, mp11Soil1: MP11_SOIL_RECTS_READING.soil1, mp81Shade: MP81_SHADE_RECTS_READING,
};

/**
 * Whether a branch's image tables are all present: mp82 needs both blocks (sub-maps 1 and 3) and both rectangle tables,
 * mp11 both groups of its records, mp81 its shade records; no other branch takes a table from that module. A port-side
 * guard, not the original's (the review's F4): the load holds a branch whose tables are absent exactly as an unapplied
 * one -- the set untouched, no throw, nothing partly applied (so mp81 without its records does not tile soil 10 either:
 * the set stays the file's, a state the disc's own build has, where soil 10 with no shade is one no build has).
 */
export function aiMapImageReady(branch: AiMapPatchName, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): boolean {
  if (branch === 'mp82') {
    return [1, 3].every((m) => tables.mp82Blocks.some((b) => b.map === m)) && tables.mp82Soil11.length > 0 && tables.mp82Soil9.length > 0;
  }
  if (branch === 'mp11') return tables.mp11Soil0.length > 0 && tables.mp11Soil1.length > 0;
  if (branch === 'mp81') return tables.mp81Shade.length > 0;
  return true;
}

/**
 * mp81 (D4:L432236-432355): sub-map 0's whole grid (`FUN_00517520`, D4:L422423: the corner 0, the sub-map's x and z
 * counts) tiled soil 10 with flag 5 (D4:L432244-432249), then the sixteen shade records tiled shade 1 with flag 0x10.
 */
function mp81(ai: AiMaps, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): void {
  const base = ai.maps[0];
  if (base) aiMapTile(base, { x: 0, z: 0, w: base.cellsX, h: base.cellsZ }, 10, 5);
  for (const r of tables.mp81Shade) tileRect(ai, r, 1, 0x10);
}

/**
 * The seven branches as transcribed, by name: each edits the set in place. Exported so each can be tested by itself;
 * `applyAiMapLoadPatch` calls only those not in `AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER`.
 */
export const AI_MAP_BRANCHES: Readonly<Record<AiMapPatchName, (ai: AiMaps) => void>> = { mp10, mp11, mp52, mp71, mp73, mp82, mp81 };

/**
 * [placeholder] The branches NOT applied (the main controller's scope ruling R2375 for the 2026-12-13 release; research
 * 75 s12.6): their transcriptions stay above, unit-tested and held on the disc, but the load does not run them, so these
 * maps read as the file stores them. The load applies mp81 and, since the AI-map lane's head (LATER 2527; its overlay
 * and bit-21 pass transcribed, research 75 s12.7), mp82 -- an escort map released while mp52 is held because on MP82 the
 * port's planner finds no route for the authored escort routes on either ground (its own gap, the traversal audit's
 * "Guidance terrain unresolved") and, between cells walkable on both grounds, no route on sub-maps 1 and 3 changes its cost;
 * what it changes is the ground (the bridge's new cells, where a body on them locates), which ATLAS's record of r0004
 * running holds cell for cell (match `mp82AiMapPatchBridge.devdisc.test.ts`, research 75 s12.10) -- and, on the main
 * controller's word, mp11 (pure cell edits, nothing in it unread; its changes are ATLAS's counts of r0004 running on MP11,
 * and its authored hostage routes never reach the patched cells: research 75 s12.9) -- and, on his word of 2026-12-22, mp10
 * and mp73 (each one spawn record's flags and the list's order, no cell; mp73's list equal to the original's in memory on
 * two loads: research 75 s12.8). Why each remaining map is held:
 * - mp52: its rebuild passes (`AI_MAP_REBUILD_PLACEHOLDER`) and an added record's unwritten half
 *   (`AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER`) stand; held until they are read (the main controller's word, 2026-12-14).
 * - mp71: a hostage map whose patch is shown to change the port's routing: applied at 8f26c39a1c, seven hostage tests went
 *   red (match `extractionWalkway.test.ts` five, `fishHookFrontWindow.devdisc.test.ts` two: the gate cell (231, 89) the
 *   port's Fish Hook route was built around is soil 0 under r0004's patch); held until r0004's followers at
 *   `wall_climber_1` are captured (LATER 2541; queued on the rig).
 * Settled per map (LATER 2527, one map at a time): the readings and captures above, and the main controller's word.
 */
export const AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER: readonly AiMapPatchName[] = ['mp52', 'mp71'];

/**
 * r0004's load-time AI-map patch (`FUN_005294b0`): the branch the mission's name picks (`aiMapPatchOf`), applied in
 * place -- mp81, mp82, mp11, mp10 and mp73 (`AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER` holds the others); an empty set (no sub-map,
 * D4:L431702) or an unlisted name returns the set untouched, and so does a branch whose image tables are absent
 * (`aiMapImageReady`). Returns `ai`.
 */
export function applyAiMapLoadPatch(ai: AiMaps, mission: string, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): AiMaps {
  const branch = aiMapPatchOf(mission);
  if (!branch || AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER.includes(branch) || !aiMapImageReady(branch, tables) || ai.maps.length === 0) return ai;
  if (branch === 'mp82') mp82(ai, tables);
  else if (branch === 'mp11') mp11(ai, tables);
  else if (branch === 'mp81') mp81(ai, tables);
  else AI_MAP_BRANCHES[branch](ai);
  return ai;
}

/**
 * The branches whose patch rebuilds the AI link graph on the patched cells: mp52's alone (`FUN_0052d140(set, 1)`,
 * D4:L431885). Every other map keeps the graph r0004 built inside the set's read, before the patch (`FUN_0052e1f0`,
 * D4:L433902, force 0; `CMission::Open` reads the set at D4:L160687 and patches it at D4:L160688).
 */
export const AI_MAP_GRAPH_REBUILT_BY: readonly AiMapPatchName[] = ['mp52'];

/**
 * [placeholder] The planner's link graph where the file stores one. r0004 LOADS each map's stored graph from the AI-map
 * file's trailer into the set's +0xd8 (`FUN_002eddf0` -> `FUN_002edba0`, D4:L433896-433897; nodes as packed link cells,
 * edges as from, to, weight), and its force-0 build (`FUN_0052d140`) runs only where none is stored (D4:L433355). The
 * port's planner (match `hostagePath.ts`, `buildGraph`, an r0001 CreateGraph transcription) BUILDS its own on every map --
 * older than this patch. Decoded against the port's build on the file's cells: MP11 26 nodes / 59 records, every pair
 * present, 26 of 59 weights equal; MP82 12 / 24, every pair present, 6 of 24 equal; MP52 36 / 125, 11 pairs missing, 20 of
 * 125 equal; MP81 none stored (no links). A placeholder, not a reading: the original's rule is read, but the port's graph
 * is a stand-in that disagrees with it. Settled by reading the stored graph through the repository's reader and the
 * planner taking it on every map (LATER HOSTAGE-LINK-GRAPH-STORED; research 75 s12.11), the main controller's ruling (c)
 * for the MP82 + MP11 landing, 2026-12-14.
 */
export const AI_MAP_STORED_GRAPH_PLACEHOLDER = 'the planner builds its link graph; r0004 loads the stored one';

/**
 * Whether a mission's link graph is the FILE's while its cells are patched: a branch the load applies (not held, its
 * image tables present) that does not rebuild the graph (`AI_MAP_GRAPH_REBUILT_BY`). Held or unlisted missions patch
 * nothing, so their graph and cells share one ground.
 */
export function aiMapGraphFromFile(mission: string, tables: AiMapImageTables = AI_MAP_IMAGE_TABLES): boolean {
  const branch = aiMapPatchOf(mission);
  return !!branch && !AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER.includes(branch) && aiMapImageReady(branch, tables)
    && !AI_MAP_GRAPH_REBUILT_BY.includes(branch);
}

/**
 * A played map's AI maps as r0004 holds them after load: its `AIMAPS.MPS` read (`parseAiMaps`, the file as stored), then
 * patched for the mission (`applyAiMapLoadPatch`). `mission` is the map's name (`MP81`, `mp81`: compared without case).
 * Where the mission's link graph is the file's (`aiMapGraphFromFile`) and the set has links, the file's set rides along
 * as `graphGround`, which the planner builds its graph on (match `hostagePath.ts`). Every load of a played map's AI maps
 * takes this, so the page, the room and the match server read the same set.
 */
export function readAiMaps(mps: Uint8Array, mission: string): AiMaps {
  const ai = applyAiMapLoadPatch(parseAiMaps(mps), mission);
  if (aiMapGraphFromFile(mission) && ai.maps.some((s) => s.links.length > 0)) ai.graphGround = parseAiMaps(mps);
  return ai;
}
