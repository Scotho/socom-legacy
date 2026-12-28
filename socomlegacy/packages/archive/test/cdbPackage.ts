import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { DlcMapPin } from '../src/dlcMaps';

/**
 * A made-up `.CDB` map package for the tests: the layout r0004's reader expects (`../src/cdb.ts`), invented members and
 * 64 bytes where the signature sits. Nothing in it is cut from a real package.
 */
export interface MadeUpPackage { level: number; type: number; title: string; members: Record<string, Uint8Array> }

export const ascii = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'));

export function buildCdb(p: MadeUpPackage): Uint8Array {
  const names = Object.keys(p.members), tableEnd = 0xa0 + names.length * 0x70;
  const packed = names.map((name) => deflateSync(p.members[name]!));
  const out = Buffer.alloc(tableEnd + packed.reduce((n, b) => n + b.length, 0) + 64, 0x5a);
  out.fill(0, 0, tableEnd);
  out.writeUInt32LE(0x110, 0);
  out.writeUInt16LE(0x27, 0x14); out[0x16] = p.level; out[0x19] = 1; out[0x1a] = p.type; out.write(`${p.title}\0`, 0x1b, 'latin1');
  out.writeUInt32LE(names.length, 0x98); out.writeUInt32LE(0x70, 0x9c);
  let at = tableEnd;
  names.forEach((name, i) => {
    const o = 0xa0 + i * 0x70, body = packed[i]!;
    out.writeUInt32LE(0x70, o); out.write(`${name}\0`, o + 4, 'latin1');
    out.writeUInt32LE(at, o + 0x44); out.writeUInt32LE(p.members[name]!.length, o + 0x48); out.writeUInt32LE(body.length, o + 0x4c);
    out.writeUInt32LE(1, o + 0x54); createHash('sha1').update(body).digest().copy(out, o + 0x58);
    body.copy(out, at); at += body.length;
  });
  return new Uint8Array(out);
}

export const pinOf = (stem: string, level: number, title: string, bytes: Uint8Array): DlcMapPin =>
  ({ stem, level, title, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

/** Three made-up packages under the three real map numbers, and their pins. */
export function threePackages(): { packages: Uint8Array[]; pins: DlcMapPin[] } {
  const make = (level: number, type: number, title: string): Uint8Array => buildCdb({ level, type, title, members: {
    [`RUN\\MP\\MP${level}\\READERM.ZAR`]: ascii(`made-up reader ${level}`), 'RUN\\COMMON\\EMPTY.ZED': new Uint8Array(0),
    [`RUN\\MP\\MP${level}\\MP${level}.ZED`]: new Uint8Array(5000).fill(level) } });
  const packages = [make(63, 5, 'AFTER HOURS'), make(74, 3, 'LIBERATION'), make(54, 1, 'LAST BASTION')];
  return { packages, pins: [pinOf('MP63', 63, 'After Hours', packages[0]!), pinOf('MP74', 74, 'Liberation', packages[1]!), pinOf('MP54', 54, 'Last Bastion', packages[2]!)] };
}
