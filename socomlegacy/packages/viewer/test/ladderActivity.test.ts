import { describe, expect, it } from 'vitest';
import { modelGate, segmentHits, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { groundGrid, groundPolygons, packGround, Walker, type WalkInput } from '../src/mover';
import { LADDER_CONTACT_REMOVAL_READING, Traversal, type TraversalEvent } from '../src/traversal';
import { WorldState } from '../src/worldState';
import type { MapMeta } from '../src/mapMeta';

/**
 * MAPS ladder activity: a new mount cannot consume a contact whose collision owner has since been disabled.
 * Two halves, of two confidences (research 86 s2.9). The previous move's wall hits a ladder offer reads pass the node
 * gate a fresh ray passes -- the original's own gate (FUN_002d3030 D:L175073-175074 / FUN_002d2890 D:L174789-174792,
 * research 422 s2.3: a disabled node's polygons are never hit). Dropping a ladder contact the mover ALREADY HOLDS when
 * its owner is removed is the port's own reading, `LADDER_CONTACT_REMOVAL_READING`: the original's handling of a held
 * contact across a scripted removal is untraced (it may keep it and offer a ghost mount). Synthetic geometry, no game
 * data. Occupied ladders are outside this test's contract (research 86 s2.9, its Unread list).
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const PARENT = 'worldmodel/removable', LADDER = `${PARENT}/rungs`;
const OTHER = 'worldmodel/other/rungs';
/** A plain wall beside the first ladder (no climb): a later tick's contact that offers nothing (Codex (5)). */
const WALL = 'worldmodel/wall';
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };

const quad = (path: string, points: number[], ditype = 2, appflags = 0): WorldPoly => ({
  path, modelName: 'worldmodel', region: 0, material: 25, ptcount: 4, cameratype: 0, ditype, appflags,
  points: Float32Array.from(points),
});

function world() {
  const polys = [
    quad('worldmodel/floor', [-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100], 3),
    quad('worldmodel/deck', [-100, 40, 0, 100, 40, 0, 100, 40, -100, -100, 40, -100], 3),
    ...[0, 40].flatMap((x, i) => [
      quad(i ? OTHER : LADDER, [x - 3, 0, 0.2, x + 3, 0, 0.2, x + 3, 40, 0.2, x - 3, 40, 0.2], 2, 2),
      quad(i ? OTHER : LADDER, [x + 3, 40, 0.2, x - 3, 40, 0.2, x - 3, 50, 0.2, x + 3, 50, 0.2], 2, 2),
    ]),
    quad(WALL, [-16, 0, 0.2, -8, 0, 0.2, -8, 40, 0.2, -16, 40, 0.2], 2, 0),
  ];
  const owners: CollisionOwner[] = [
    { path: polys[0]!.path, first: 0, count: 1 }, { path: polys[1]!.path, first: 1, count: 1 },
    { path: LADDER, first: 2, count: 2 }, { path: OTHER, first: 4, count: 2 }, { path: WALL, first: 6, count: 1 },
  ].map((o) => ({ ...o, modelName: 'worldmodel', flags: 0x1001 }));
  const ground = packGround(PARAMS, polys, owners), grid = groundGrid(ground);
  const instances = [PARENT, ...owners.map((o) => o.path)].map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const meta: MapMeta = {
    stem: 'SYN', actions: [], diagnostics: [], instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
    initial: [PARENT, LADDER].map((path) => ({ path, deactivate: false, saveActive: true, saveTransform: false, saveParent: false })),
  };
  const state = new WorldState(meta, ground, grid);
  state.applyInitial();
  const actor = (x: number) => {
    const w = new Walker(grid), t = new Traversal(grid, groundPolygons(ground));
    const events: TraversalEvent[] = [];
    w.driver = t;
    t.on((e) => events.push(e));
    expect(w.place(x, 0, 20)).toBe(true);
    w.state.yaw = 0;
    return { w, t, events };
  };
  return { state, grid, ground, actor };
}

function offered(a: ReturnType<ReturnType<typeof world>['actor']>): void {
  for (let i = 0; i < 400 && a.t.climbPrompt()?.kind !== 'ladder'; i++) a.w.tick(FORWARD);
  expect(a.t.climbPrompt()?.kind).toBe('ladder');
  expect(a.t.state().kind).toBe('none');
}

describe('a removed ladder cannot start a new mount through a cached contact', () => {
  it.each([LADDER, PARENT])('disabling %s drops the offer and refuses the next press; reset restores the same traversal', (path) => {
    const h = world(), a = h.actor(0);
    offered(a);
    expect(h.state.setActive(path, false)).toBe(true);
    expect(h.ground.owners.filter((o) => o.path === LADDER).every((o) => !modelGate(o))).toBe(true);
    expect(segmentHits(h.grid, [0, 6.5, 20], [0, 6.5, -1]).filter((hit) => hit.poly.appflags === 2)).toHaveLength(0);
    a.w.tick(STILL);
    // The held contact is dropped here: the port's reading, named (research 86 s2.9), not the original's gate.
    expect(LADDER_CONTACT_REMOVAL_READING).toBe('dropped');
    expect(a.t.climbPrompt()).toBeNull();
    a.t.action(); a.w.tick(STILL);
    expect(a.t.state().kind).toBe('none');
    expect(a.events.filter((e) => e.type === 'ladderMount')).toHaveLength(0);

    const other = h.actor(40);
    offered(other);
    other.t.action(); other.w.tick(STILL);
    expect(other.t.state().kind).toBe('ladderMount');
    expect(other.t.state().ladder).toBe(OTHER);

    h.state.reset();
    offered(a);
    a.t.action(); a.w.tick(STILL);
    expect(a.t.state().kind).toBe('ladderMount');
    expect(a.t.state().ladder).toBe(LADDER);
  });

  it('refuses an Action on the first tick after removal, before the old wall hits have been replaced', () => {
    const h = world(), a = h.actor(0);
    offered(a);
    for (let i = 0; i < 400 && !a.w.wallHits().some((hit) => hit.poly.path === LADDER); i++) a.w.tick(FORWARD);
    expect(a.w.wallHits().some((hit) => hit.poly.path === LADDER)).toBe(true);
    h.state.setActive(PARENT, false);
    a.t.action(); a.w.tick(STILL);
    expect(a.t.state().kind).toBe('none');
    expect(a.t.climbPrompt()).toBeNull();
    expect(a.events.filter((e) => e.type === 'ladderMount')).toHaveLength(0);
  });

  it('a fresh arrival after removal finds no offer or mount', () => {
    const h = world();
    h.state.setActive(PARENT, false);
    const a = h.actor(0);
    for (let i = 0; i < 30; i++) { a.t.action(); a.w.tick(FORWARD); }
    expect(a.t.climbPrompt()).toBeNull();
    expect(a.t.state().kind).toBe('none');
    expect(a.events.filter((e) => e.type === 'ladderMount')).toHaveLength(0);
  });

  it.each([null, LADDER, PARENT])('a replayed contact mounts while active and follows live removal/reset (%s)', (disabled) => {
    const h = world(), a = h.actor(0);
    // WalkMode.rerunFrom resets an existing traversal, then restores Walker.saveState before replaying commands.
    // Walker deep-copies its contact/hit polygons. A little lateral motion prevents a fresh still-body ray from
    // replacing the restored contact and hiding an identity-only lookup failure (fresh review of 4bc5abef5f).
    const input: WalkInput = { forward: 1, right: 0.1, boost: false };
    for (let i = 0; i < 400 && !(a.t.climbPrompt()?.kind === 'ladder' && a.w.wallHits().some((hit) => hit.poly.path === LADDER)); i++) a.w.tick(input);
    expect(a.t.climbPrompt()?.kind).toBe('ladder');
    expect(Math.abs(a.w.state.vx)).toBeGreaterThan(1);
    const hit = a.w.wallHits().find((hit) => hit.poly.path === LADDER)!;
    expect(hit).toBeDefined();
    const kept = a.w.saveState();
    a.t.action(); a.w.tick(input);
    expect(a.t.state().kind, 'the live press mounts before replay').toBe('ladderMount');

    a.t.reset();
    a.w.restoreState(kept);
    const restored = a.w.wallHits().find((hit) => hit.poly.path === LADDER)!;
    expect(restored.poly).not.toBe(hit.poly);
    expect(restored.poly.points).toEqual(hit.poly.points);
    if (disabled) h.state.setActive(disabled, false);
    const mounts = a.events.filter((e) => e.type === 'ladderMount').length;
    a.t.action(); a.w.tick(input);
    expect(a.t.state().kind, 'restored polygons resolve their live owner').toBe(disabled ? 'none' : 'ladderMount');
    expect(a.events.filter((e) => e.type === 'ladderMount').length - mounts).toBe(disabled ? 0 : 1);

    if (disabled) {
      h.state.reset();
      a.t.reset(); a.w.restoreState(kept);
      a.t.action(); a.w.tick(input);
      expect(a.t.state().kind, 'the same replayed contact mounts after world reset').toBe('ladderMount');
    }
  });

  it.each([null, LADDER])('Codex (5): through a rewind that keeps an IDLE traversal holding a later tick\'s contact, the replayed press reads the restored one (%s removed)', (disabled) => {
    // `WalkMode.rerunFrom` (walk.ts) resets the traversal only when it is busy or posed (`moves.busy() || moves.pose()`),
    // then restores the walker: an idle traversal keeps the contact of the last live tick -- here a plain wall's.
    const h = world(), a = h.actor(0);
    offered(a);
    const back: WalkInput = { forward: -0.15, right: 0, boost: false };
    for (let i = 0; i < 120 && !(a.w.wallHits().length === 0 && Math.hypot(a.w.state.vx, a.w.state.vz) > 0.01); i++) a.w.tick(back);
    expect(a.w.storedContact()?.poly.path).toBe(LADDER);
    expect(a.t.climbPrompt()?.kind).toBe('ladder');
    const kept = a.w.saveState();
    const cached = (): string | undefined => (a.t as unknown as { contact: { poly: { path: string } } | null }).contact?.poly.path;
    const along: WalkInput = { forward: 1, right: -0.6, boost: false };
    for (let i = 0; i < 600 && cached() !== WALL; i++) a.w.tick(along);
    expect(cached(), 'a later tick: the traversal holds the wall\'s contact').toBe(WALL);
    expect(a.t.busy() || a.t.pose() !== null, 'an idle traversal: the rewind keeps it').toBe(false);
    if (a.t.busy() || a.t.pose()) a.t.reset();               // walk.ts rerunFrom's own rule
    a.w.restoreState(kept);
    if (disabled) h.state.setActive(disabled, false);
    const mounts = a.events.filter((e) => e.type === 'ladderMount').length;
    a.t.action(); a.w.tick(back);
    expect(a.t.state().kind, 'the replayed press reads the restored contact').toBe(disabled ? 'none' : 'ladderMount');
    if (!disabled) expect(a.t.state().ladder).toBe(LADDER);
    expect(a.events.filter((e) => e.type === 'ladderMount').length - mounts).toBe(disabled ? 0 : 1);
  });

  it.each([null, LADDER])('the review of record\'s (5): a rewind keeps a retained contact with no wall hit on the last move; the replayed press mounts while active (%s removed)', (disabled) => {
    // Backing off the rungs still facing them: the walker's stored contact holds (FUN_005b3890 D:L468975-469005) with no
    // wall hit on the last move and a moving body (no still ray), and the live offer stands. `WalkMode.rerunFrom` resets
    // the traversal, then restores the walker: the first replayed press must read that restored contact (the original's
    // one contact, FUN_005b3ce0 D:L469121-469132), through the live owner gate.
    const h = world(), a = h.actor(0);
    offered(a);
    const back: WalkInput = { forward: -0.15, right: 0, boost: false };
    for (let i = 0; i < 120 && !(a.w.wallHits().length === 0 && Math.hypot(a.w.state.vx, a.w.state.vz) > 0.01); i++) a.w.tick(back);
    expect(a.w.wallHits(), 'no wall hit on the last move').toHaveLength(0);
    expect(Math.hypot(a.w.state.vx, a.w.state.vz), 'a moving body: no still ray').toBeGreaterThan(0.01);
    expect(a.w.storedContact()?.poly.path, 'the walker still holds the ladder contact').toBe(LADDER);
    expect(a.t.climbPrompt()?.kind, 'the live offer stands').toBe('ladder');
    const kept = a.w.saveState();
    a.t.action(); a.w.tick(back);
    expect(a.t.state().kind, 'the live press mounts').toBe('ladderMount');

    a.t.reset();
    a.w.restoreState(kept);
    if (disabled) h.state.setActive(disabled, false);
    const mounts = a.events.filter((e) => e.type === 'ladderMount').length;
    a.t.action(); a.w.tick(back);
    expect(a.t.state().kind, 'the replayed press reads the restored contact').toBe(disabled ? 'none' : 'ladderMount');
    expect(a.events.filter((e) => e.type === 'ladderMount').length - mounts).toBe(disabled ? 0 : 1);
  });
});
