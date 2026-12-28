/**
 * PSYNC-2 (product track, a service adaptation with no original): the extra members an edition adds to a seat between
 * servers. The shared code passes them on as they come; the edition that makes one declares its members and reads them.
 */
export type SeatExtension = object;

/** What an edition reads off an admit for its seat; null: nothing (PSYNC-3, `edition.ts`). */
export type ReadSeatExtension = (admit: object) => SeatExtension | null;
/** The reader of a process whose seats no admit makes (a forge lobby's, a standing room's): nothing is read. */
export const NO_SEAT_EXTENSION: ReadSeatExtension = () => null;
