import { itemClass, type KitTable, type Loadout, type WeaponRecord } from '@s2u/scene';
import type { ReplayRecord } from '../../../match/src/replay/format';
import { claimWeapon, firearmsCarried, takeEquipment, transferAmmo } from '../../../match/src/pickups';
import { equipmentKind, equipmentSlotsOf, rocketRoundOf } from '../equipment';
import type { EquipmentSlots } from '../equipmentSlots';
import { KitRounds, pelletsOf } from '../firearms';
import { kitRecords, wireKit } from '../loadout';
import { MagazineRing, ringFor } from '../magazines';
import { netMagsHidden, netRefills } from '../net/netRefill';
import { launcherKitRounds, pickupKitOf, PICKUP_REACH_READING } from '../net/pickupRules';
import { BodyFlag, STANCE_CODES, type BodyState, type BundleEntryWire, type DropWire } from '../net/protocol';

/**
 * SEAT_HUD_ADAPTATION (product track; a browser adaptation with no original -- SOCOM II plays no recording back; the owner,
 * 2026-12-22, LATER 3235): the watched player's ammunition in a REPLAY's player's view, rebuilt from the recording by the
 * game's own rules -- the magazine ring (`../magazines`), the equipment slots, the launchers' rounds, the network refill and
 * the pickups' transfers are the ones the page and the room run; no rule is written here again. It judges nothing, sends
 * nothing and changes nothing the game does. A live page has none of it (`ReplayClient.seatHud` alone reaches it).
 *
 * **Any tick, one answer.** A seat's state at a tick is the fold of its recorded operations with a tick at or before it,
 * from the last spawn on. The one shortcut, carrying the last fold on when the asked tick is later, applies the same
 * operations in the same order, so playing, seeking, rewinding and pausing cannot differ.
 *
 * **Unknown is said, never guessed.** `ammo` is null (the box draws its icon alone) until the next spawn, slot by slot, when:
 * no spawn of his is recorded yet; a spawn may have restored a kept kit (a respawn game's seat back from a hold, under a new
 * number: the room keeps his rounds, `Room.spawn`'s `returnFrom`, and the recording does not say so); the record contradicts the count (a round from an
 * empty magazine, a reload with nothing to load); a bundle's taker is not named and could be another; or he carries two
 * stacks of the item in his hand and has used one (the slot is not recorded).
 *
 * **Its known limit: a count can be too high, and nothing in the recording shows it.** A round the room refused but kept
 * spent is recorded only for a cone refusal (`refusal` records, format 3 on). After any other refused round, an empty
 * magazine can read 1/30, a changed magazine keeps the round that is not there, and the spares can read 2 when there are
 * none. It lasts until his next spawn. The cure is the recorder naming those rounds (LATER 3235).
 */
export const SEAT_HUD_ADAPTATION = 'a replay\'s player\'s view shows the watched seat\'s own HUD, rebuilt from the recording' as const;

/** How much farther than the pickup's reach a body may stand at the snapshots around a pickup and still be its taker, units: about two snapshots' run. An adaptation: it only widens "not known". */
export const SEAT_HUD_REACH_SLACK_ADAPTATION = 12;

/** The ammunition box's numbers, as `HudSources.magazine` takes them. */
export interface SeatAmmo { rounds: number; capacity: number; spare: number; reloading: boolean; magsHidden?: boolean }

/** What the watched player's HUD shows at a tick (`ReplayClient.seatHud`). */
export interface SeatHud {
  id: number;
  /** The item in his hand by id: the snapshot's `hand` when it names one, else its `weapon`; null for none (255). */
  item: number | null;
  /** That item's magazine and spares; null where the recording does not settle them. */
  ammo: SeatAmmo | null;
  yaw: number;
  /** His feet on the ground plane, x and z. */
  position: [number, number];
  stance: 'stand' | 'crouch' | 'prone';
  /** Seconds of the recording since he took that stance; null past `SEAT_STANCE_WINDOW_S` or with none taken in it. */
  stanceAge: number | null;
}

/** How far back a stance's change is looked for, seconds: longer than its word shows (`../hudLayout` `STANCE_FADE`, 1.98 s). */
export const SEAT_STANCE_WINDOW_S = 2;

type Op = { tick: number } & (
  | { op: 'spawn'; kit: readonly number[] | null; kept: boolean }
  | { op: 'gone' }
  | { op: 'round'; weapon: number; seq: number | null }
  | { op: 'refused'; slot: 0 | 1; seq: number }
  | { op: 'reload'; weapon: number }
  | { op: 'throw'; kind: string }
  | { op: 'claim'; kit: readonly number[]; drop: DropWire | null; feet: readonly number[] }
  | { op: 'bundle'; entries: readonly BundleEntryWire[] | null; left: readonly BundleEntryWire[]; sure: boolean }
  | { op: 'mount'; on: boolean }
);

/** One life's kit as the fold holds it. */
interface Life {
  loadout: Loadout;
  records: readonly [WeaponRecord, WeaponRecord];
  mags: [MagazineRing, MagazineRing];
  rounds: KitRounds;
  equipment: EquipmentSlots;
  /** Whether each firearm slot's ring is settled by the recording, and the equipment's (throwables, charges, launched rounds). */
  known: [boolean, boolean];
  equipmentKnown: boolean;
  /** Items carried in two slots with one of them used: which one is not recorded. */
  split: Set<string>;
  pull: { slot: 0 | 1; key: string; rays: number; spent: boolean } | null;
  mounted: boolean;
}

interface SeatOps { ops: Op[]; ticks: number[]; at: number; table: KitTable | null; life: Life | null }
interface SnapAt { tick: number; bodies: readonly BodyState[] }

const itemOf = (b: BodyState): number => (b.hand ? b.hand : b.weapon);
const aliveOf = (b: BodyState): boolean => (b.flags & BodyFlag.Alive) !== 0;
/** The first index whose tick is past `tick`. */
function after(ticks: readonly number[], tick: number): number {
  let lo = 0, hi = ticks.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ticks[m]! <= tick) lo = m + 1; else hi = m; }
  return lo;
}
const total = (entries: readonly BundleEntryWire[]): string =>
  JSON.stringify(entries.filter((e) => e.count > 0).map((e) => [e.item ?? null, e.ammo, e.count]));

/**
 * The new numbers of the men who came back to a seat they had left, each with the old one: the room's own word (`joined.from`),
 * else -- an older room's -- a man leaving and another joining in one tick, as `Room.takeOver` tells it. Two men who chance to
 * do so read as one too: his count is then not shown, never wrong. A bot giving up its seat is no return.
 */
function seatTakeovers(records: readonly ReplayRecord[]): Map<number, number> {
  const out = new Map<number, number>(), bots = new Set<number>();
  let at = -1, left: number[] = [], joined: number[] = [];
  const pair = (): void => { for (const id of joined) { const old = left.find((o) => o !== id); if (old !== undefined && !out.has(id)) out.set(id, old); } };
  for (const r of records) {
    if (r.kind === 'players') { for (const p of r.players) if (p.bot) bots.add(p.id); continue; }
    if (r.kind !== 'event') continue;
    if (r.tick !== at) { pair(); at = r.tick; left = []; joined = []; }
    const ev = r.event;
    if ((ev.type === 'joined' || ev.type === 'spawn') && ev.bot) bots.add(ev.id);
    if (ev.type === 'left' && !bots.has(ev.id)) left.push(ev.id);
    else if (ev.type === 'joined' && ev.from !== undefined) out.set(ev.id, ev.from);
    else if (ev.type === 'joined' && !ev.bot) joined.push(ev.id);
  }
  pair();
  return out;
}

/** A recording's seats, their operations read once and folded on asking. */
export class SeatHudLedger {
  private readonly seats = new Map<number, SeatOps>();
  private readonly snaps: SnapAt[] = [];
  private readonly snapTicks: number[] = [];
  private readonly respawn: boolean;
  private readonly tickHz: number;

  constructor(records: readonly ReplayRecord[]) {
    const head = records[0]?.kind === 'header' ? records[0].header : null;
    this.respawn = head?.rules === 'respawn';
    this.tickHz = head?.tickHz || 60;
    for (const r of records) if (r.kind === 'snap') { this.snaps.push(r); this.snapTicks.push(r.tick); }
    this.read(records);
  }

  private read(records: readonly ReplayRecord[]): void {
    const seq = new Map<number, number>();                        // a judged round's command, named just before its `shot`
    const drops = new Map<number, DropWire>();
    const turrets = new Map<number, number>();
    const bots = new Set<number>();
    /** Seats whose body the recording has shown and not yet ended (a death, a leaving, a new round). */
    const standing = new Set<number>();
    /** Seats killed since their last spawn. A round's start does not clear it: a body away from the game keeps its kit through one. */
    const died = new Set<number>();
    const takeovers = seatTakeovers(records);
    let roundTick = -1;
    const roundTicks = new Set<number>();
    for (const r of records) if (r.kind === 'event' && r.event.type === 'roundStart') roundTicks.add(r.tick);
    for (const b of this.snaps[0]?.bodies ?? []) if (aliveOf(b)) standing.add(b.id);
    const push = (id: number, op: Op): void => {
      let s = this.seats.get(id);
      if (!s) { s = { ops: [], ticks: [], at: 0, table: null, life: null }; this.seats.set(id, s); }
      s.ops.push(op); s.ticks.push(op.tick);
    };
    for (const r of records) {
      if (r.kind === 'players') { for (const p of r.players) if (p.bot) bots.add(p.id); continue; }
      if (r.kind === 'rewind') { seq.set(r.seat, r.seq); continue; }
      if (r.kind === 'refusal') {
        // The room keeps a cone-refused round spent, but for a CPU's seat (match `room.ts` `keepSpent`).
        const b = this.bodyAt(r.seat, r.tick);
        if (!bots.has(r.seat) && b) push(r.seat, { tick: r.tick, op: 'refused', slot: b.slot === 1 ? 1 : 0, seq: r.seq });
        continue;
      }
      if (r.kind !== 'event') continue;
      const ev = r.event, tick = r.tick;
      switch (ev.type) {
        case 'roundStart': drops.clear(); standing.clear(); roundTick = tick; break;
        case 'spawn': {
          if (ev.bot) bots.add(ev.id);
          const back = takeovers.get(ev.id);                      // his first spawn under the number he came back with
          takeovers.delete(ev.id);
          const kept = this.respawn && ((back !== undefined && !died.has(back)) || (standing.has(ev.id) && roundTick !== tick
            && !roundTicks.has(tick) && tick > (this.snapTicks[0] ?? 0)));
          died.delete(ev.id);
          push(ev.id, { tick, op: 'spawn', kit: ev.kit ?? null, kept });
          standing.add(ev.id);
          break;
        }
        case 'kill': push(ev.victim, { tick, op: 'gone' }); standing.delete(ev.victim); died.add(ev.victim); break;
        case 'left': push(ev.id, { tick, op: 'gone' }); standing.delete(ev.id); break;
        case 'shot': push(ev.id, { tick, op: 'round', weapon: ev.weapon, seq: seq.get(ev.id) ?? null }); seq.delete(ev.id); break;
        case 'reloadSound': push(ev.id, { tick, op: 'reload', weapon: ev.weapon }); break;
        case 'grenade': push(ev.id, { tick, op: 'throw', kind: ev.kind }); break;
        case 'turret': {
          const was = turrets.get(ev.id);
          if (was !== undefined && was !== ev.occupant) push(was, { tick, op: 'mount', on: false });
          if (ev.occupant === null) turrets.delete(ev.id);
          else if (was !== ev.occupant) { turrets.set(ev.id, ev.occupant); push(ev.occupant, { tick, op: 'mount', on: true }); }
          break;
        }
        case 'drop': {
          const was = drops.get(ev.did);
          const again = was !== undefined && was.kind === 'ammo' && ev.kind === 'ammo' && was.from === ev.from && was.at.every((n, i) => n === ev.at[i]);
          if (again) {                                            // the rest of a bundle someone walked over; the taker is not named
            const near = this.near(ev.at, tick);
            for (const id of near) push(id, { tick, op: 'bundle', entries: was.entries ?? [], left: ev.entries ?? [], sure: near.length === 1 });
          }
          drops.set(ev.did, ev);
          break;
        }
        case 'taken': {
          const drop = drops.get(ev.did) ?? null;
          drops.delete(ev.did);
          if (ev.kit) push(ev.by, { tick, op: 'claim', kit: ev.kit, drop, feet: this.bodyAt(ev.by, tick)?.feet ?? [0, 0, 0] });
          else push(ev.by, { tick, op: 'bundle', entries: drop ? drop.entries ?? [] : null, left: [], sure: true });
          break;
        }
        default: break;
      }
    }
  }

  private bodyAt(id: number, tick: number): BodyState | null {
    return this.snaps[after(this.snapTicks, tick) - 1]?.bodies.find((b) => b.id === id) ?? null;
  }

  /** The living bodies that could have taken what lies at `at`: within reach, and the slack, at the snapshot on either side. */
  private near(at: readonly number[], tick: number): number[] {
    const n = after(this.snapTicks, tick), out = new Set<number>(), reach = PICKUP_REACH_READING + SEAT_HUD_REACH_SLACK_ADAPTATION;
    for (const s of [this.snaps[n - 1], this.snaps[n]]) {
      for (const b of s?.bodies ?? []) {
        if (aliveOf(b) && Math.hypot(b.feet[0] - at[0]!, b.feet[1] - at[1]!, b.feet[2] - at[2]!) <= reach) out.add(b.id);
      }
    }
    return [...out];
  }

  /** Seat `id`'s HUD at `tick`; null with no living body of his then. `body`: his body as the page draws it, else the snapshot's. */
  at(id: number, tick: number, table: KitTable | null, body: BodyState | null = null): SeatHud | null {
    const b = body ?? this.bodyAt(id, tick);
    if (!b || !aliveOf(b)) return null;
    const item = itemOf(b), stance = STANCE_CODES[b.stance] ?? 'stand';
    const life = table ? this.lifeAt(id, tick, table) : null;
    return {
      id, item: item === 255 ? null : item, ammo: table && life ? this.ammoOf(life, b, item, table) : null,
      yaw: b.yaw, position: [b.feet[0], b.feet[2]], stance, stanceAge: this.stanceAge(id, tick),
    };
  }

  /** The time since his stance last changed, off the snapshots alone, so a seek shows the word as playing does. */
  private stanceAge(id: number, at: number): number | null {
    const tick = Math.floor(at + 1e-3);                           // whole ticks: the playing clock's fraction decides nothing at the limit
    let i = after(this.snapTicks, tick) - 1;
    const now = this.snaps[i]?.bodies.find((b) => b.id === id);
    if (!now) return null;
    for (let since = this.snapTicks[i]!; i > 0; i--) {
      const was = this.snaps[i - 1]!.bodies.find((b) => b.id === id);
      if (!was || !aliveOf(was)) return null;                     // a new body: no stance taken
      if (was.stance !== now.stance) { const age = (tick - since) / this.tickHz; return age <= SEAT_STANCE_WINDOW_S ? age : null; }
      since = this.snapTicks[i - 1]!;
      if ((tick - since) / this.tickHz > SEAT_STANCE_WINDOW_S) return null;
    }
    return null;
  }

  private lifeAt(id: number, tick: number, table: KitTable): Life | null {
    const s = this.seats.get(id);
    if (!s) return null;
    const n = after(s.ticks, tick);
    if (s.table !== table || n < s.at) {                          // another table or an earlier tick: from his last spawn again
      s.table = table; s.life = null; s.at = 0;
      for (let k = n - 1; k >= 0; k--) if (s.ops[k]!.op === 'spawn') { s.at = k; break; }
    }
    for (; s.at < n; s.at++) s.life = this.apply(s.life, s.ops[s.at]!, table);
    return s.life;
  }

  private apply(life: Life | null, op: Op, table: KitTable): Life | null {
    if (op.op === 'spawn') return lifeOf(op.kit, table, !op.kept);
    if (op.op === 'gone' || !life) return null;
    const slotOf = (weapon: number): 0 | 1 | null => (life.loadout[0] === weapon ? 0 : life.loadout[1] === weapon ? 1 : null);
    switch (op.op) {
      case 'mount': life.mounted = op.on; break;
      case 'round': {
        const slot = slotOf(op.weapon);                           // null: a turret's round, never his kit's
        if (slot !== null) spendRay(life, slot, op.seq !== null ? `s${op.seq}` : `t${op.tick}`, true);
        break;
      }
      case 'refused': spendRay(life, op.slot, `s${op.seq}`, false); break;
      case 'reload': {
        const slot = slotOf(op.weapon);
        if (slot === null || life.mags[slot].reload()) break;
        if (netRefills(op.weapon, { respawn: this.respawn })) life.mags[slot].refill();
        else life.known[slot] = false;
        break;
      }
      case 'throw': throwOne(life, op.kind, table); break;
      case 'claim': return claim(life, op, table);
      case 'bundle': bundle(life, op, table); break;
    }
    return life;
  }

  private ammoOf(life: Life, b: BodyState, item: number, table: KitTable): SeatAmmo | null {
    if (life.mounted) return null;                                // a turret's magazines are told to its occupant alone
    const kind = equipmentKind(item);
    if (kind === 'launcher') {
      const round = rocketRoundOf(item);
      if (round === null || !life.equipmentKnown) return null;
      const n = life.rounds.held().filter((h) => h.id === round).reduce((sum, h) => sum + h.rounds, 0);
      return { rounds: n, capacity: n, spare: 0, reloading: false };
    }
    if (kind === 'throwable' || kind === 'placed' || kind === 'c4') {
      const slot = [2, 3, 4].find((k) => life.loadout[k] === item);
      const mag = slot === undefined ? null : life.equipment.magazine(slot);
      if (!mag || !life.equipmentKnown || life.split.has(life.equipment.kind(slot!)!)) return null;
      return { rounds: mag.rounds, capacity: mag.capacity, spare: mag.mags, reloading: false };
    }
    const own = b.slot === 1 ? 1 : 0;
    const slot = life.loadout[own] === item ? own : life.loadout[1 - own] === item ? (1 - own) as 0 | 1 : null;
    if (slot === null || !life.known[slot] || !table.records.has(item)) return null;
    const ring = life.mags[slot];
    return {
      rounds: ring.rounds(), capacity: ring.capacity, spare: ring.shownMags(), reloading: false,
      ...(netMagsHidden(item, { respawn: this.respawn }) ? { magsHidden: true as const } : {}),
    };
  }
}

/** A spawn's kit, full (`Room.spawn`); null for a spawn that names none (before protocol 7). */
function lifeOf(ids: readonly number[] | null, table: KitTable, known: boolean): Life | null {
  const loadout = wireKit(ids);
  if (!loadout) return null;
  const records = kitRecords(table, loadout);
  return {
    loadout, records, mags: [ringFor(records[0]), ringFor(records[1])], rounds: new KitRounds(table, loadout),
    equipment: equipmentSlotsOf(loadout, table), known: [known, known], equipmentKnown: known, split: new Set(), pull: null, mounted: false,
  };
}

/** One ray of a pull: a shell's rays share their command and spend one round; refused rays spend it when all were refused. */
function spendRay(life: Life, slot: 0 | 1, key: string, fired: boolean): void {
  const pellets = pelletsOf(life.records[slot]), p = life.pull;
  const pull = p && p.slot === slot && p.key === key && p.rays < pellets ? p : { slot, key, rays: 0, spent: false };
  pull.rays++;
  life.pull = pull;
  if (pull.spent || !(fired || pull.rays >= pellets)) return;
  pull.spent = true;
  // A refused round finds an empty magazine without contradiction (`MagazineRing.fire` spends nothing); a fired one cannot.
  if (!life.mags[slot].fire() && fired) life.known[slot] = false;
}

function throwOne(life: Life, kind: string, table: KitTable): void {
  if (kind === 'Detonator') return;                               // sets the charges off, spends nothing
  const item = table.arsenal.byName.get(kind);
  if (item && equipmentKind(item.id) === 'round') {
    if (!life.rounds.ring(item.id)?.fire()) life.equipmentKnown = false;
    return;
  }
  const stacks = life.equipment.state().filter((s) => s.kind === kind);
  if (!stacks.length) return;                                     // a turret's launched round
  if (life.equipment.spend(kind) === null) { life.equipmentKnown = false; return; }
  if (stacks.length > 1) {
    if (life.equipment.totals()[kind] === 0) life.split.delete(kind); else life.split.add(kind);
  }
}

/** A weapon taken off the ground: the room's own `claimWeapon`, held against the kit the recording names after it. */
function claim(life: Life, op: Extract<Op, { op: 'claim' }>, table: KitTable): Life | null {
  const kit = pickupKitOf(life.loadout, table, (s) => life.rounds.held()[s]?.rounds ?? 0, {}, life.equipment.state());
  const got = op.drop ? claimWeapon(op.drop, { id: 0, loadout: life.loadout, records: life.records, mags: life.mags, feet: [op.feet[0]!, op.feet[1]!, op.feet[2]!], yaw: 0, kit }, table) : null;
  if (!got || 'refused' in got || got.loadout.join() !== op.kit.join()) {
    const next = lifeOf(op.kit, table, false);
    if (next) next.mounted = life.mounted;
    return next;
  }
  life.loadout = got.loadout;
  life.records = got.records;
  life.pull = null;
  if (got.slot !== null && got.ring) { life.mags[got.slot] = got.ring; life.known[got.slot] = true; }
  if (got.launcher) {                                             // as the room's `WorldDrops.take`
    life.rounds = launcherKitRounds(life.rounds, table, got.loadout, got.loadout[got.launcher.round]!, got.launcher.rounds);
    const next = equipmentSlotsOf(got.loadout, table);
    next.restoreLegacy({});
    next.restore(life.equipment.state().filter((s) => next.kind(s.slot) === s.kind));
    life.equipment = next;
  }
  return life;
}

/** A bundle walked over: the room's own transfers on a copy, taken only when they leave what the recording says was left. */
function bundle(life: Life, op: Extract<Op, { op: 'bundle' }>, table: KitTable): void {
  const forget = (): void => { life.known = [false, false]; life.equipmentKnown = false; };
  if (!op.entries) return forget();
  const mags = life.mags.map((m) => { const c = new MagazineRing(m.capacity, m.carried); c.restore(m.state()); return c; }) as [MagazineRing, MagazineRing];
  const equipment = equipmentSlotsOf(life.loadout, table);
  equipment.restore(life.equipment.state());
  const rounds = new KitRounds(table, life.loadout);
  life.loadout.forEach((_, s) => { const was = life.rounds.slotRing(s); if (was) rounds.slotRing(s)?.restore(was.state()); });
  let installed = false;
  const eq = takeEquipment(op.entries, {
    loadout: life.loadout, equipmentSlots: equipment, roundsAt: (s) => rounds.held()[s]?.rounds ?? 0,
    rounds: { at: (s) => rounds.slotRing(s), install: () => { installed = true; } },
  }, table);
  const own = ([0, 1] as const).map((s) => table.records.get(life.loadout[s])?.mags ?? life.records[s].mags) as [number, number];
  const out = transferAmmo(op.entries.filter((_, k) => !eq.granted[k]), life.records, mags, firearmsCarried(life.loadout, table), own);
  if (!out.moved && !eq.granted.some(Boolean)) { if (op.sure) forget(); return; }   // nothing for him: another took it, or the count is off
  if (!op.sure || total(out.residual) !== total(op.left)) return forget();
  life.mags = mags;
  if (installed || eq.installed.length) { life.equipmentKnown = false; return; }     // a new item: the recording names no kit after it
  life.equipment = equipment;
  life.rounds = rounds;
}
