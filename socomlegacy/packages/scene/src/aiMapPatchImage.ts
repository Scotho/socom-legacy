// AI-MAP-IMAGE-WITHHELD: the public edition's stand-in for a generated module of the private repository. Written by hand.
/**
 * The tables the AI-map patch decodes from the online version's executable image (AI-MAP-R0004-LOAD-PATCH; research 75
 * s12.7 and s12.10) are not in the public edition. This file binds the same names to EMPTY tables, so everything that
 * imports them builds and loads.
 *
 * An adaptation of the public edition, not the original's behaviour: with no tables, the load holds mp82, mp11 and mp81
 * as unapplied maps (`aiMapImageReady`, `./aiMapPatch`: the set untouched, no throw, nothing partly applied), so all
 * three run on the AI maps the disc's own file stores, where the online version patches them at load. What that changes
 * for a player is research 75 s12.10. The tests that need the tables skip, and say so.
 *
 * The module this stands in for is written by `tools/aiMapPatchImageGen.ts` from that executable's image.
 */
import type { AiCellDataBlock, AiPatchRect } from './aiMapPatch';

/** MP82's two cell-data blocks (sub-maps 1 and 3): not in the public edition. */
export const MP82_CELL_DATA_BLOCKS_READING: readonly AiCellDataBlock[] = [];

/** MP82's soil-11 records: not in the public edition. */
export const MP82_SOIL11_RECTS_READING: readonly AiPatchRect[] = [];

/** MP82's soil-9 records: not in the public edition. */
export const MP82_SOIL9_RECTS_READING: readonly AiPatchRect[] = [];

/** MP81's shade records: not in the public edition. */
export const MP81_SHADE_RECTS_READING: readonly AiPatchRect[] = [];

/** MP11's nine records, in their two groups -- each an empty list (the load reads both): not in the public edition. */
export const MP11_SOIL_RECTS_READING: { readonly soil0: readonly AiPatchRect[]; readonly soil1: readonly AiPatchRect[] } = { soil0: [], soil1: [] };
