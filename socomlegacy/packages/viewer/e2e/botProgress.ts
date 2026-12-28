/**
 * Which CPU player is stuck (#1089; a test's own rule, product track). `tacticalBots.spec.ts` once asked that every CPU player
 * goes 8 u from its start within 45 s of real time. A guard may do neither: a guard's post can lie beside its own start (Frostfire's
 * terrorist at 555.7,142,1183.6 with its post at 565.7,142,1183.6), a turn of guarding lasts 14 to 24 s, several can follow each
 * other, and a slow server's dropped steps stretch them in real time.
 *
 * So a CPU player is stuck when it HAS a way to go and makes none: a goal farther off than it arrives at, alive, not guarding, not waiting for its group's turn, not in a
 * fight, and within `WAY_U` of one place for `STUCK_STEPS` of the game's own steps. The holding rule is the bots'
 * (`match/src/bots/teamTactics.ts` `intent`: `holding` within 10 u of the post).
 */
export interface BotOrder {
  tick: number; id: number; alive: boolean; feet: readonly number[];
  /** The team's order: `phase` as `TacticalAssignment`'s, null with none. */
  role: string | null; phase: string | null; waypoint: readonly number[] | null;
  behaviour: string; target: number | null;
}
/** The spec's former distance from the start. */
export const WAY_U = 8;
/** 20 s of the game at 60 steps a second. */
export const STUCK_STEPS = 20 * 60;
/** Within this of its goal a CPU player has arrived (`teamTactics.ts` `intent`). */
export const ARRIVED_U = 10;
/** What a CPU player does standing in a fight; `recover` is not one: it is what a stuck one tries. */
const FIGHTING = new Set(['engage', 'take-cover', 'hold-cover', 'peek', 'reload', 'cover-fire']);

const hasWay = (o: BotOrder): boolean => o.waypoint !== null && Math.hypot(o.feet[0]! - o.waypoint[0]!, o.feet[2]! - o.waypoint[2]!) > ARRIVED_U;
/**
 * Whether this CPU player may stand where it is. A limit: one that is stuck AND sees an enemy now and then is not told, each such
 * moment starts its 20 s afresh.
 */
export const mayStand = (o: BotOrder): boolean => !o.alive || !hasWay(o) || o.phase === 'holding' || o.phase === 'staging' || o.target !== null || FIGHTING.has(o.behaviour);

export class BotProgress {
  private readonly at = new Map<number, { start: readonly number[]; from: readonly number[]; since: number; left: boolean; posted: boolean; last: BotOrder; longest: number }>();

  private first: number | null = null;
  private latest = 0;

  add(o: BotOrder): void {
    this.first ??= o.tick;
    this.latest = o.tick;
    const was = this.at.get(o.id);
    if (!was) { this.at.set(o.id, { start: [...o.feet], from: [...o.feet], since: o.tick, left: false, posted: o.phase === 'holding', last: o, longest: 0 }); return; }
    const far = (p: readonly number[]): boolean => Math.hypot(o.feet[0]! - p[0]!, o.feet[2]! - p[2]!) > WAY_U;
    if (far(was.start)) was.left = true;
    if (o.alive && o.phase === 'holding') was.posted = true;
    if (mayStand(o) || far(was.from)) { was.from = [...o.feet]; was.since = o.tick; }
    was.longest = Math.max(was.longest, o.tick - was.since);
    was.last = o;
  }

  /** The CPU players that have left their start, or reached a post to guard. */
  underWay(): number[] { return [...this.at].filter(([, b]) => b.left || b.posted).map(([id]) => id); }

  /** Every CPU player that at any time had a way to go and made none for `STUCK_STEPS`. */
  stuck(): string[] {
    return [...this.at].filter(([, b]) => b.longest >= STUCK_STEPS).map(([id, b]) => `CPU ${id} made no way for ${(b.longest / 60).toFixed(0)} s of the game: ${JSON.stringify(b.last)}`);
  }

  /** How many of the game's steps were watched: under `STUCK_STEPS` nobody can be found stuck. */
  watched(): number { return this.first === null ? 0 : this.latest - this.first; }

  /** The longest any CPU player had a way to go and made none, in steps. */
  longest(): number { return Math.max(0, ...[...this.at.values()].map((b) => b.longest)); }
}

/** What the bots' controller tells of itself (`MatchBots.stats`, `tacticalAssignments`), read and never changed. */
interface ReadableBots {
  stats(): { actors: { id: number; alive: boolean; feet: number[]; behaviour: string; target: number | null }[] };
  tacticalAssignments(): readonly { id: number; role: string; phase: string; waypoint: readonly number[] | null }[];
}
export function ordersOf(bots: ReadableBots, tick: number): BotOrder[] {
  const orders = new Map(bots.tacticalAssignments().map((a) => [a.id, a]));
  return bots.stats().actors.map((a) => {
    const o = orders.get(a.id);
    return { tick, id: a.id, alive: a.alive, feet: a.feet.map((v) => Math.round(v * 100) / 100), role: o?.role ?? null, phase: o?.phase ?? null,
      waypoint: o?.waypoint ? [...o.waypoint] : null, behaviour: a.behaviour, target: a.target };
  });
}

/** The start of a line `botOrdersProbe.ts` prints: the rest is `{ room, orders }`. */
export const ORDERS_LINE = 'CPU-ORDERS ';
/** The orders of the server's newest room in `lines`: an earlier case's room may still be closing. */
export function ordersIn(lines: readonly string[]): BotOrder[] {
  const told = lines.filter((l) => l.startsWith(ORDERS_LINE)).map((l) => JSON.parse(l.slice(ORDERS_LINE.length)) as { room: number; orders: BotOrder[] });
  const newest = Math.max(0, ...told.map((t) => t.room));
  return told.filter((t) => t.room === newest).flatMap((t) => t.orders);
}
