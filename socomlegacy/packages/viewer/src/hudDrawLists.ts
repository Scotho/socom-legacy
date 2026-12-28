// Browser adaptation (the Xbox Game host's HUD): it came from #1109 45e82dd135, the Xbox contributor's.
import type { HudChipDrawer, HudOverlay, HudQuad } from './hudLayout';

type Drawer = HudOverlay | HudChipDrawer;
const readers = new WeakSet<Drawer>();

/** Built-in drawers that neither edit the bitmap dictionary nor keep it past a draw. */
export function borrowHudSizes<T extends Drawer>(drawer: T): T {
  readers.add(drawer);
  return drawer;
}
export function readsHudSizes(drawer: Drawer | null): boolean {
  return drawer === null || readers.has(drawer);
}

/** Scratch lists owned by one HUD. Retain a bounded number of lists by draw order,
 * never by texture name. Clear the keys every frame, including on empty draws. */
export class HudDrawLists {
  private readonly lists: HudQuad[][] = [];
  private readonly groups = new Map<string, HudQuad[]>();
  constructor(private readonly limit = 256) {}

  collect(quads: readonly HudQuad[]): Map<string, HudQuad[]> {
    for (const list of this.groups.values()) list.length = 0;
    this.groups.clear();
    for (const quad of quads) {
      const key = `${quad.layer ?? 0}:${quad.texture}`;
      let group = this.groups.get(key);
      if (!group) {
        const i = this.groups.size;
        group = i < this.limit ? (this.lists[i] ??= []) : [];
        this.groups.set(key, group);
      }
      group.push(quad);
    }
    return this.groups;
  }

  clear(): void {
    this.groups.clear();
    this.lists.length = 0;
  }
}
