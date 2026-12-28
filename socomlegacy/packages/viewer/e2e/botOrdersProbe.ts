/**
 * A listener for the match server a browser test starts (#1089; `startMenuServer`'s `preload`, never part of a build): twice a
 * second of the game it prints every CPU player's order and place. A snapshot carries no order, and without it a guard and a stuck
 * CPU player look alike. It reads and changes nothing.
 *
 * `S2U_STRAND_CPU=x,y,z` is for the test's own red run alone: the first CPU player sent to walk is put there, once.
 */
import { MatchBots } from '../../match/src/bots/matchBots';
import { ORDERS_LINE, ordersOf } from './botProgress';

const EVERY = 30, strand = process.env['S2U_STRAND_CPU']?.split(',').map(Number);
interface Inside { room: { tick: number; player(id: number): { sim: { walker: { place(x: number, y: number, z: number): void } } } | undefined } }
const step = MatchBots.prototype.step, stranded = new WeakSet<object>(), rooms = new WeakMap<object, number>();
let count = 0;
MatchBots.prototype.step = function (this: MatchBots): void {
  step.call(this);
  const room = (this as unknown as Inside).room;
  if (room.tick % EVERY !== 0) return;
  if (!rooms.has(room)) rooms.set(room, ++count);
  const orders = ordersOf(this, room.tick);
  if (!orders.length) return;
  if (strand?.length === 3 && !stranded.has(this)) {
    const walks = orders.find((o) => o.alive && o.phase === 'moving' && o.role !== 'hold');
    if (walks) { stranded.add(this); room.player(walks.id)!.sim.walker.place(strand[0]!, strand[1]!, strand[2]!); console.log(`STRANDED CPU ${walks.id}`); }
  }
  console.log(ORDERS_LINE + JSON.stringify({ room: rooms.get(room), orders }));
};
