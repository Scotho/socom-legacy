/**
 * WM-51: the team swap queue (WM.R21: the owner's ruling, a DEPARTURE from the original on his word, `SWAP_QUEUE_OWNER` in
 * `gameLobby.ts`). The original's SWITCH TEAMS moves the asker only while the other side holds fewer than 8 and does
 * nothing otherwise: the host's move `FUN_002c4290` (D:L165518-165570), called from its client-message handler
 * `FUN_002bae70` (D:L160288-160296), whose answer `FUN_002baea0` (D:L160302-160320) is sent only on a move. Here, with the
 * game's `PreMatch` made with the swap queue on, a press while the far side is full queues the asker instead; a SEAL ask
 * and a Terrorist ask trade at once, and a freed seat on a full side takes that side's oldest asker. With the queue off
 * (`PreMatch`'s default) `switchOrQueue` answers exactly the original's refusal (`sides`) and `runSwapQueue` does nothing:
 * the original one constant away.
 *
 * The match room is the `SwapRoom` (`Room.switchTeam`, `Room.tradeTeams`; in the tests the viewer's `Lobby`), the room's
 * CPU list the `SwapBots` (`RoomBots.prepareSwitch`: a human switching into a CPU-held side has priority). Headless and
 * clock-free: the caller passes `now`.
 */
import type { PreMatch, PreMatchAction, PreMatchAnswer, Side } from './gameLobby';

/** What the queue moves seats through: the match room (`Room`), or its roster (`Lobby`) in a test. */
export interface SwapRoom {
  /** A player to the other side when that side has room; the new side, or null (the original's move, `FUN_002c4290`). */
  switchTeam(id: number): Side | null;
  /** Two players on opposite sides exchange sides together; the counts never change. False when they cannot. */
  tradeTeams(a: number, b: number): boolean;
}

/** The room's CPUs, if any: a human switching into a CPU-held side has priority (`RoomBots.prepareSwitch`). */
export interface SwapBots { prepareSwitch(id: number): void }

/**
 * ROTATION-REJOIN-REFUSED (LATER 2532, GitHub issue #1094; the main controller's R2343: a browser adaptation's rule, in
 * the guarded class of the room and central's bridge twin). At a map rotation the port closes every seat 4021 and holds
 * each account's place for `MAP_REJOIN_MS_ADAPTATION` (`playlist.ts`, the port's transport); a newcomer's hello already
 * waits for those rejoins (`PendingMapRejoins.wait`). Here the same place is held against a SWITCH TEAMS move and the
 * queue's step: in the rotation's gap a side's free places are the team size less its seated players less its players
 * still to rejoin, so a move into a side with none is not made (queued, or refused `sides` with the queue off) and the
 * owed player's hello finds his side's place. A trade keeps the counts and still goes through.
 *
 * What the original does at a map change, beside it: it has no gap. GAME COMPLETE takes every console back into the same
 * game's lobby still connected, and the next map is the host's advance of the play list once after a completed game
 * (`FUN_002f8120` D:L196971, research 192 §3.8), so the host's SWITCH TEAMS move -- made only while the far side holds
 * fewer than 8 (`FUN_002c4290` D:L165516, its tests at D:L165538-165556) -- always counts every player of the game.
 * Counting a pending rejoin as seated gives back what the never-emptied seat gives. No value of the original is changed.
 *
 * ROTATION-REJOIN-QUEUED, the same hold at the hello: a member who comes back with no side waits while a kept side is still
 * owed (`game.ts` `queuedBack`, central `bridge.ts`'s mirror), at most `MAP_REJOIN_MS_ADAPTATION`, so he is not seated in an
 * owed place. The original counts a promised place as taken too: r0004 `FUN_002c6110` (D4:L174352-174379) adds the held
 * reservations to each side's players, and the join's test `FUN_002be260` (D4:L170028-170154) decides on that count
 * (a reading). The page gives a hello 30 s (`GAME_HELLO_WAIT_MS_ADAPTATION`), so the longest hold spans two of its tries.
 */
export const ROTATION_REJOIN_HOLD_ADAPTATION = 'a side place owed to a player still to rejoin after a map rotation takes no switch' as const;

/**
 * `ROTATION_REJOIN_HOLD_ADAPTATION`: whether a side has no place left for a move -- its seated players and its places owed
 * to players still to rejoin reach `teamSize`. Never with nothing owed: then the room's own rule decides alone.
 */
export function rejoinPlacesFull(seated: number, owed: number, teamSize: number): boolean {
  return owed > 0 && seated + owed >= teamSize;
}

/**
 * `ROTATION_REJOIN_HOLD_ADAPTATION`: the room and its CPUs as the swap queue moves seats through them while places are owed
 * (`sideHeld`, the caller's count by `rejoinPlacesFull`). A player whose far side is held is not switched, and no CPU
 * yields its place for him (`prepareSwitch` skipped, so none is taken out for a move that is not made); a trade, which
 * keeps the counts, and every move into a side not held are the room's and the CPUs' own, unchanged.
 */
export function rejoinHeld(room: SwapRoom & { lobby: { member(id: number): { team: Side | null } | undefined } }, bots: SwapBots | null,
  sideHeld: (side: Side) => boolean): { room: SwapRoom; bots: SwapBots | null } {
  const held = (id: number): boolean => {
    const from = room.lobby.member(id)?.team;
    return (from === 'seal' || from === 'terrorist') && sideHeld(from === 'seal' ? 'terrorist' : 'seal');
  };
  return {
    room: { switchTeam: (id) => (held(id) ? null : room.switchTeam(id)), tradeTeams: (a, b) => room.tradeTeams(a, b) },
    bots: bots && { prepareSwitch: (id) => { if (!held(id)) bots.prepareSwitch(id); } },
  };
}

/**
 * The actions a request takes, in the order they were decided (the WM-51 review's finding 2): the bots' reconcile's launch
 * alone when it made one (BOTS-LAND: never dropped); else the answer's (or, with none, the reconcile's), then the queue's
 * step's -- so a countdown the step starts after the answer's cancel (the host's call-off, then a queued move) is acted
 * after the cancel and the room runs the countdown PreMatch holds; nothing after a launch.
 */
export function actionsInOrder(answer: PreMatchAction, step: PreMatchAction, bots: PreMatchAction = null): Exclude<PreMatchAction, null>[] {
  if (bots?.kind === 'launch') return [bots];
  const first = answer ?? bots;
  if (first?.kind === 'launch') return [first];
  return [first, step].filter((a): a is Exclude<PreMatchAction, null> => a !== null);
}

/**
 * The queue's step (WM.R21): trades -- the oldest SEAL ask with the oldest Terrorist ask -- and then queued moves into a
 * side with room, each in ask order, until none is possible. Nothing while the queue cannot run
 * (`PreMatch.swapQueueRunnable`: the queue off, launched, or under the countdown). An ask whose room id is unknown
 * (`roomIdOf` null) is passed over. `action`: the host's decision once after every move (`seatChanged`), null with none.
 */
export function runSwapQueue(pre: PreMatch, room: SwapRoom, bots: SwapBots | null, roomIdOf: (accountId: number) => number | null,
  now: number): { moved: number[]; action: PreMatchAction } {
  const moved: number[] = [];
  if (!pre.swapQueueRunnable()) return { moved, action: null };
  for (let progress = true; progress;) {
    progress = false;
    const asks = pre.swapAsks()
      .map((a) => ({ ...a, roomId: roomIdOf(a.accountId) }))
      .filter((a): a is { accountId: number; team: Side; roomId: number } => a.roomId !== null);
    const seal = asks.find((a) => a.team === 'seal');
    const terr = asks.find((a) => a.team === 'terrorist');
    if (seal && terr && room.tradeTeams(seal.roomId, terr.roomId)) {
      pre.setTeam(seal.accountId, 'terrorist');
      pre.setTeam(terr.accountId, 'seal');
      moved.push(seal.accountId, terr.accountId);
      progress = true;
      continue;
    }
    for (const a of asks) {
      bots?.prepareSwitch(a.roomId);
      const team = room.switchTeam(a.roomId);
      if (!team) continue;
      pre.setTeam(a.accountId, team);
      moved.push(a.accountId);
      progress = true;
      break;
    }
  }
  return { moved, action: moved.length ? pre.seatChanged(now) : null };
}

/**
 * SWITCH TEAMS pressed (WM.R21): the original's checks first (`PreMatch.switchTeams`: the seat, the launch, a watcher, the
 * countdown, the clan lock, the 5 s repeat -- a queue press and a cancel alike). A queued seat's press cancels its ask
 * (`unqueued`). Otherwise the original's move; moved, the queue's step runs (a switch out of a full side frees a seat
 * there) and the host's decision is taken once. Not moved -- the far side full -- the ask is queued (`queued`) and the
 * step runs, or, where it cannot be queued (the queue off, a READY seat), the original's refusal (`sides`).
 */
export function switchOrQueue(pre: PreMatch, room: SwapRoom, bots: SwapBots | null, accountId: number,
  roomIdOf: (accountId: number) => number | null, now: number): PreMatchAnswer {
  const answer = pre.switchTeams(accountId, now);
  if (!answer.ok) return answer;
  if (pre.swapAsked(accountId)) {
    pre.unqueueSwap(accountId);
    return { ok: false, reason: 'unqueued', action: null };
  }
  const roomId = roomIdOf(accountId);
  if (roomId === null) return { ok: false, reason: 'seat', action: null };
  bots?.prepareSwitch(roomId);
  const team = room.switchTeam(roomId);
  if (team) {
    pre.setTeam(accountId, team);
    const step = runSwapQueue(pre, room, bots, roomIdOf, now);
    // the decision once (LOBBY-REDECIDE, FUN_002c57d0): the step's when it moved anyone, else the switch's own
    return { ok: true, action: step.moved.length ? step.action : pre.seatChanged(now) };
  }
  if (!pre.queueSwap(accountId)) return { ok: false, reason: 'sides', action: null };
  const step = runSwapQueue(pre, room, bots, roomIdOf, now);
  if (step.moved.includes(accountId)) return { ok: true, action: step.action };
  return { ok: false, reason: 'queued', action: step.action };
}
