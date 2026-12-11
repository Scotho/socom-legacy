import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import {
  actorToWorldPoint, GAME_FRAME_DT, gridCast, launchGrenade, M67, ROOM_START_TIE_RENDER_GRID_ADAPTATION, stepGrenade, throwAnim, throwAnimKey,
  type Grid, type HullCast, type ThrowStance, type V3,
} from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { GrenadeThrower, type GrenadeSource } from '../src/grenade';
import { launchOf } from '../src/grenadeCore';
import { loadMap } from '../src/loadMap';
import { groundGrid, Walker } from '../src/mover';
import * as startLine from '../src/net/startLine';
import type { StartBody } from '../src/net/startLine';
import { handOpenClear, throwClear } from '../src/throwCommit';
import type { PlaySnapshot } from '../src/walk';

/**
 * DG-JAIL-DOORWAY (`DG_JAIL_DOORWAY_OWNERS_ADAPTATION`, `../src/net/startLine`; an intentional divergence approved by the
 * owner (OT.R170), on a player's report of 2026-11-28: "desert glory where you can lean in the c4 wall and throw nades ...
 * its been a glitch since og s2"; and, of the port, "looking into the corner still allow it"). Desert Glory's jail is
 * shut by its C4 wall (`access1`, research 175 section 5.1) and the walls beside it, each a HOLLOW pair of faces wound
 * outward: the C4 wall 6 u apart (z 1257 and 1263), the jail's front wall left of it 3 u (z 1257 and 1260), the
 * partition that meets them 3 u (x 1620 and 1623). A hand throw's release point is the clip's hand, up to 10.5 u out from
 * the body (`THROW_ANIMS`, research 85), and the release clearance, the hand-open cast and the grenade's flight each
 * start at the hand and meet a hull face from its front only (research 256 section 5.3; research 85 section 5.1): a body
 * pressed to one of these walls puts the hand inside it, behind every face, and the grenade leaves by the far one.
 *
 * Measured here on the MP6 fixture's own polygons, with the port's own mover, clearance, hand-open cast and flight -- a
 * unit run; no browser, no capture of the original. The rule under test (`throwStartWalled`) is asked only where the
 * page's own checks let the throw go, as `GrenadeThrower.letGo` and the room's `throwGrenade` ask it.
 */

const FIXTURE_ROOT = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP6_ZDB = fixture('RUN/MP6.ZDB');
/** The rule, read by its name so this file runs against a tree without it (its RED): absent, nothing is refused. */
const walled = (grid: Grid, body: StartBody, to: V3): boolean =>
  (startLine as unknown as { throwStartWalled?: (g: Grid, b: StartBody, t: readonly number[]) => boolean }).throwStartWalled?.(grid, body, to) ?? false;

/**
 * The C4 wall's state on a grid, as the round has it: `intact`, its rubble (`access1/whats_left`) off; `blown`, the wall
 * (`access1/good_parts`) off and the rubble on. The fixture's graph holds both on (the map's zAnim start state is the
 * world's to apply, `../src/worldState`), and the hull's queries pass an owner by its node's active bit (`modelGate`).
 */
function setWall(grid: Grid, state: 'intact' | 'blown'): void {
  for (const o of grid.objects) {
    if (o.kind !== 'collision' || o.owner.flags === undefined) continue;
    const rubble = o.owner.path.startsWith('worldmodel/access1/whats_left'), wall = o.owner.path.startsWith('worldmodel/access1/good_parts');
    if (!rubble && !wall) continue;
    const on = state === 'intact' ? wall : rubble;
    o.owner.flags = on ? (o.owner.flags | 1) >>> 0 : (o.owner.flags & ~1) >>> 0;
  }
}

/** The jail's front wall line (z 1257-1263): north of it the C4 room and the yard, south of it the jail's two rooms. */
const jailSide = (z: number): 'jail' | 'outside' | 'wall' => (z < 1257 ? 'jail' : z > 1263 ? 'outside' : 'wall');
/** Where bodies start: open floor, clear of every wall (the C4 room, the yard left of the partition, the jail's rooms). */
const STARTS: readonly { x: number; z: number; face: number }[] = [
  ...[1632, 1642, 1652].map((x) => ({ x, z: 1292, face: 0 })),
  ...[1594, 1606].map((x) => ({ x, z: 1292, face: 0 })),
  ...[1594, 1606].map((x) => ({ x, z: 1230, face: 180 })),
  ...[1634, 1644, 1654, 1672].map((x) => ({ x, z: 1230, face: 180 })),
];
const KINDS: readonly { label: string; stance: 'stand' | 'crouch'; peek: -1 | 0 | 1; power: number }[] = [
  { label: 'standing toss', stance: 'stand', peek: 0, power: 0.3 },
  { label: 'standing throw', stance: 'stand', peek: 0, power: 0.895 },
  { label: 'right-lean toss', stance: 'stand', peek: 1, power: 0.5 },
  { label: 'left-lean toss', stance: 'stand', peek: -1, power: 0.5 },
  { label: 'crouched throw', stance: 'crouch', peek: 0, power: 0.895 },
];
const AIM_SIN = 0.229;                                           // a standing rest aim the capture logged (research 256 section 5.3)

/** The spots a body with a hand grenade up comes to rest at near the doorway, walked and strafed in from open floor. */
function reachable(grid: Grid, stance: 'stand' | 'crouch'): V3[] {
  const spots: V3[] = [];
  const keep = (w: Walker): void => {
    const p: V3 = [w.state.x, w.state.y, w.state.z];
    if (p[0] < 1586 || p[0] > 1700 || p[2] < 1238 || p[2] > 1282 || Math.abs(p[1] - 50) > 1) return;
    if (!spots.some((q) => Math.hypot(q[0] - p[0], q[2] - p[2]) < 1)) spots.push(p);
  };
  const tick = (w: Walker, n: number, forward: number, right: number): void => { for (let i = 0; i < n; i++) w.tick({ forward, right, boost: false }); };
  for (const s of STARTS) for (const off of [0, 30, -30, 60, -60]) for (const side of [0, 1, -1]) {
    const w = new Walker(grid);
    w.handGrenadeUp = () => true;                                // no weapon-line push with a hand grenade up (LATER 1578)
    if (!w.place(s.x, 51, s.z)) continue;
    w.settle();
    if (stance === 'crouch') w.stance = 'crouch';
    w.state.yaw = s.face + off;
    tick(w, 260, 1, 0);                                          // into the wall
    keep(w);
    if (side !== 0) {
      w.state.yaw = s.face + 90 * side;                          // a shoulder to the wall, pressed into it sideways
      tick(w, 90, 0, side);
      keep(w);
      w.state.yaw = s.face;
      tick(w, 120, 0.3, side);                                   // and along it, into the corner
      keep(w);
    }
    tick(w, 20, 0, 0);
    keep(w);
  }
  return spots;
}

/**
 * The stretch of the jail's front wall counted (the rule's box in x and y, less its first 6 u): a crossing elsewhere is a
 * door's, not a wall's. The wall begins at x 1604, the hostage door's jamb, with no face closing its end -- and this
 * file's bodies walk that doorway as if its door stood open (no door set here) -- so a lean from the doorway reaches
 * round the jamb into the wall's open end (three left-lean tosses, passing at x 1605-1608). That is a corner lean at an
 * open door, the door's business; the rule neither refuses it nor is measured on it.
 */
const WALL_X: readonly [number, number] = [1610, 1684], WALL_Y: readonly [number, number] = [50, 87.5];

interface Through { label: string; feet: V3; yaw: number; hand: 'posed' | 'table'; from: V3; rest: V3; at: V3 }

/** Every throw the page's own checks let go from `spots`, flown: those that end across the jail's front wall. */
function sweep(grid: Grid, cast: HullCast, spots: readonly V3[], stance: 'stand' | 'crouch', rule: boolean): { tried: number; letGo: number; through: Through[] } {
  const through: Through[] = [];
  let tried = 0, letGo = 0;
  for (const feet of spots) for (let yaw = 0; yaw < 360; yaw += 15) for (const k of KINDS) {
    if (k.stance !== stance) continue;
    tried++;
    const snap = { feet, yaw, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: stance === 'crouch', stance, peek: k.peek, landing: null, jumps: 0 } as unknown as PlaySnapshot;
    const state: ThrowStance = k.peek > 0 ? 'peek-right' : k.peek < 0 ? 'peek-left' : stance;
    const anim = throwAnim(k.power, AIM_SIN, state);
    if (!throwClear(grid, snap, k.power, AIM_SIN) || !handOpenClear(grid, snap, k.power, AIM_SIN)) continue;
    const key = throwAnimKey(anim);
    const posed = key ? ROOM_START_TIE_RENDER_GRID_ADAPTATION[key]?.[1] : undefined;
    const hands: ['posed' | 'table', V3 | null][] = [['table', null], ...(posed ? [['posed', actorToWorldPoint(feet, yaw, posed)] as ['posed', V3]] : [])];
    for (const [hand, at] of hands) {
      const { from, velocity } = launchOf(snap, k.power, AIM_SIN, state, anim, at);
      const body: StartBody = { feet, yaw, posture: stance, moveRoot: null, peek: k.peek, groundNormalY: 1 } as StartBody;
      if (rule && walled(grid, body, from)) continue;
      letGo++;
      // Flown: where the grenade first passes the wall's mid-plane (z 1260), if it does -- a start already past it counts there.
      const g = launchGrenade([...from], [...velocity], M67);
      const home = jailSide(feet[2]);
      let cross: V3 | null = home !== 'wall' && jailSide(from[2]) !== 'wall' && jailSide(from[2]) !== home ? [...from] as V3 : null;
      // (The strip of floor under the C4 wall is its rubble's: intact, a grenade spent inside the wall drops out of the world. Flown no further.)
      for (let i = 0; i < 60 * 9 && g.pos[1] > 20; i++) {
        const z0 = g.pos[2], p0: V3 = [...g.pos] as V3;
        stepGrenade(g, GAME_FRAME_DT, cast);
        if (cross === null && (z0 - 1260) * (g.pos[2] - 1260) < 0) { const t = (1260 - z0) / (g.pos[2] - z0); cross = [p0[0] + (g.pos[0] - p0[0]) * t, p0[1] + (g.pos[1] - p0[1]) * t, 1260]; }
      }
      const rest = g.pos[1] > 20 ? jailSide(g.pos[2]) : 'wall';
      // Across: it rests on the other side of the jail's front wall, having passed the wall where the wall stands.
      if (home !== 'wall' && rest !== 'wall' && rest !== home && cross !== null && cross[0] >= WALL_X[0] && cross[0] <= WALL_X[1] && cross[1] >= WALL_Y[0] && cross[1] <= WALL_Y[1]) {
        through.push({ label: k.label, feet, yaw, hand, from: [...from] as V3, rest: [...g.pos] as V3, at: cross });
      }
    }
  }
  return { tried, letGo, through };
}

const show = (t: Through): string =>
  `${t.label}, ${t.hand} hand, feet (${t.feet[0].toFixed(1)}, ${t.feet[2].toFixed(1)}) yaw ${t.yaw}: from (${t.from.map((v) => v.toFixed(1)).join(', ')}) passes the wall at x ${t.at[0].toFixed(1)} y ${t.at[1].toFixed(1)}, rests (${t.rest.map((v) => v.toFixed(1)).join(', ')})`;

describe.skipIf(!MP6_ZDB)(`DG-JAIL-DOORWAY: no hand grenade is released through Desert Glory's intact C4 wall or the walls beside it${MP6_ZDB ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let loaded: { grid: Grid; cast: HullCast } | undefined;
  const map = async (): Promise<{ grid: Grid; cast: HullCast }> => {
    if (loaded) return loaded;
    const m = await loadMap(new FsAssetSource(FIXTURE_ROOT), 'RUN/MP6.ZDB');
    const grid = groundGrid(m.ground!);
    setWall(grid, 'intact');
    return (loaded = { grid, cast: gridCast(grid, (m as { defaultMaterial?: string }).defaultMaterial ?? '') });
  };

  it('the premise: under the throw\'s own checks alone, bodies pressed to these walls throw into and out of the jail', async () => {
    const { grid, cast } = await map();
    const spots = reachable(grid, 'stand');
    expect(spots.length, 'spots a body reaches near the doorway').toBeGreaterThan(20);
    const bare = sweep(grid, cast, spots, 'stand', false);
    const by = (label: string, hand: string): number => bare.through.filter((t) => t.label === label && t.hand === hand).length;
    const off = spots.filter((p) => p[0] > 1626 && p[0] < 1658).map((p) => (p[2] > 1260 ? p[2] - 1263 : 1257 - p[2]));
    console.log([
      `DG-JAIL-DOORWAY premise: ${spots.length} standing spots, ${bare.tried} poses, ${bare.letGo} throws let go, ${bare.through.length} across the jail's front wall`,
      `  stand-off from the C4 wall's faces at the ${off.length} spots before it: ${Math.min(...off).toFixed(2)} to ${Math.max(...off).toFixed(2)} u`,
      ...KINDS.filter((k) => k.stance === 'stand').map((k) => `  ${k.label}: ${by(k.label, 'posed')} from the posed hand, ${by(k.label, 'table')} from the table point`),
      `  e.g. ${bare.through.slice(0, 3).map(show).join('\n       ')}`,
    ].join('\n'));
    expect(bare.through.length, 'throws across the wall with no rule: the glitch').toBeGreaterThan(0);
    // The control: from open floor, hands clear of every wall, nothing crosses (no door or gap lets a grenade by).
    const open = sweep(grid, cast, STARTS.map((s): V3 => [s.x, 50, s.z]), 'stand', false);
    expect(open.letGo, 'the open-floor throws fly').toBeGreaterThan(100);
    expect(open.through.map(show), 'from open floor nothing crosses').toEqual([]);
  }, 180_000);

  it('with the rule, no throw from a reachable spot ends across the wall -- standing and leaning', async () => {
    const { grid, cast } = await map();
    const spots = reachable(grid, 'stand');
    const ruled = sweep(grid, cast, spots, 'stand', true);
    expect(ruled.through.map(show)).toEqual([]);
    expect(ruled.letGo, 'and it is no blanket refusal: throws still leave from these spots').toBeGreaterThan(spots.length);
  }, 180_000);

  it('with the rule, none crouched either', async () => {
    const { grid, cast } = await map();
    const spots = reachable(grid, 'crouch');
    expect(spots.length).toBeGreaterThan(20);
    const bare = sweep(grid, cast, spots, 'crouch', false);
    console.log(`DG-JAIL-DOORWAY premise, crouched: ${spots.length} spots, ${bare.letGo} throws let go, ${bare.through.length} across the jail's front wall`);
    expect(sweep(grid, cast, spots, 'crouch', true).through.map(show)).toEqual([]);
  }, 180_000);

  /**
   * The page's own thrower (`GrenadeThrower`) on the fixture: an M67 taken up, the button held `hold` frames and let go at
   * `feet` facing `yaw`, leaning by `peek`; `body` false leaves the source without `startBody` (a page that gives none).
   */
  const pageThrow = async (feet: V3, yaw: number, o: { peek?: -1 | 0 | 1; hold: number; body?: boolean }) => {
    const { grid } = await map();
    const peek = o.peek ?? 0;
    // A lean is tossed only with its lean clip up (`GrenadeThrower.stance`: `GetThrowAnim`'s state 3 with the clip, research 85 section 8).
    const snap = { feet: [...feet], yaw, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', peek, leanClip: peek !== 0, landing: null, jumps: 0 } as unknown as PlaySnapshot;
    const source: GrenadeSource = {
      grid: () => grid, snapshot: () => snap, view: () => 'third',
      ...(o.body === false ? {} : { startBody: (): StartBody => ({ feet: [...feet] as V3, yaw, posture: 'stand', moveRoot: null, peek, groundNormalY: 1 } as StartBody) }),
    };
    const g = new GrenadeThrower(source);
    const clips: string[] = [];
    g.on('throwStart', (e) => clips.push(e.anim.clip));
    g.select('M67');
    const left = (): number => g.stats().leftByItem.M67 ?? 0;
    const before = left();
    g.pull();
    for (let i = 0; i < o.hold; i++) g.update(1 / 60);
    g.release();
    for (let i = 0; i < 150; i++) g.update(1 / 60);
    return { clip: clips[0] ?? null, thrown: g.stats().lastThrow !== null, spent: before - left(), abort: g.diag().lastAbort?.path ?? null };
  };
  /** Two of the sweep's spots: where a body walking straight in comes to rest, and one pressed in sideways (5.8 u off the wall). */
  const AT_WALL: V3 = [1632, 50, 1270.4], PRESSED: V3 = [1632, 50, 1268.8];

  it("the page's thrower, pressed to the C4 wall: the toss's clip plays and the hand opens on nothing -- no grenade, none spent, the item still up", async () => {
    for (const c of [
      { name: 'a standing toss, square to the wall', feet: AT_WALL, yaw: 0, peek: 0 as const, clip: 'seal_tossgrenade' },
      { name: 'a right-lean toss, turned 15 left of it', feet: PRESSED, yaw: 15, peek: 1 as const, clip: 'seal_toss_rlean' },
    ]) {
      const r = await pageThrow(c.feet, c.yaw, { peek: c.peek, hold: 14 });
      expect([c.name, r.clip, r.thrown, r.spent, r.abort]).toEqual([c.name, c.clip, false, 0, 'walled']);
    }
  }, 60_000);

  it("the page's thrower, 49 u back in the open (past the clearance's 25 u reach of the wall): the same tosses fly; and a page that names no body is asked nothing", async () => {
    const OPEN: V3 = [1632, 50, 1312];
    for (const c of [{ yaw: 0, peek: 0 as const }, { yaw: 30, peek: 1 as const }]) {
      const r = await pageThrow(OPEN, c.yaw, { peek: c.peek, hold: 14 });
      expect([c, r.thrown, r.spent, r.abort]).toEqual([c, true, 1, null]);
    }
    const bare = await pageThrow(AT_WALL, 0, { hold: 14, body: false });
    expect([bare.thrown, bare.abort], 'no `startBody`: the page\'s check is skipped, the room\'s still stands').toEqual([true, null]);
  }, 60_000);

  it('the wall blown (its owner off the model gate, the rubble on): a hand through the open doorway is no wall\'s -- and it is one again intact', async () => {
    const { grid } = await map();
    const body: StartBody = { feet: [1641, 50, 1269], yaw: 0, posture: 'stand', moveRoot: null, peek: 0, groundNormalY: 1 } as StartBody;
    const hand: V3 = [1641, 64, 1259];
    expect(walled(grid, body, hand), 'intact').toBe(true);
    try {
      setWall(grid, 'blown');
      expect(walled(grid, body, hand), 'blown: the doorway is open').toBe(false);
    } finally { setWall(grid, 'intact'); }
    expect(walled(grid, body, hand), 'intact again').toBe(true);
  }, 60_000);

  it('the rule is this doorway\'s alone: the same hand in the same wall 60 u along the jail, or from open floor, is not asked', async () => {
    const { grid } = await map();
    const body = (feet: V3, yaw: number): StartBody => ({ feet, yaw, posture: 'stand', moveRoot: null, peek: 0, groundNormalY: 1 } as StartBody);
    // In the box: the middle of the C4 wall, a hand 4 u past its near face (inside the slab).
    expect(walled(grid, body([1641, 50, 1269], 0), [1641, 64, 1259]), 'a hand inside the C4 wall').toBe(true);
    // The jail's front wall well right of the doorway (x 1720: `di_jail_3` z 1257 still stands there), outside the box.
    expect(walled(grid, body([1720, 50, 1250], 180), [1720, 64, 1260]), 'the same wall line 60 u along: not this rule\'s').toBe(false);
    // Open floor in the C4 room: nothing between the body and its hand.
    expect(walled(grid, body([1641, 50, 1292], 0), [1644, 64, 1282]), 'a hand in the open').toBe(false);
  }, 60_000);
});
