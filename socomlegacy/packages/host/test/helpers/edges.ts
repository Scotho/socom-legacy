import { CLOUDFLARE_RANGES } from '../../src/doorAddress';

/**
 * SA-7b's tests: an address inside one of the door's Cloudflare IPv4 ranges (the `i`-th range's network address plus `n`),
 * so the tests carry no edge address of their own and follow the table (H254) -- the table's literals are its source
 * file's alone (the leak check's allow line for that file).
 */
export const edgeIn = (i: number, n = 5): string => {
  const [net] = CLOUDFLARE_RANGES.filter((r) => !r.includes(':'))[i]!.split('/');
  const o = net!.split('.').map(Number);
  return `${o[0]}.${o[1]}.${o[2]}.${o[3]! + n}`;
};

/** The same for the table's IPv6 ranges: the `i`-th range's network (each ends `::`) with `n` as its last group. */
export const edgeIn6 = (i: number, n = 1): string => {
  const [net] = CLOUDFLARE_RANGES.filter((r) => r.includes(':'))[i]!.split('/');
  return `${net}${n.toString(16)}`;
};
