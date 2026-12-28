import { mapDisplayName } from './mapNames';

/**
 * The three downloadable maps' packages, by length and SHA-256 (product track, OT.R53): what MODS checks a player's own
 * copy against (`viewer/src/mods/dlcMaps.ts`). Measured on the owner's copy, whose signatures were checked once, offline, against r0004's
 * key (R4B-21). No byte of a package is in the repository or a build. Names are `./mapNames`' rows.
 */
export interface DlcMapPin {
  readonly stem: string;
  /** The map number in the package's header (+0x16). */
  readonly level: number;
  readonly title: string;
  /** The package's length: header, table, members and the 64-byte signature. */
  readonly bytes: number;
  readonly sha256: string;
  /** Where the one disk image we know holds it: looked at first, so that image is not read through. */
  readonly imageAt?: number;
}

export const DLC_MAP_PINS: readonly DlcMapPin[] = [
  { stem: 'MP63', level: 63, title: mapDisplayName(63), bytes: 4238333, imageAt: 0x8042e000,
    sha256: 'd88fb9d7bdb1cf972e23b3c8051c59f4c9f4267f60503e541291b05877372b7e' },
  { stem: 'MP74', level: 74, title: mapDisplayName(74), bytes: 4032589, imageAt: 0x8083c000,
    sha256: '5da39fbdd6a8734cccb7b5d344c3fc77ed6c7e564aced496c6f7ef406f36781a' },
  { stem: 'MP54', level: 54, title: mapDisplayName(54), bytes: 4041150, imageAt: 0x80c18000,
    sha256: '3faeb914880f2a675a15b5842cd2b16b671e435976346f7e0c7bfb5c1ab8f913' },
];
