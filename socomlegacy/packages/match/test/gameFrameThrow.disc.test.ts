// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { SpawnSlot } from '@s2u/scene';
import { FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, groundGrid, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { WalkMode } from '../../viewer/src/walk';
import { GROUND, HAVE_BODY, steady, throwingPage, uneven, walledGround, type PageNet, type PageWall } from '../../viewer/test/support/throwingPage';
import { Room, THROW_REPEAT_S, THROW_TAIL_S, type Conn } from '../src/room';

/**
 * LATER 1428: the page's hand opens on the game's own frame, up to 33 ms later than it did, and the room takes every
 * throw of it. The page's whole throwing part on its walk and its posed body (`throwingPage`) plays against a real room
 * that hears its commands and its throws over a line: at once, and held up to a quarter of a second at a time. Each
 * stance throws, then again as soon as a hand can.
 */
class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}
const slot = (side: 0 | 1, x: number): SpawnSlot => ({ side, index: 0, position: [x, 0, 0], onFloor: true, step: side === 0 ? 2 : 6, facing: [side === 0 ? 1 : -1, 0], loc: { map: 0, x: 0, z: 0 } });
const world = (ground = GROUND): SimMap => ({ stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0, -400), slot(1, 400)], respawns: [], notes: [] });

interface Case { name: string; stance?: 'crouch' | 'prone'; lean?: -1 | 1; hold: number; run?: true }
const CASES: readonly Case[] = [
  { name: 'standing, full', hold: 1.2 }, { name: 'standing, a toss', hold: 0.2 }, { name: 'standing, half power', hold: 0.3 },
  { name: 'out of a run', hold: 1.2, run: true },
  { name: 'crouched, full', stance: 'crouch', hold: 1.2 }, { name: 'crouched, half power', stance: 'crouch', hold: 0.3 },
  { name: 'prone, full', stance: 'prone', hold: 1.2 }, { name: 'prone, a toss', stance: 'prone', hold: 0.2 },
  { name: 'leaning right', lean: 1, hold: 1.2 }, { name: 'leaning left', lean: -1, hold: 1.2 },
];
const RATES = [30, 45, 60, 90, 144, 240].map((r) => ({ name: `${r}`, next: () => steady(r) })).concat([5, 17].map((s) => ({ name: `uneven (${s})`, next: () => uneven(s) })));

/** A page and its room; the line lets go of what it holds every `hold` room ticks. */
function match(c: Case, hold: number, lite = false, beside: { wall: PageWall; pitch: number } | null = null) {
  const room = new Room(world(beside ? walledGround(beside.wall) : GROUND), null, { now: () => 0, random: () => 0.5 });
  const seen = [1, 2].map((id) => {
    const conn = new Client();
    room.hello(id, conn, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', session: `tab${id}`.padEnd(22, '_') }, `10.0.0.${id}`);
    return conn;
  });
  room.step();
  room.player(1)!.sim.walker.place(300, 20, 300);
  room.player(2)!.sim.walker.place(0, 20, 0);
  room.player(2)!.sim.walker.state.yaw = 0;
  const line: (() => void)[] = [];
  let seq = room.player(2)!.sim.seq, ticks = 0;
  const net: PageNet = {
    client: { id: 2, bodies: () => [] },
    throwStartEvent: (kind) => { const at = seq; line.push(() => room.text(2, { type: 'throwStart', seq: at, kind })); return at; },
    throwEvent: (kind, from, velocity, _c4, start) => {
      const at = seq;
      line.push(() => room.text(2, { type: 'throw', seq: at, kind, from: [...from] as [number, number, number], velocity: [...velocity] as [number, number, number], ...(start !== undefined ? { start } : {}) }));
    },
  };
  const page = throwingPage({
    net, ...(beside ?? {}), ...(lite ? { lite: true as const } : {}), ...(c.stance ? { stance: c.stance } : {}), ...(c.lean ? { lean: c.lean } : {}),
    walking: (walk: WalkMode) => {
      walk.setNetTap((cmd) => { const n = ++seq; line.push(() => room.binary(2, encodeCommands({ viewTick: room.tick, commands: [{ ...cmd, seq: n }] }))); }, seq);
    },
  });
  /** The room's clock run up to the page's. */
  const catchUp = (): void => {
    while ((ticks + 1) / TICK_HZ <= page.clock() + 1e-9) {
      ticks++;
      if (ticks % hold === 0) for (const f of line.splice(0)) f();
      room.step();
    }
  };
  catchUp();
  return { room, page, catchUp, settle: () => { for (let i = 0; i < 40 + hold; i++) page.picture(1 / TICK_HZ); catchUp(); }, flown: () => seen[0]!.events.filter((e) => e.type === 'grenade').length };
}

describe.skipIf(!HAVE_BODY)(`the room takes every throw of a hand that opens on the game's frame${HAVE_BODY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  for (const [line, hold, lite] of [['a quick line', 1, false], ['a slow line, held 15 ticks at a time', 15, false], ['the Lightweight page, its hand on its own pictures', 1, true]] as const) {
    for (const c of CASES) {
      it(`${line}: ${c.name}, thrown and thrown again as soon as a hand can, at every picture rate`, () => {
        const least = { start: Infinity, open: Infinity }, wrong: string[] = [], hands: string[] = [];
        for (const r of RATES) {
          const m = match(c, hold, lite), next = r.next(), step = (): number => { m.catchUp(); return next(); };
          m.room.takeDrops();
          if (c.run) { m.page.wish.forward = 1; for (let i = 0; i < 40; i++) m.page.picture(step()); }
          const first = m.page.toss(c.hold, step);
          m.page.wish.forward = 0;
          const second = m.page.again(step);
          m.settle();
          const drops = m.room.takeDrops();
          if (!first || !second || m.flown() !== 2 || drops !== null) wrong.push(`${c.name} at ${r.name}: ${m.flown()} flown, refused ${JSON.stringify(drops)}`);
          if (lite && first) hands.push(`${r.name} (${first.hand.map((v) => v.toFixed(2)).join(', ')})`);
          if (first && second) {
            least.start = Math.min(least.start, m.page.starts[1]!.tick - first.tick);
            least.open = Math.min(least.open, second.tick - first.tick);
          }
          m.page.dispose();
        }
        console.log(`GAPS ${line}, ${c.name}: the next request ${least.start} ticks after the hand opened (the room asks ${Math.ceil(THROW_TAIL_S * TICK_HZ - 1)}), the next hand ${least.open} (${Math.ceil(THROW_REPEAT_S * TICK_HZ - 1)})`);
        if (lite) console.log(`LITE ${c.name}: ${hands.join('; ')}`);
        expect(wrong).toEqual([]);
        // The room's two rates stand as they were: no honest hand comes near them, so neither is loosened for the later one.
        expect(least.start).toBeGreaterThanOrEqual(THROW_TAIL_S * TICK_HZ - 1);
        expect(least.open).toBeGreaterThanOrEqual(THROW_REPEAT_S * TICK_HZ - 1);
      });
    }
  }

  // A wall or a fence at the distance the hand opens, and either side of it, its top within the look: the page's own checks let the throw go over it.
  for (const [what, material] of [['a wall', 25], ['a fence rounds pass', 3]] as const) {
    it(`${what} 9.9 to 10.4 ahead, standing full, looking up over it: every throw the page lets go is taken`, () => {
      const wrong: string[] = [];
      let let_ = 0;
      for (const ahead of [9.9, 10.05, 10.1, 10.15, 10.2, 10.3, 10.4]) for (const [top, pitch] of [[22.5, 40], [30, 60]] as const) for (const rate of [60, 144]) {
        const m = match({ name: what, hold: 1.2 }, 1, false, { wall: { ahead, top, material }, pitch }), next = steady(rate);
        m.room.takeDrops();
        const t = m.page.toss(1.2, () => { m.catchUp(); return next(); });
        m.settle();
        const drops = Object.keys(m.room.takeDrops() ?? {}).filter((k) => k.startsWith('throw'));   // the rig's sudden look up is the look's own drop
        if (t) { let_++; if (m.flown() !== 1 || drops.length) wrong.push(`${what} ${top} at ${ahead}, look ${pitch}, ${rate}: ${m.flown()} flown, ${JSON.stringify(drops)}, hand ${t.hand.map((v) => v.toFixed(2)).join(', ')}`); }
        m.page.dispose();
      }
      console.log(`BESIDE ${what}: ${let_} let go by the page, ${wrong.length} refused`);
      expect(let_).toBeGreaterThan(20);
      expect(wrong).toEqual([]);
    });
  }
});
