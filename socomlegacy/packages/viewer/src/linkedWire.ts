/**
 * Linked profiles, the connection's half (a browser adaptation; accounts have no original): what the page sends and says
 * for a profile signed in without its password. Our own build has such a part under `./private`; the public one has none,
 * and every caller then has a name and a password alone. The launcher's half is `./console/linked`.
 */
export interface LinkedWire {
  /** The route that signs a linked profile in by its id. */
  login: string;
  /** The page's line for a refusal of that route, and its adaptation's name; null for none. */
  refused(status: number, body: Record<string, unknown> | null): { line: string; adaptation: string } | null;
  /** Whether a refused create says that new profiles are made another way. */
  registrationClosed(body: Record<string, unknown> | null): boolean;
  /** The adaptation's name on the closed registration's line. */
  registrationAdaptation: string;
  /** The launcher's one-use ticket confirmed for ONLINE; `post` sends the page's body with the ticket. */
  handoff(post: (path: string, body: object) => Promise<Response>, of: { name: string; linked?: number }): Promise<boolean>;
  /** The tab's and the browser's keys, for the page's inventory (`./pageStore`). */
  keys: readonly string[];
  /** The key that names a profile on this browser, dropped with "Forget this device". */
  receiptKey(name: string): string;
  /** The name a kept history entry of an older build has for the part's sheet (`./console/history`). */
  sheetBefore: string;
  /** Where a new online profile is made, for the memory card's New profile screen. */
  newProfileWords: string;
}

const found = import.meta.env ? import.meta.glob<{ LINKED_WIRE: LinkedWire }>('./private/*Wire.ts', { eager: true }) : {};
const part = Object.values(found)[0];
/** Read at each call, never at a module's load: the part and its callers may import one another. */
export const linkedWire = (): LinkedWire | undefined => part?.LINKED_WIRE;
