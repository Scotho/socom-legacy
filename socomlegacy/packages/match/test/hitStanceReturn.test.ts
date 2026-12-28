// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { groundGrid, packGround, readMotionTable, encodeCommands, PROTOCOL_VERSION, type ServerEvent, type SimClips, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, SpawnSlot, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../../viewer/src/camera';
import { ACTION_SECONDS, type Stance, type TraversalHooks, type Walker } from '../../viewer/src/mover';
import { flinchPose } from '../../viewer/src/motionPose';
import type { PlayClips } from '../../viewer/src/play';
import { FLINCH_CLIPS } from '../../viewer/src/net/deaths';
import { flinchCutWindow } from '../../viewer/src/net/flinchReload';
import { applyKnock, type Knock } from '../../viewer/src/net/blast';
import { TICK, WalkMode } from '../../viewer/src/walk';
import { Traversal } from '../../viewer/src/traversal';
import { groundPolygons } from '../../viewer/src/mover';
import { GATE_MOTION_RECORDS } from '../../viewer/test/helpers/gateTable';
import { Room } from '../src/room';

/**
 * HS-064 part 4 (research 179 s11.6; reading, pending review): a hit that costs health and does not kill writes the
 * wanted stance (`actor+0x374`) from the flinch's own row, before the flinch is asked for and whether or not it is taken
 * -- `FUN_005ab040` D4:L502395-502448 calls `FUN_005a5d20` (D4:L499734-499850, the write D4:L499802-499804) ahead of
 * `FUN_005a8200`. In the first half of a stance change that row is the stance being left; from the half on, the new one.
 * No gate on the clip that plays. The flinch taken ends the change's clip (D4:L501055, L501078); the return then goes
 * through the ordinary gate once the flinch is over. A blast (cause 4) and a fall (cause 7) write nothing (D4:L502441).
 *
 * The page's real `WalkMode` drives one seat of a real `Room`, a command a frame; it hears the room's events `late`
 * commands on. Unit-test evidence only: stand-in flinch clips, a flat floor.
 */
const CLIPS: SimClips = {
  clips: FLINCH_CLIPS.map((name) => ({ name, frameCount: 25 }) as unknown as SimClips['clips'][number]),
  table: readMotionTable(GATE_MOTION_RECORDS), roots: new Map(),
};
const PLAY: PlayClips = { clips: CLIPS.clips as unknown as PlayClips['clips'], table: [...CLIPS.table!.entries()] };
const PARAMS = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]) };
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const ground = () => packGround(PARAMS, [FLOOR], OWNERS);
function map(): SimMap {
  const g = ground();
  const slot = (side: 0 | 1, x: number): SpawnSlot => ({ side, index: 0, position: [x, 0, 0], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 } });
  return { stem: 'MP99', name: 'FLAT', ground: g, grid: groundGrid(g), spawns: null, slots: [slot(0, -400), slot(1, 400)], respawns: [], notes: [] };
}

type Seat = NonNullable<ReturnType<Room['player']>>;
interface Internals {
  flinch(p: unknown, part: number, was: number): void;
  flinchRefusedOn(p: unknown): boolean;
  hurtTo(p: unknown, from: readonly number[], part: number): void;
  tellOwnPosture(): void;
  blastPlayers(t: unknown, point: readonly number[], ownerOf: () => null, facing: undefined, name: string): void;
}
interface Row { stance: Stance; pending: Stance | null; action: string | null }
interface Script {
  start?: Stance; late?: number; end?: number;
  /** Commands with a stance pressed, by command. */
  press?: Record<number, Stance>;
  jump?: number;
  swap?: number;
  /** A move holding both bodies: from command `at`, `for` commands; `ladder` the flinch is refused on, else a climb it pops. */
  move?: { at: number; for: number; ladder: boolean; kind?: 'dive' | 'peek' };
  /** The page's and the room's real traversal, the stance buttons apart (SEPARATE): the dive. */
  separate?: boolean;
  /** The stick's speed button, with `run`. */
  boost?: boolean;
  hits?: readonly number[];
  /** The stick, from this command on. */
  run?: number;
  /** Done to the room after a command; the page's own re-run (a correction) after one. */
  after?: Record<number, (c: { room: Internals; seat: Seat; page: WalkMode; base: number }) => void>;
  /** Done on the page before it hears the command's events. */
  before?: Record<number, (c: { page: WalkMode; base: number }) => void>;
}
/** A stand-in for the traversal's hold: it takes the tick while it lasts, and keeps a stance pressed under it as the climb's does. */
function holding(ladder: boolean, kind: 'dive' | 'peek' | null = null): { moves: TraversalHooks; left: number } {
  const h = { left: 0 } as { moves: TraversalHooks; left: number };
  h.moves = {
    tick: () => h.left > 0 && h.left-- > 0,
    pose: () => (h.left > 0 && kind !== 'peek' ? { clip: kind === 'dive' ? 'seal_dive2prone' : ladder ? 'seal_ladder_up' : 'seal_climb_low', frame: 3, loop: ladder, rootY: null } : null), rootY: () => null,
    yaw: () => null, peek: () => 0, peeking: () => (kind === 'peek' && h.left > 0 ? 1 : 0), action: () => undefined, lean: () => undefined, reset: () => undefined,
    busy: () => h.left > 0 && kind !== 'peek', jump: () => false, dive: () => false,
    stanceButton: (w, stance) => { w.requestStance(stance); return true; },
    flinchPop: () => { if (ladder || kind !== null || h.left === 0) return false; h.left = 0; return true; },
  };
  return h;
}
const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

const SETTLE = 150;                                               // any stance's own clip played out
function run(s: Script) {
  let seed = 1;
  const room = new Room(map(), CLIPS, { now: () => 0, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0 }, null, null);
  const heard: ServerEvent[] = [];
  for (const id of [1, 2]) room.hello(id, { send: (f) => { if (id === 1 && typeof f === 'string') heard.push(JSON.parse(f) as ServerEvent); }, close: () => undefined },
    { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP99', session: `tab${id}`.padEnd(22, '_') }, `10.0.0.${id}`);
  room.step();
  const seat = room.player(1)! as Seat, at = seat.sim.walker.state, inner = room as unknown as Internals;
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c);
  let forward = 0;
  (fly as unknown as { groundWish: () => unknown }).groundWish = () => ({ forward, right: 0, boost: s.boost === true });
  const page = new WalkMode(fly, () => undefined);
  made.push(page);
  page.setGround(ground(), null);
  const holds = s.move ? [holding(s.move.ladder, s.move.kind), holding(s.move.ladder, s.move.kind)] as const : null;
  if (holds) {
    page.useTraversal(() => holds[0].moves);
    (seat.sim as unknown as { moves: TraversalHooks }).moves = holds[1].moves;
    seat.sim.walker.driver = holds[1].moves;
  }
  if (s.separate) {
    page.setStanceMode('separate');
    page.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  }
  const base = seat.sim.seq;
  let seq = base;
  const row = (w: Walker): Row => ({ stance: w.stance, pending: w.pendingStance, action: w.action?.name ?? null });
  const rooms = new Map<number, Row>(), pages = new Map<number, Row>();
  page.setNetTap((cmd) => {
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: [{ ...cmd, seq: ++seq }] }));
    room.step();
    rooms.set(seq - base, row(seat.sim.walker));
  }, base);
  if (!page.respawn([at.x, at.y, at.z], at.yaw)) throw new Error('no respawn');
  const pw = (): Walker => (page as unknown as { walker: Walker }).walker;
  const replayed: number[] = [], adopted: number[] = [];
  const queue: { k: number; ev: ServerEvent }[] = [];
  let hurt = false;
  const end = s.end ?? SETTLE + 260, late = s.late ?? 0;
  for (let k = 1; k <= end; k++) {
    if (k === 2 && s.start && s.start !== 'stand') page.setStance(s.start);
    const p = s.press?.[k];
    if (p) page.setStance(p);
    if (k === s.jump) expect(page.jump()).toBe(true);
    if (k === s.swap) expect(page.swapWeapon('pistol')).not.toBeNull();
    if (k === s.run) forward = 1;
    if (holds && k === s.move!.at) for (const h of holds) h.left = s.move!.for;
    heard.length = 0;
    page.frame(TICK);
    expect(seq - base, 'one command a frame').toBe(k);
    if (s.hits?.includes(k)) { inner.hurtTo(seat, [0, 0, 0], 0); inner.flinch(seat, 0, 1e9); }
    s.after?.[k]?.({ room: inner, seat, page, base });
    for (const h of heard) {
      if (h.type === 'hurt' || h.type === 'ownPosture' || (h.type === 'flinch' && h.id === 1)) queue.push({ k: k + late, ev: h });
    }
    s.before?.[k]?.({ page, base });
    while (queue.length && queue[0]!.k <= k) {
      const ev = queue.shift()!.ev;
      // As `NetClient` and `netPage.ts` hear them.
      if (ev.type === 'hurt') hurt = true;
      else if (ev.type === 'ownPosture') {
        if (page.reconcilePosture(ev, (a) => replayed.push(a - base), hurt) === 'adopted') adopted.push(k);
        hurt = false;
      } else if (ev.type === 'flinch') {
        hurt = false;
        const clip = ev.clip, from = k;
        page.setFlinchPose(() => flinchPose(clip, (seq - base - from) / 60, PLAY), flinchCutWindow(ev, clip, PLAY), { clip, replayed: (a) => replayed.push(a - base) });
      }
    }
    pages.set(k, row(pw()));
  }
  return { rooms, pages, adopted, replayed, end, last: { room: rooms.get(end)!, page: pages.get(end)! }, base };
}
type Ran = ReturnType<typeof run>;
/** The first command from which the page and the room hold the same posture to the end. */
const agreeFrom = (r: Ran): number => {
  let k = r.end;
  while (k > 1 && JSON.stringify(r.rooms.get(k - 1)) === JSON.stringify(r.pages.get(k - 1))) k--;
  return JSON.stringify(r.last.room) === JSON.stringify(r.last.page) ? k : Infinity;
};
const PRESS = SETTLE;
const CLIP: Record<string, keyof typeof ACTION_SECONDS> = { 'stand crouch': 'standToCrouch', 'crouch prone': 'crouchToProne', 'prone stand': 'standToProne' };
const clipOf = (a: Stance, b: Stance): number => ACTION_SECONDS[CLIP[`${a} ${b}`] ?? CLIP[`${b} ${a}`]!]!;
const share = (a: Stance, b: Stance, f: number): number => PRESS - 1 + Math.round(clipOf(a, b) * 60 * f);

const PAIRS: readonly (readonly [Stance, Stance])[] = [['stand', 'crouch'], ['crouch', 'stand'], ['crouch', 'prone'], ['prone', 'crouch'], ['stand', 'prone'], ['prone', 'stand']];

describe('HS-064 part 4: a hit in the first half of a stance change sends it back (FUN_005a5d20 D4:L499734-499850)', () => {
  for (const [from, to] of PAIRS) for (const late of [0, 6, 12]) {
    it(`${from} to ${to}, hit at 25 percent, heard ${late} late: the clip ends, the word stays ${to} under the flinch, then the body goes back to ${from}, page and room alike`, () => {
      const hit = share(from, to, 0.25), r = run({ start: from, press: { [PRESS]: to }, hits: [hit], late });
      expect(r.rooms.get(hit), 'the change under way').toMatchObject({ stance: to, pending: null });
      expect(r.rooms.get(hit)!.action).not.toBeNull();
      expect(r.rooms.get(hit + 1), 'under the flinch: the new word, no clip, the return asked for').toEqual({ stance: to, pending: from, action: null });
      expect(r.last.room).toEqual({ stance: from, pending: null, action: null });
      const back = [...r.rooms].find(([k, a]) => k > hit && a.stance === from)!;
      expect(back[1].action, 'the reverse change plays its clip').toBe(CLIP[`${from} ${to}`] ?? CLIP[`${to} ${from}`]);
      expect(agreeFrom(r), 'the page as the room from the hearing on').toBeLessThanOrEqual(hit + Math.max(1, late));
      expect(r.adopted, 'no posture repair needed').toEqual([]);
    });

    it(`${from} to ${to}, hit at 75 percent, heard ${late} late: the clip ends and the body stays ${to}`, () => {
      const hit = share(from, to, 0.75), r = run({ start: from, press: { [PRESS]: to }, hits: [hit], late });
      expect(r.rooms.get(hit)!.action).not.toBeNull();
      expect(r.rooms.get(hit + 1)).toEqual({ stance: to, pending: null, action: null });
      expect(r.last.room).toEqual({ stance: to, pending: null, action: null });
      expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
    });
  }

  for (const late of [0, 6, 12]) it(`a flinch that is refused writes it too, heard ${late} late, and the change plays on: the stance goes back through the ordinary gate`, () => {
    const hit = share('stand', 'crouch', 0.25);
    const r = run({ press: { [PRESS]: 'crouch' }, late, after: { [hit]: ({ room, seat }) => {
      const own = room.flinchRefusedOn;
      room.flinchRefusedOn = () => true;                          // a swap's overlay, a launcher going up: the start's own refusals
      room.hurtTo(seat, [0, 0, 0], 0);
      try { room.flinch(seat, 0, 1e9); } finally { room.flinchRefusedOn = own; }
    } } });
    expect(r.adopted, 'laid once, at the report').toEqual([hit + late]);
    expect(r.last.room).toEqual({ stance: 'stand', pending: null, action: null });
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
  });

  it('a second hit under the flinch: no change on top any more, so the row is the word and the return is dropped', () => {
    const hit = share('stand', 'crouch', 0.25), r = run({ press: { [PRESS]: 'crouch' }, hits: [hit, hit + 5], late: 7 });
    expect(r.last.room).toEqual({ stance: 'crouch', pending: null, action: null });
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + 12);
  });

  it('a press waiting under a one-shot is dropped by a hit, page and room', () => {
    const r = run({ jump: PRESS, press: { [PRESS + 5]: 'crouch' }, hits: [PRESS + 10], late: 7 });
    expect(r.rooms.get(PRESS + 10)!.pending, 'waiting under the jump').toBe('crouch');
    expect(r.rooms.get(PRESS + 11)!.pending).toBeNull();
    expect(r.last.room).toEqual({ stance: 'stand', pending: null, action: null });
    expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 17);
  });

  it('a hit during a get-up drops the press waiting for its end', () => {
    // The get-up reached through a forward knock; the press in it.
    const knock = PRESS, r0 = run({ end: SETTLE + 300, after: { [knock]: ({ seat }) => { layKnock(seat); } } });
    const up = [...r0.rooms].find(([, a]) => a.action === 'getUp')![0];
    const r = run({ end: SETTLE + 300, press: { [up + 5]: 'crouch' }, after: {
      [knock]: ({ seat, page }) => { layKnock(seat); layKnock({ sim: { walker: (page as unknown as { walker: Walker }).walker } } as unknown as Seat); },
    }, hits: [up + 10], late: 0 });
    expect(r.rooms.get(up + 10)).toMatchObject({ action: 'getUp', pending: 'crouch' });
    expect(r.rooms.get(up + 11)!.pending).toBeNull();
    expect(r.last.room.stance).toBe('stand');
    expect(r.last.page).toEqual(r.last.room);
  });

  it('a stand / crouch change made on the move plays no clip: a hit just after it brings nothing back', () => {
    const r = run({ run: PRESS - 40, press: { [PRESS]: 'crouch' }, hits: [PRESS + 2], late: 7 });
    expect(r.rooms.get(PRESS)).toEqual({ stance: 'crouch', pending: null, action: null });
    expect(r.last.room.stance).toBe('crouch');
    expect(r.last.page.stance).toBe('crouch');
    expect(r.adopted).toEqual([]);
  });

  it('a blast that costs health without knocking him down (cause 4) keeps a press waiting', () => {
    const R = 100;
    let hurt = 0;
    const r = run({ jump: PRESS, press: { [PRESS + 5]: 'crouch' }, after: { [PRESS + 10]: ({ room, seat }) => {
      const w = seat.sim.walker.state, sum = (): number => [...seat.health.hp, ...seat.health.armour].reduce((a, b) => a + b, 0), was = sum();
      // The feet just inside the radius, the root outside it: damage, no push (`blastKnock`, L440981).
      for (let i = 0; i < 40 && sum() === was; i++) room.blastPlayers({ record: { id: 1, name: 'Test', explosionRadius: R, explosionDamage: 4 }, piercing: 1, fragments: true }, [w.x + R - 0.1, w.y, w.z], () => null, undefined, 'Test');
      hurt = was - sum();
      expect(seat.alive).toBe(true);
    } } });
    expect(hurt, 'the blast cost health').toBeGreaterThan(0);
    expect(r.rooms.get(PRESS + 11), 'no knock, the press still waiting').toEqual({ stance: 'stand', pending: 'crouch', action: 'jump' });
    expect(r.last.room.stance).toBe('crouch');
    expect(r.adopted).toEqual([]);
  });

  it('the replay: press, hit, then a correction that runs the commands again across the hit; the page ends in the room\'s stance', () => {
    const hit = share('stand', 'crouch', 0.25);
    for (const late of [0, 7]) for (const from of [PRESS - 2, hit - 1, hit, hit + 1]) {
      const r = run({ press: { [PRESS]: 'crouch' }, hits: [hit], late, after: { [hit + late + 3]: ({ page, base }) => {
        const again = (page as unknown as { rerunFrom(from: number, between: () => void, stop: null, replayed: undefined, told: 'redone', o: object): boolean });
        expect(again.rerunFrom(base + from, () => undefined, null, undefined, 'redone', { relog: true })).toBe(true);
      } } });
      expect(r.last.room, `late ${late}, from ${from - hit}`).toEqual({ stance: 'stand', pending: null, action: null });
      expect(agreeFrom(r), `late ${late}, from ${from - hit}`).toBeLessThanOrEqual(hit + Math.max(1, late));
    }
  });

  it('a press the page has not sent yet when it hears the hit goes with the next command, and is not lost', () => {
    const hit = share('stand', 'crouch', 0.25), late = 7;
    const r = run({ press: { [PRESS]: 'crouch' }, hits: [hit], late, after: { [hit + late]: ({ page }) => { page.setStance('prone'); } } });
    expect(r.rooms.get(hit + late + 1)!.pending, 'asked in the room under the flinch').toBe('prone');
    expect(r.last.room.stance).toBe('prone');
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + late + 1);
  });

  for (const how of ['taken', 'refused', 'taken, refused'] as const) it(`heard at once (${how}), a press made and not sent yet: it goes with the next command, and is not lost`, () => {
    const hit = share('stand', 'crouch', 0.25);
    const r = run({ press: { [PRESS]: 'crouch' }, after: { [hit]: ({ room, seat, page }) => {
      for (const one of how.split(', ')) {
        if (one === 'refused') refuse(room, seat);
        else { room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); }
      }
      page.setStance('prone');
    } } });
    expect(r.last.room.stance).toBe('prone');
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + 1);
  });

  it('the same with no change under way at the hit: the press waits under the flinch on both ends', () => {
    const r = run({ hits: [PRESS], after: { [PRESS]: ({ page }) => { page.setStance('crouch'); } } });
    expect(r.rooms.get(PRESS + 1)).toEqual({ stance: 'stand', pending: 'crouch', action: null });
    expect(r.last.room.stance).toBe('crouch');
    expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 1);
  });

  // The next press is on its way before the page hears of the hit: it is run again on the room's body, never lost.
  for (const late of [0, 6, 12]) for (const refused of [false, true]) for (const [next, ends] of [['prone', 'prone'], ['stand', 'stand']] as const) {
    it(`${refused ? 'refused' : 'taken'}, heard ${late} late, ${next} pressed two commands after the hit: both ends hold the same posture from the hearing on`, () => {
      const hit = share('stand', 'crouch', 0.25);
      const r = run({ press: { [PRESS]: 'crouch', [hit + 2]: next }, late, ...(refused ? { after: { [hit]: ({ room, seat }) => {
        const own = room.flinchRefusedOn;
        room.flinchRefusedOn = () => true;
        room.hurtTo(seat, [0, 0, 0], 0);
        try { room.flinch(seat, 0, 1e9); } finally { room.flinchRefusedOn = own; }
      } } } : { hits: [hit] }) });
      expect(r.last.room.stance).toBe(ends);
      expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
      expect(r.adopted.length).toBeLessThanOrEqual(refused ? 1 : 0);
    });
  }

  it('a press waiting under a swap, the flinch refused: dropped on both ends, and the page never takes it', () => {
    for (const late of [0, 6, 12]) {
      const r = run({ swap: PRESS, press: { [PRESS + 3]: 'crouch' }, hits: [PRESS + 5], late });
      expect(r.rooms.get(PRESS + 5), 'waiting under the swap').toMatchObject({ stance: 'stand', pending: 'crouch' });
      expect(r.rooms.get(PRESS + 6)!.pending).toBeNull();
      expect([...r.pages.values()].every((a) => a.stance === 'stand'), `late ${late}: no jump there and back`).toBe(true);
      expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 5 + Math.max(1, late));
    }
  });

  // What tells the refused hit's report from a regular one (`WalkMode.reconcilePosture`, `hurt`).
  const refuse = (room: Internals, seat: Seat): void => {
    const own = room.flinchRefusedOn;
    room.flinchRefusedOn = () => true;
    room.hurtTo(seat, [0, 0, 0], 0);
    try { room.flinch(seat, 0, 1e9); } finally { room.flinchRefusedOn = own; }
  };
  for (const late of [0, 6, 12]) for (const order of ['taken, refused', 'refused, taken', 'refused, refused'] as const) {
    it(`two hits in one step (${order}), heard ${late} late: both ends hold the same posture from the hearing on`, () => {
      const hit = share('stand', 'crouch', 0.25);
      const r = run({ press: { [PRESS]: 'crouch' }, late, after: { [hit]: ({ room, seat }) => {
        for (const how of order.split(', ')) {
          if (how === 'refused') refuse(room, seat);
          else { room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); }
        }
      }, [hit + late + 3]: ({ page, base }) => {                  // and a correction's re-run across both
        const again = (page as unknown as { rerunFrom(from: number, between: () => void, stop: null, replayed: undefined, told: 'redone', o: object): boolean });
        expect(again.rerunFrom(base + PRESS - 2, () => undefined, null, undefined, 'redone', { relog: true })).toBe(true);
      } } });
      expect(r.last.room, order).toEqual({ stance: order === 'taken, refused' ? 'crouch' : 'stand', pending: null, action: null });
      expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
    });
  }

  it('a hit taken, then a fall\'s or a blast\'s hurt in the same step, then the step\'s regular report: the return the first asked for is kept', () => {
    for (const late of [0, 6, 12]) {
      const hit = share('stand', 'crouch', 0.25);
      const r = run({ press: { [PRESS]: 'crouch' }, late, hits: [hit], after: { [hit]: ({ room, seat }) => {
        room.hurtTo(seat, [0, 0, 0], 0);
        (seat as unknown as { postureSent: unknown }).postureSent = null;   // the report due in this very step
        room.tellOwnPosture();
      } } });
      expect(r.adopted).toEqual([]);
      expect(r.last.room).toEqual({ stance: 'stand', pending: null, action: null });
      expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
    }
  });

  it('a hurt no flinch is asked for (a fall, a blast), its step\'s regular report after it: nothing laid where the ends agree', () => {
    for (const late of [0, 6, 12]) {
      const r = run({ jump: PRESS, press: { [PRESS + 5]: 'crouch' }, late, after: { [PRESS + 9]: ({ room, seat }) => { room.hurtTo(seat, [0, 0, 0], 0); } } });
      expect(r.adopted).toEqual([]);
      expect(r.last.page).toEqual({ stance: 'crouch', pending: null, action: null });
      expect(r.last.page).toEqual(r.last.room);
    }
  });

  // The two ends already apart under a clip when the hurt comes, by nothing of a hit's.
  for (const [page, laid] of [[null, false], ['crouch', true]] as const) {
    it(`a hurt with no hit's write, the ends apart (the page wants ${page ?? 'none'}): ${laid ? 'the room\'s request is laid, the clip and the word kept, once' : 'no hit writes that, so the reports settle it'}`, () => {
      let before: Row | null = null, after: Row | null = null;
      const r = run({ jump: PRESS, press: page ? {} : { [PRESS + 5]: 'crouch' }, after: { [PRESS + 10]: ({ room, seat, page: walk }) => {
        const m = walk as unknown as { walker: Walker; kept: { pending: Stance | null; walker: ReturnType<Walker['saveState']> }[] };
        const at = m.kept[m.kept.length - 1]!;
        m.walker.requestStance(page); at.pending = page; at.walker = m.walker.saveState();
        before = { stance: m.walker.stance, pending: m.walker.pendingStance, action: m.walker.action?.name ?? null };
        room.hurtTo(seat, [0, 0, 0], 0);
        (room as unknown as { sendOwnPosture(c: unknown, p: unknown, o: unknown): void; conns: Map<number, unknown> })
          .sendOwnPosture((room as unknown as { conns: Map<number, unknown> }).conns.get(1), seat, (seat as unknown as { ownPosture: unknown }).ownPosture);
      }, [PRESS + 11]: ({ page: walk }) => {
        const w = (walk as unknown as { walker: Walker }).walker;
        after = { stance: w.stance, pending: w.pendingStance, action: w.action?.name ?? null };
      } } });
      expect(before).toEqual({ stance: 'stand', pending: page, action: 'jump' });
      expect(after).toEqual({ stance: 'stand', pending: null, action: 'jump' });
      expect(r.adopted.filter((k) => k <= PRESS + 11)).toEqual(laid ? [PRESS + 10] : []);
      expect(r.last.page, 'the ends together at the end either way').toEqual(r.last.room);
    });
  }

  // A move holds the body: no run again passes it, so the hit's request is laid on the live body.
  for (const ladder of [false, true]) for (const late of [0, 6, 12]) {
    it(`crouch pressed under a ${ladder ? 'move the flinch is refused on' : 'climb the flinch pops'}, the hit heard ${late} late: the press is dropped on both ends`, () => {
      const r = run({ move: { at: PRESS, for: 40, ladder }, press: { [PRESS + 5]: 'crouch' }, late, hits: ladder ? [] : [PRESS + 10],
        after: ladder ? { [PRESS + 10]: ({ room, seat }) => { room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); } } : {} });
      expect(r.rooms.get(PRESS + 10)).toMatchObject({ stance: 'stand', pending: 'crouch' });
      expect(r.rooms.get(PRESS + 11)!.pending).toBeNull();
      expect(r.last.room.stance).toBe('stand');
      expect([...r.pages.values()].every((a) => a.stance === 'stand')).toBe(true);
      expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 10 + Math.max(1, late));
    });
  }

  it('the gap left: the page\'s move ends and the crouch it held begins before the hit is heard; the reports bring it back', () => {
    const at = PRESS, hit = PRESS + 38, late = 45;                // past half of the crouch\'s clip when heard
    const r = run({ move: { at, for: 40, ladder: true }, press: { [PRESS + 5]: 'crouch' }, late, end: SETTLE + 400,
      after: { [hit]: ({ room, seat }) => { room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); } } });
    expect(r.last.room.stance).toBe('stand');
    expect(r.last.page).toEqual(r.last.room);
    const heard = hit + late, from = agreeFrom(r);
    console.log(`HS-064 part 4 gap: crouched on the page alone from ${[...r.pages].find(([, a]) => a.stance === 'crouch')![0] - PRESS}, together again ${from - heard} commands after the hearing`);
    expect(from - heard).toBeLessThanOrEqual(2 * 30 + 2);
  });
});

/** A forward knock laid on a mover as the blast's is. */
function layKnock(seat: Seat): void {
  applyKnock(seat.sim.walker, null, { velocity: [0, 40, -40], fall: 'fallForward' });
}

describe('HS-064 part 4: a flinch taken, heard where the commands since cannot be run again (`WalkMode.popJumpHeard`)', () => {
  const hitAt = (k: number): Pick<Script, 'after'> => ({ after: { [k]: ({ room, seat }) => { room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); } } });

  for (const late of [0, 1, 6, 12]) {
    it(`the dive (SEPARATE), stand pressed under it, hit, heard ${late} late: he stays prone on both ends`, () => {
      const r = run({ separate: true, run: 100, boost: true, press: { [PRESS]: 'prone', [PRESS + 4]: 'stand' }, late, ...hitAt(PRESS + 8) });
      expect(r.rooms.get(PRESS + 8), 'waiting under the dive').toEqual({ stance: 'prone', pending: 'stand', action: null });
      expect(r.pages.get(PRESS + 7), 'and on the page').toEqual({ stance: 'prone', pending: 'stand', action: null });
      expect(r.rooms.get(PRESS + 9)!.pending, 'dropped by the hit').toBeNull();
      expect(r.last.room.stance).toBe('prone');
      expect([...r.pages].filter(([k]) => k >= PRESS).every(([, a]) => a.stance === 'prone'), 'he never gets up on the page').toBe(true);
      expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 8 + Math.max(1, late));
    });

    for (const kind of ['dive', 'peek'] as const) {
      it(`a move the flinch does not end (a stand-in ${kind}), crouch waiting, heard ${late} late: dropped on both ends, the move goes on`, () => {
        const r = run({ move: { at: PRESS, for: 40, ladder: false, kind }, press: { [PRESS + 5]: 'crouch' }, late, ...hitAt(PRESS + 10) });
        expect(r.rooms.get(PRESS + 10)).toMatchObject({ stance: 'stand', pending: 'crouch' });
        expect(r.rooms.get(PRESS + 11)!.pending).toBeNull();
        expect([...r.pages.values()].every((a) => a.stance === 'stand')).toBe(true);
        expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 10 + Math.max(1, late));
      });

      it(`the same ${kind}, prone pressed since the hit, heard ${late} late: that press is kept`, () => {
        const next = PRESS + 11;
        const r = run({ move: { at: PRESS, for: 40, ladder: false, kind }, press: { [PRESS + 5]: 'crouch', [next]: 'prone' }, late, ...hitAt(PRESS + 10) });
        expect(r.last.room.stance).toBe('prone');
        expect(r.last.page).toEqual(r.last.room);
        expect(agreeFrom(r)).toBeLessThanOrEqual(PRESS + 10 + Math.max(1, late));
      });
    }
  }

  for (const kind of ['climb', 'dive', 'peek'] as const) it(`a stance pressed under a ${kind} and not sent yet, the flinch heard at once: the press is kept on both ends`, () => {
    const hit = PRESS + 10;
    const r = run({ move: { at: PRESS, for: 40, ladder: false, ...(kind === 'climb' ? {} : { kind }) }, after: { [hit]: ({ room, seat, page }) => {
      room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9);
      page.setStance('crouch');
    } } });
    expect(r.rooms.get(hit + 1)!.pending, 'asked in the room after the hit').toBe('crouch');
    expect(r.last.room.stance).toBe('crouch');
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + 1);
  });

  for (const kind of ['climb', 'dive', 'peek'] as const) it(`prone waiting under a ${kind}, crouch pressed and not sent yet as the flinch is heard 6 late: that press is kept on both ends`, () => {
    const hit = PRESS + 10, late = 6;
    const r = run({ move: { at: PRESS, for: 40, ladder: false, ...(kind === 'climb' ? {} : { kind }) }, press: { [PRESS + 5]: 'prone' }, late, ...hitAt(hit),
      before: { [hit + late]: ({ page }) => page.setStance('crouch') } });
    expect(r.rooms.get(hit + 1)!.pending, 'the first press dropped by the hit').toBeNull();
    expect(r.last.room.stance).toBe('crouch');
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + late + 1);
  });

  for (const late of [0, 6, 12]) it(`a blast's Prone cover and a round in one step, crouch waiting under an earlier flinch, heard ${late} late: dropped on both ends`, () => {
    // Pressed once the page holds the first flinch too, so it waits on both.
    const hit = PRESS + late + 6, knock: Knock = { velocity: [0, 0, 0], fall: 'proneCover' };
    const r = run({ start: 'prone', press: { [PRESS + late + 2]: 'crouch' }, hits: [PRESS], late, end: SETTLE + 500, after: {
      [hit]: ({ room, seat }) => { applyKnock(seat.sim.walker, null, knock); room.hurtTo(seat, [0, 0, 0], 0); room.flinch(seat, 0, 1e9); },
      // The blast is heard before the flinch, on the ordered stream.
    }, before: { [hit + late]: ({ page, base }) => { page.knock(knock, base + hit); } } });
    expect(r.rooms.get(hit)).toMatchObject({ stance: 'prone', pending: 'crouch' });
    expect(r.pages.get(hit - 1)).toEqual(r.rooms.get(hit - 1));
    expect(r.rooms.get(hit + 1)!.pending).toBeNull();
    expect(r.last.room.stance).toBe('prone');
    expect([...r.pages].filter(([k]) => k >= hit).every(([, a]) => a.stance === 'prone')).toBe(true);
    expect(agreeFrom(r)).toBeLessThanOrEqual(hit + Math.max(1, late));
  });
});
