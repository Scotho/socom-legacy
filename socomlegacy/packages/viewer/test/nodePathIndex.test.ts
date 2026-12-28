import { describe, expect, it } from 'vitest';
import { under } from '../src/mapMeta';
import { NodePathSet, addNodePath, indexNodePaths, removeNodePath } from '../src/nodePathIndex';

describe('immutable world-node membership lookup (browser performance adaptation)', () => {
  it('matches the former scan, including nested placements, duplicates and sibling boundaries', () => {
    const paths = ['', '/', '=', 'world', 'world/door', 'world/door=1', 'world/door=1/leaf',
      'world/door=10', 'world/doorway', 'world/door/leaf', 'world/door', '/root/part',
      'world//child', 'world/item=one=two', '世界/扉=2'];
    const nodes = paths.map((path, id) => ({ path, id }));
    const index = indexNodePaths(nodes);
    const queries = new Set(['absent', 'world/d', 'world/door=2', 'WORLD', '世界/扉']);
    // Every prefix is relevant: a raw string prefix must not admit a sibling.
    for (const path of paths) for (let n = 0; n <= path.length; n++) queries.add(path.slice(0, n));
    for (const path of queries) expect(index.get(path) ?? []).toEqual(nodes.filter(n => under(n.path, path)));
    expect(index.get('world/door')?.map(n => n.id)).toEqual([4, 5, 6, 7, 9, 10]);
  });

  it('keeps object identities and original order without retaining arbitrary query misses', () => {
    const a = { path: 'a/b', opacity: 1 }, b = { path: 'a/b=2', opacity: 1 };
    const index = indexNodePaths([a, b, a]);
    const size = index.size;
    for (let i = 0; i < 10000; i++) expect(index.get(`unknown/${i}`)).toBeUndefined();
    expect(index.size).toBe(size);
    a.opacity = 0.25;
    expect(index.get('a')).toEqual([a, b, a]);
    expect(index.get('a')?.[0]).toBe(a);
    index.clear();
    expect(index.size).toBe(0);
  });

  it('a node hung later and let go again: the scan over the list as it then stands', () => {
    const nodes = ['w/door', 'w/door=a/leaf', 'w/crate'].map((path) => ({ path }));
    const index = indexNodePaths(nodes);
    const check = (): void => { for (const q of ['w', 'w/door', 'w/door=a', 'w/door=a/leaf', 'w/crate', 'w/new', 'w/doo']) expect(index.get(q) ?? [], q).toEqual(nodes.filter((n) => under(n.path, q))); };
    const mark = { path: 'w/door=a/leaf' }, lone = { path: 'w/new/x' };
    for (const n of [mark, lone]) { nodes.push(n); addNodePath(index, n); check(); }
    expect(index.get('w')?.at(-1)).toBe(lone);
    for (const n of [mark, lone]) { nodes.splice(nodes.indexOf(n), 1); removeNodePath(index, n); check(); removeNodePath(index, n); check(); }
    expect(index.has('w/new')).toBe(false);
  });

  it('NodePathSet: the members above and beneath a path are the scan\'s, through adds, deletes and adds again', () => {
    const paths = ['w/door/leaf', 'w', '', 'w/door', 'w/doorway', 'w/door=a/leaf', 'w/door=b/leaf', 'w/door=a', 'w//x', '/w'];
    const set = new NodePathSet(), plain = new Set<string>();
    const check = (): void => {
      expect([...set]).toEqual([...plain]);
      for (const p of [...paths, 'w/door=a/leaf/pin', 'absent', 'w/doo']) {
        const above = [...plain].filter((q) => q !== p && under(p, q)).reduce<string | null>((a, q) => (a === null || q.length > a.length ? q : a), null);
        expect(set.above(p), `above ${p}`).toBe(above);
        expect(set.below(p), `beneath ${p}`).toEqual([...plain].filter((q) => q !== p && under(q, p)).sort((a, b) => a.length - b.length));
        expect(set.has(p)).toBe(plain.has(p));
      }
    };
    for (const p of [...paths, 'w/door']) { set.add(p); plain.add(p); check(); }
    for (const p of ['w', 'w/door=a/leaf', '', 'absent']) { expect(set.delete(p)).toBe(plain.delete(p)); check(); }
    for (const p of ['w/door=a/leaf', 'w']) { set.add(p); plain.add(p); check(); }
  });
});
