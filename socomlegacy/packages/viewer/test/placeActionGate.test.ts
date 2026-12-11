import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGrid, CLAYMORE, CLAYMORE_RULES, type CollisionOwner, type Grid, type GridParams, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import type { KitItem } from '../src/grenadeCore';
import type { PlaySnapshot } from '../src/walk';
import { MoverSim, Traversal, Walker, type WalkInput } from '../src/sim';
import { holdBits, type Command } from '../src/net/protocol';
import * as placeGate from '../src/net/placeGate';
import { placeActionRefused, type PlaceGateMover, type PlaceGateRefusal } from '../src/net/placeGate';
import { LADDER_RELOAD_CLIPS } from '../src/traversal';

/**
 * The CanStartAction fix (research 392 s3; reading, pending review): r0004 asks the action gate r4 0x5ba680 (the
 * twin of r0001 `FUN_005b4340`) with action 0 before the claymore's push (0x5c5780-0x5c578c) and the PMN's
 * (0x5c58b8-0x5c58c4), both after the wading test. Action 0 runs only the prelude (D:L469320-469335): dead or state 8,
 * Fall forward / backwards (`FUN_00588030`), Land forward / backwards (`FUN_00587fe0`), `seal_180` (`DAT_003deae0`),
 * the ladder (state 5 or a kind-5 top), `seal_dive2prone` (`DAT_003def08`). On a 0 answer the branch returns before
 * the push, the bit, the timer and the count, with NO message.
 */

const PMN: ThrowableRecord = {
  ...CLAYMORE, name: 'PMN Mine', id: 158, fuse: 8, removal: 10, explosionDamage: 6.5, explosionRadius: 40, proximity: 10,
  model: 'pmn', icon: 'pmn.tif', capacity: 4,
};
const snap = (): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0,
} as PlaySnapshot);
const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floorPoly = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
function world(polys: WorldPoly[], cellDim = 100, origin = -200, cells = 4): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim, cellsX: cells, cellsZ: cells, originX: origin, originZ: origin };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

function placer(item: ThrowableRecord, refused: () => PlaceGateRefusal | null) {
  const map = world([floorPoly(-2000, -2000, 2000, 2000, 50)], 500, -2000, 8);
  const g = new GrenadeThrower({
    grid: () => map, snapshot: () => snap(), view: () => 'third', handPoint: () => [102, 62, 192],
    aim: () => ({ eye: [100, 62, 200], far: [400, 62, 200] }), actors: () => [], placeRefused: refused,
  });
  g.setRecords([item]);
  g.setKit([item.name, null, null]);
  const placed: string[] = [], messages: string[] = [], starts: string[] = [];
  g.on('place', (e) => placed.push(e.item));
  g.on('refuse', (r) => messages.push(r.text));
  g.on('throwStart', (e) => starts.push(e.anim.clip));
  const run = (seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) g.update(1 / 60); };
  return { g, placed, messages, starts, run };
}

describe('the placing asks r0004 action gate 0 (research 392 s3): the page refuses silently (the original)', () => {
  for (const item of [CLAYMORE, PMN]) {
    for (const why of ['fall', 'landing', '180', 'ladder', 'dive'] as const) {
      it(`${item.name} under '${why}': no push, no timer, no count, no message`, () => {
        const s = placer(item, () => why);
        expect(s.g.select(item.name as KitItem)).toBe(true);
        const before = s.g.stats().left;
        s.g.pull();
        expect(s.g.stats().placing).toBe(false);
        expect(s.g.placingClock()).toBeNull();
        expect(s.starts).toEqual([]);
        expect(s.messages).toEqual([]);
        s.run(2);
        expect(s.placed).toEqual([]);
        expect(s.g.stats().left).toBe(before);
      });
    }
    it(`${item.name} with the gate open: placed as before`, () => {
      const s = placer(item, () => null);
      expect(s.g.select(item.name as KitItem)).toBe(true);
      s.g.pull();
      expect(s.g.stats().placing).toBe(true);
      s.run(1.5);
      expect(s.placed).toEqual([item.name]);
    });
  }
});

/**
 * LATER 1862 PLACE-CANFIRE-REFUSAL-ORDER (reading, pending review): r0004 reaches the claymore's / PMN's branch of
 * HandleFireWeapon (`FUN_005c5550`, its count `FUN_003ee390 < 4` at D4:L517004-517005) only once WillFireWeapon
 * (`FUN_005c77f0`) has answered 1 (`FUN_005c7ce0` calls it at D4:L518328 and tests its answer at D4:L518332, then
 * D4:L518389-518390 / D4:L518405), and WillFireWeapon asks CanFire (`FUN_005adae0`, D4:L518200) -- its posture test
 * (states {0, 1, 2, 3, 6}, D4:L503680) and its six climb actions (D4:L503737-503742, refusing at D4:L503748-503749) --
 * so a placing refused BOTH for the count and by CanFire says nothing in r0004, where the page told the count's message.
 * Whether a placing is refused does not change.
 *
 * Fold 1 (the reviews' Codex 1 / Fable F1): CanFire's answer is its own (`placeCanFireRefused`), not the prelude's
 * first label (`placeActionRefused`): Stand -> Ladder is in both sets and the prelude answers 'ladder' first, the ladder
 * by kind (state 5) answers 'ladder', the death in state 8 'dead' -- each refused by CanFire's posture test or climb
 * actions, so silent before the count. Asked here through the real `placeActionRefused` and the real Walker /
 * Traversal on a ladder, never an injected answer; the source wires both answers as `matchThrow.ts` does.
 */
describe("LATER 1862: CanFire's refusals come before the count's message (r0004's order)", () => {
  type Body = { walker: PlaceGateMover; moves: object | null; alive: boolean };
  const open = (): Body => ({ walker: { action: null }, moves: null, alive: true });
  const at = (kind: string, clip: string | null = null): Body => ({ walker: { action: null }, moves: { state: () => ({ kind, clip }) }, alive: true });
  type CanFireQuery = (w: PlaceGateMover, m: object | null, a: boolean) => boolean;
  /** The page's own two answers off one body, as `WalkMode.placeRefused` / `placeCanFireRefused` give them. */
  function wired(body: { now: Body }) {
    return {
      placeRefused: () => placeActionRefused(body.now.walker, body.now.moves, body.now.alive),
      // Read through the module so the red run (before the query existed) failed on the message, not on the import.
      placeCanFireRefused: () => (placeGate as { placeCanFireRefused?: CanFireQuery })
        .placeCanFireRefused?.(body.now.walker, body.now.moves, body.now.alive) ?? false,
    };
  }
  function seal(body: { now: Body }, down: 0 | 4) {
    const map = world([floorPoly(-2000, -2000, 2000, 2000, 50)], 500, -2000, 8);
    const g = new GrenadeThrower({
      grid: () => map, snapshot: () => snap(), view: () => 'third', handPoint: () => [102, 62, 192],
      aim: () => ({ eye: [100, 62, 200], far: [400, 62, 200] }), actors: () => [], ...wired(body),
    });
    g.setRecords([CLAYMORE, PMN]);
    g.setKit(['Claymore', 'Claymore', 'PMN Mine']);
    const placed: string[] = [], messages: string[] = [], starts: string[] = [];
    g.on('place', (e) => placed.push(e.item));
    g.on('refuse', (r) => messages.push(r.text));
    g.on('throwStart', (e) => starts.push(e.anim.clip));
    const run = (seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) g.update(1 / 60); };
    for (let i = 0; i < down; i++) { g.select('Claymore'); g.pull(); run(3); }
    expect(g.stats().placed).toBe(down);
    expect(messages).toEqual([]);
    placed.length = 0; starts.length = 0;
    return { g, placed, messages, starts, run };
  }
  /** Presses `item` with the body `make` lays, `down` claymores already down; what came of it. */
  function press(down: 0 | 4, item: 'Claymore' | 'PMN Mine', make: () => Body) {
    const body = { now: open() };
    const s = seal(body, down);
    body.now = make();
    s.g.select(item);
    const before = s.g.stats().left;
    s.g.pull();
    const placing = s.g.stats().placing, clock = s.g.placingClock(), starts = [...s.starts];
    s.run(2);
    return { placing, clock, starts, messages: s.messages, placed: s.placed, spent: before - s.g.stats().left };
  }
  /** The real ladder (`ladderWorld`): the walker and traversal at Stand -> Ladder (`ladderMount`) or on the rungs (`ladder`). */
  function onLadder(until: 'ladderMount' | 'ladder'): Body {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 0, 20); w.state.yaw = 0;
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== until; i++) w.tick(FORWARD);
    expect(t.state().kind).toBe(until);
    // The fold 1 review's F4: Stand -> Ladder is the climb-clip route under the 'ladder' label -- the clip CanFire's six
    // climb actions hold (D4:L503737-503742), not only the ladder's kind.
    if (until === 'ladderMount') expect(t.state().clip).toBe('seal_stand2ladder');
    return { walker: w, moves: t, alive: true };
  }

  // CanFire refuses each (its climb actions, or its posture test on the state the port's move runs in); the label is what
  // `placeActionRefused` answers first, its order kept for its other callers (`MoverSim`, the mount offer).
  const CANFIRE: readonly [string, () => Body, PlaceGateRefusal][] = [
    ['Stand -> Ladder on the real ladder (seal_stand2ladder: a climb action AND a ladder clip)', () => onLadder('ladderMount'), 'ladder'],
    ['the rungs on the real ladder (kind ladder, state 5)', () => onLadder('ladder'), 'ladder'],
    ...(['ladderMount', 'ladderMountTop', 'ladder', 'ladderOffTop', 'ladderOffBottom', 'ladderSlide', 'ladderSlideLand'] as const)
      .map((k): [string, () => Body, PlaceGateRefusal] => [`the ladder by kind (${k}, state 5)`, () => at(k), 'ladder']),
    ["dead (the port's death, state 8)", () => ({ ...open(), alive: false }), 'dead'],
    ['mid-climb (seal_climb_over)', () => at('climb', 'seal_climb_over'), 'climb'],
    ['in the hang (state 4)', () => at('hang', 'seal_hang'), 'posture'],
  ];
  for (const [what, make, label] of CANFIRE) {
    it(`the real gate under ${what}: the prelude still answers '${label}'`, () => {
      const b = make();
      expect(placeActionRefused(b.walker, b.moves, b.alive)).toBe(label);
    });
    for (const item of ['Claymore', 'PMN Mine'] as const) {
      for (const down of [4, 0] as const) {
        it(`${down} claymores down and ${item} pressed, ${what}: refused, with NO message`, () => {
          const r = press(down, item, make);
          expect(r.placing).toBe(false);
          expect(r.clock).toBeNull();
          expect(r.starts).toEqual([]);
          expect(r.messages).toEqual([]);
          expect(r.placed).toEqual([]);
          expect(r.spent).toBe(0);
        });
      }
    }
  }

  // LEFT UNREAD (fold 1; research 218 / 101): the "180" (`seal_180`) -- the port's NOFIRE_STATE_READING carries it for the
  // ladder's turn, but the state the turn writes is not read per move -- so CanFire is not asked of it: four down, the
  // 180 tells the count's message, as before the fold. Pinned as the current behaviour, not as r0004's.
  it("four claymores down and the '180' (UNREAD for CanFire): the count's message, as now", () => {
    const r = press(4, 'Claymore', () => at('turn180', 'seal_180'));
    expect(r.placing).toBe(false);
    expect(r.messages).toEqual([CLAYMORE_RULES.maxPlacedMessage]);
    expect(r.placed).toEqual([]);
  });

  // The fold 1 review's F3, pinned as the CURRENT behaviour, not as r0004's: the fall, the landing and the dive are the
  // prelude's (CanStartAction, which the page asks after the count), not CanFire's as the port has it read -- the state
  // (`+0x174`) each writes is UNREAD at r0004 (`NOFIRE_STATE_READING` leaves the dive to its clip and names neither the
  // fall nor the landing), so CanFire's posture test (D4:L503680) is not asked of them: four down, each keeps the count's
  // message, and the placing is still refused (no push, no charge).
  const PRELUDE_ONLY: readonly [string, () => Body][] = [
    ['Fall forward', () => ({ ...open(), walker: { action: { name: 'fallForward' } } })],
    ['Fall backwards', () => ({ ...open(), walker: { action: { name: 'fallBackwards' } } })],
    ['Land forward (landDeath)', () => ({ ...open(), walker: { action: { name: 'landDeath' } } })],
    ['Land backwards', () => ({ ...open(), walker: { action: { name: 'landBackwards' } } })],
    ['the dive (seal_dive2prone)', () => at('dive', 'seal_dive2prone')],
  ];
  for (const [what, make] of PRELUDE_ONLY) {
    for (const item of ['Claymore', 'PMN Mine'] as const) {
      it(`four claymores down and ${item} pressed under ${what} (UNREAD for CanFire): the count's message, as now`, () => {
        const r = press(4, item, make);
        expect(r.placing).toBe(false);
        expect(r.clock).toBeNull();
        expect(r.messages).toEqual([CLAYMORE_RULES.maxPlacedMessage]);
        expect(r.placed).toEqual([]);
        expect(r.spent).toBe(0);
      });
    }
  }

  // The fold 1 review's F4, its second half: a 'ladder' label reached by the clip ALONE (a `LADDER_RELOAD_CLIPS` clip under
  // a non-ladder kind; UNREAD for CanFire, research 218 / 101) is not a body the port's walker lays: `Traversal` plays
  // the ladder's clips only under its ladder kinds (`traversal.ts` `run('ladderMount' | 'ladderMountTop' | 'ladderOffTop'
  // | 'ladderOffBottom' | 'ladderSlide' | 'ladderSlideLand', ...)`, the rungs' clip only under 'ladder'), and `seal_180`
  // under 'turn180', where the prelude answers '180' first. So no case of it is added; this sweep of a real climb pins it.
  it('a real climb never lays a ladder clip under a non-ladder kind (no clip-only ladder body to case)', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 0, 20); w.state.yaw = 0;
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    const kinds = new Set<string>(), strays: string[] = [];
    for (let i = 0; i < 900; i++) {
      w.tick(FORWARD);
      const st = t.state();
      kinds.add(st.kind);
      if (st.clip !== null && LADDER_RELOAD_CLIPS.has(st.clip) && !st.kind.startsWith('ladder') && st.kind !== 'turn180') {
        strays.push(`${st.kind}/${st.clip}`);
      }
    }
    expect(kinds.has('ladderMount')).toBe(true);
    expect(kinds.has('ladder')).toBe(true);
    expect(strays).toEqual([]);
  });

  it("four claymores down and nothing else refusing: the count's message, as before", () => {
    const r = press(4, 'Claymore', open);
    expect(r.placing).toBe(false);
    expect(r.messages).toEqual([CLAYMORE_RULES.maxPlacedMessage]);
  });

  it('none down and nothing refusing: placed, through the same wiring', () => {
    const r = press(0, 'Claymore', open);
    expect(r.placing).toBe(true);
    expect(r.placed).toEqual(['Claymore']);
  });

  // Every placing refused before the fold is refused after it, the count NOT masking it (Codex 2): each of the gate's
  // answers, both items, none down and four down, injected as the prelude's label ALONE (no CanFire answer, so the later
  // CanStartAction test is what refuses), then through the real gate.
  for (const why of ['dead', 'fall', 'landing', '180', 'ladder', 'dive', 'climb', 'posture'] as const) {
    for (const item of ['Claymore', 'PMN Mine'] as const) {
      for (const down of [0, 4] as const) {
        it(`${down} down, ${item} under the label '${why}' alone: still refused (no push, no timer, no charge)`, () => {
          const map = world([floorPoly(-2000, -2000, 2000, 2000, 50)], 500, -2000, 8);
          let label: PlaceGateRefusal | null = null;
          const g = new GrenadeThrower({
            grid: () => map, snapshot: () => snap(), view: () => 'third', handPoint: () => [102, 62, 192],
            aim: () => ({ eye: [100, 62, 200], far: [400, 62, 200] }), actors: () => [], placeRefused: () => label,
          });
          g.setRecords([CLAYMORE, PMN]);
          g.setKit(['Claymore', 'Claymore', 'PMN Mine']);
          const placed: string[] = [], starts: string[] = [];
          g.on('place', (e) => placed.push(e.item));
          g.on('throwStart', (e) => starts.push(e.anim.clip));
          const run = (seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) g.update(1 / 60); };
          for (let i = 0; i < down; i++) { g.select('Claymore'); g.pull(); run(3); }
          expect(g.stats().placed).toBe(down);
          placed.length = 0; starts.length = 0;
          label = why;
          g.select(item);
          const before = g.stats().left;
          g.pull();
          expect(g.stats().placing).toBe(false);
          expect(g.placingClock()).toBeNull();
          expect(starts).toEqual([]);
          run(2);
          expect(placed).toEqual([]);
          expect(g.stats().left).toBe(before);
        });
      }
    }
  }
  const REAL: readonly [string, () => Body][] = [
    ...CANFIRE.map(([w, m]): [string, () => Body] => [w, m]),
    ['falling', () => ({ ...open(), walker: { action: { name: 'fallForward' } } })],
    ['landing', () => ({ ...open(), walker: { action: { name: 'landBackwards' } } })],
    ['the 180', () => at('turn180', 'seal_180')],
    ['the dive', () => at('dive', 'seal_dive2prone')],
  ];
  for (const [what, make] of REAL) {
    for (const down of [0, 4] as const) {
      it(`${down} down, PMN Mine, the real gate under ${what}: still refused`, () => {
        const r = press(down, 'PMN Mine', make);
        expect(r.placing).toBe(false);
        expect(r.clock).toBeNull();
        expect(r.placed).toEqual([]);
        expect(r.spent).toBe(0);
      });
    }
  }
});

describe('placeActionRefused: the prelude, case by case (D:L469320-469335)', () => {
  const mover = (name: string | null) => ({ action: name === null ? null : { name } });
  const moves = (kind: string, clip: string | null = null) => ({ state: () => ({ kind, clip }) });
  it('reads each case, and nothing else', () => {
    expect(placeActionRefused(mover(null), null, false)).toBe('dead');
    expect(placeActionRefused(mover('fallForward'), null)).toBe('fall');
    expect(placeActionRefused(mover('fallBackwards'), null)).toBe('fall');
    expect(placeActionRefused(mover('landDeath'), null)).toBe('landing');
    expect(placeActionRefused(mover('landBackwards'), null)).toBe('landing');
    expect(placeActionRefused(mover(null), moves('turn180', 'seal_180'))).toBe('180');
    for (const k of ['ladderMount', 'ladderMountTop', 'ladder', 'ladderOffTop', 'ladderOffBottom', 'ladderSlide', 'ladderSlideLand']) {
      expect(placeActionRefused(mover(null), moves(k)), k).toBe('ladder');
    }
    expect(placeActionRefused(mover(null), moves('dive'))).toBe('dive');
    // not in the prelude: a get-up, a hit, a landing of a jump, a climb, a hang
    for (const a of ['getUp', 'getUpBackwards', 'hit', 'land', 'landHard', 'proneCover']) expect(placeActionRefused(mover(a), null), a).toBeNull();
    for (const k of ['none', 'climb']) expect(placeActionRefused(mover(null), moves(k)), k).toBeNull();
    // LATER 1742's review F1: not the prelude's, but CanFire's posture test refuses the hang's state 4 (`placeCanFireClimb.test.ts`).
    for (const k of ['hang', 'hangUp', 'hangDown']) expect(placeActionRefused(mover(null), moves(k)), k).toBe('posture');
  });
});

// traversal.test.ts's `ladderWorld`.
function ladderWorld(): { grid: Grid; polys: WorldPoly[] } {
  const polys = [
    floorPoly(-100, 0, 100, 100, 0),
    floorPoly(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  return { grid: world(polys), polys };
}
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const cmd = (seq: number, buttons = 0): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons, stance: 0, weapon: 0 });

describe("the room's mover asks the same gate at the hold's command (MoverSim): no Place claymore on the ladder", () => {
  it('a claymore hold code on the rungs lays no hold; on the floor it lays one', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 0, 20); w.state.yaw = 0; 
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== 'ladder'; i++) w.tick(FORWARD);
    expect(t.state().kind).toBe('ladder');
    const sim = new MoverSim(w, t);
    const starts = w.holdStarts;
    sim.apply(cmd(1, holdBits('seal_place_claymore')));
    expect(w.holdStarts).toBe(starts);                       // refused: 'ladder'
    expect(sim.placeRefusals).toBe(1);
    const f = new Walker(world([floorPoly(-100, -100, 100, 100, 0)]));
    f.place(0, 0, 0);
    const open = new MoverSim(f, null);
    for (let i = 0; i < 5; i++) open.apply(cmd(i + 1));
    const s0 = f.holdStarts;
    open.apply(cmd(9, holdBits('seal_place_claymore')));
    expect(f.holdStarts).toBe(s0 + 1);
    expect(open.placeRefusals).toBe(0);
  });

  it("the bomb's plant (pass 'before', the same clip) is not asked: it is not the kit's fire", () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 0, 20); w.state.yaw = 0; 
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== 'ladder'; i++) w.tick(FORWARD);
    const sim = new MoverSim(w, t);
    sim.holdPass = () => 'before';
    sim.apply(cmd(1, holdBits('seal_place_claymore')));
    expect(sim.placeRefusals).toBe(0);
  });
});

/**
 * The fold 1 review's F2 (a source-text pin): `GrenadeSource.placeCanFireRefused` absent answers false, so a source that
 * wires `placeRefused` alone would tell the count's message under a body CanFire refuses (mid-climb, the hang), where
 * r0004 says nothing (`grenadeCore.ts`'s doc of the member). Every viewer source that wires or defines `placeRefused`
 * wires or defines `placeCanFireRefused` as many times, and the three known sources each do.
 */
describe('every GrenadeSource that wires placeRefused also wires placeCanFireRefused (LATER 1862 fold 1, F2)', () => {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
  // A property wired (`name: (`) or a member defined (`name(): ` / `name?(): `); a `Pick<>` key or a call is neither.
  const wires = (text: string, name: string): number =>
    (text.match(new RegExp(`\\b${name}\\s*(?::\\s*\\(|\\??\\s*\\(\\)\\s*:)`, 'g')) ?? []).length;
  const all = files(src).map((f) => ({ f: relative(src, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));

  it('the three known sources each wire both', () => {
    for (const known of ['walk.ts', 'matchThrow.ts', 'xboxPrototype/walkingGrenades.ts']) {
      const hit = all.find((x) => x.f === known);
      expect(hit, known).toBeDefined();
      expect(wires(hit!.text, 'placeRefused'), known).toBeGreaterThan(0);
      expect(wires(hit!.text, 'placeCanFireRefused'), known).toBe(wires(hit!.text, 'placeRefused'));
    }
  });

  it('no viewer source wires placeRefused without placeCanFireRefused', () => {
    const unpaired = all.filter((x) => wires(x.text, 'placeRefused') !== wires(x.text, 'placeCanFireRefused'))
      .map((x) => `${x.f}: ${wires(x.text, 'placeRefused')} vs ${wires(x.text, 'placeCanFireRefused')}`);
    expect(unpaired).toEqual([]);
  });
});
