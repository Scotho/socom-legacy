/**
 * Browser performance adaptation: precompute `mapMeta.under(node.path, root)`
 * membership for a list whose paths and membership are fixed after construction.
 * The buckets retain input order, duplicate entries and the objects themselves.
 * Only exact paths and their '/' or '=' ancestors are keys, so arbitrary misses
 * retain nothing. This changes lookup work, not the updates applied to each node.
 */
export function indexNodePaths<T extends { path: string }>(nodes: readonly T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const node of nodes) addNodePath(index, node);
  return index;
}

/** The index's keys that hold a node at `path`: itself and every '/' or '=' ancestor, each once. */
function keysOf(path: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < path.length; i++) {
    const char = path[i];
    if (char === '/' || char === '=') keys.push(path.slice(0, i));
  }
  keys.push(path);
  return keys;
}

/** `node` added behind every node an index holds, as a push on the list it was made from. */
export function addNodePath<T extends { path: string }>(index: Map<string, T[]>, node: T): void {
  for (const key of keysOf(node.path)) {
    const bucket = index.get(key);
    if (bucket) bucket.push(node);
    else index.set(key, [node]);
  }
}

/** `node` taken out of an index, the others' order kept; an emptied bucket is let go. */
export function removeNodePath<T extends { path: string }>(index: Map<string, T[]>, node: T): void {
  for (const key of keysOf(node.path)) {
    const bucket = index.get(key);
    const at = bucket?.indexOf(node) ?? -1;
    if (!bucket || at < 0) continue;
    bucket.splice(at, 1);
    if (bucket.length === 0) index.delete(key);
  }
}

/**
 * A set of node paths that finds its members above and beneath a path without reading every member (browser performance
 * adaptation): what `under` over the whole set finds, in the same order. Iterated, it is the set in insertion order.
 */
export class NodePathSet {
  private readonly nodes = new Map<string, { path: string }>();
  private readonly index = new Map<string, { path: string }[]>();

  has(path: string): boolean { return this.nodes.has(path); }

  add(path: string): void {
    if (this.nodes.has(path)) return;
    const node = { path };
    this.nodes.set(path, node);
    addNodePath(this.index, node);
  }

  delete(path: string): boolean {
    const node = this.nodes.get(path);
    if (!node) return false;
    this.nodes.delete(path);
    removeNodePath(this.index, node);
    return true;
  }

  [Symbol.iterator](): IterableIterator<string> { return this.nodes.keys(); }

  /** The nearest member above `path` (the longest it is `under`, itself left out), or null. */
  above(path: string): string | null {
    for (let i = path.length - 1; i >= 0; i--) {
      if (path[i] !== '/' && path[i] !== '=') continue;
      const key = path.slice(0, i);
      if (this.nodes.has(key)) return key;
    }
    return null;
  }

  /** The members beneath `path`, itself left out: the shorter first, equal lengths in insertion order. */
  below(path: string): string[] {
    return (this.index.get(path) ?? []).map((n) => n.path).filter((q) => q !== path).sort((a, b) => a.length - b.length);
  }
}
