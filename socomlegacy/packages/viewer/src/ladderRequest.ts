/**
 * R4-LADDER head 2 (research 391 s2.9; reading, pending review): r0004's ladder request -- the record a SEAL keeps while
 * it asks for a ladder, its 150-frame countdown, and the ladder records' occupant count and holder as one console keeps
 * them. Shared by the page's and the room's `./traversal` (one record per body).
 *
 * The original (r0004, cited `D4:L<line>` of the r0004 export; r0001's twins cited `D:L<line>`):
 * - The body's record at `+0x1328` (TickLadderRequest `FUN_005b76d0`'s base, called from the body's pre-tick at
 *   D4:L457236): `+0x1328` the kind (1, a ladder), `+0x132c` the ladder's id, `+0x1330` the state (1 asked, 3 granted; 2
 *   and any other non-zero cleared by the tick), `+0x1331` 1 at the head (the short quad), 0 at the foot, `+0x1334` the
 *   countdown (new in r0004).
 * - The body's `+0x1062`: the ladder it holds (`DAT_0041eb18`, none).
 * - The ladder's record (the table at `DAT_004446f4`): `+0x1c` the occupant count, `+0x20` the holder's id
 *   (`DAT_0041b360`, empty), `+0x24` its id.
 *
 * The port keys a ladder by its index in the map's ladder list (`@s2u/scene` `findLadders`), the same list on the page
 * and in the room; a body by its console id (`LadderNet.id`, the room's seat). `-1` is the original's empty value in each.
 * The record carries one port-only field, `seq`: the command the ask rode, which the room's grant names on the wire
 * (`ServerEvent` `climbOk`) so the page takes the grant of that ask and no other.
 */

/** `FUN_005b8920` stores 150 at `+0x1334` with each ladder request (D4:L509829 offline, D4:L509838 online). */
export const LADDER_REQUEST_WAIT = 150;

/** None: the original's empty ladder and holder values (`DAT_0041eb18`, `DAT_0041b360`). */
export const NO_LADDER = -1;

/*
 * What a console counts in a ladder's `+0x1c` for a body it does not run (head 2's review F4; research 391 s2.9): every
 * climber -- the take's mount is sent from the climber's console to every console and run there on its copy (`FUN_002bd790`
 * D4:L169587 from the foot's and head's mounts, D4:L482212, D4:L482119; its handler `FUN_002bd720`, registered at
 * D4:L167788; `FUN_0058d710` cases 5-6 D4:L486465-486470), which counts it (D4:L509617-509624). The port's page counts
 * the climbers it draws (`./ladderSight` `SEEN_LADDER_HOLD_ADAPTATION`), the room's mirror of it the same, its own bodies
 * every hold (`ownConsole`'s `others`). Was: 'own hold', a guest's own hold only (the guest-count reading, retired
 * 2026-12-16 as contradicted; research 101's R4-LADDER group).
 */

/** The body's request record, `+0x1328` (plain data, replaced or written field by field; `Traversal.keep` copies it). */
export interface LadderAsk {
  /** `+0x1330`: 0 none, 1 asked, 3 granted (2: cleared by the tick). */
  state: 0 | 1 | 2 | 3;
  /** `+0x132c`: the ladder asked for. */
  ladder: number;
  /** `+0x1331`: asked at the head (the short quad), else at the foot. */
  top: boolean;
  /** `+0x1334`: the countdown, game frames. */
  wait: number;
  /** The port's: the command the ask rode (the wire's `climbOk.seq`), 0 none. */
  seq: number;
}

export function noAsk(): LadderAsk {
  return { state: 0, ladder: NO_LADDER, top: false, wait: 0, seq: 0 };
}

/**
 * The record cleared, as `FUN_005b76d0` and `FUN_005b7640` clear it -- the state, the kind and the countdown
 * (D4:L509047-509052, D4:L509004-509006); the ladder's id and the head byte, which they leave, are cleared too (no
 * reader asks them under state 0).
 */
function clearAsk(a: LadderAsk): void {
  a.state = 0;
  a.ladder = NO_LADDER;
  a.top = false;
  a.wait = 0;
  a.seq = 0;
}

/**
 * The pending-climb test its four r0004 readers ask: the countdown at 1 or more (each passes on `+0x1334 < 1`) -- the jump
 * `FUN_00583490` (D4:L481365), the dive to prone `FUN_0058a100` (D4:L484650), the type-0 use `FUN_00599b40`
 * (D4:L493577) and the bomb drop's test r4 0x599cd0 (D4:L493637). Each asks it only under the network byte
 * (`DAT_0045d481`): offline the countdown is written and cleared within one pre-tick, and the port's countdown is above 0
 * between pre-ticks only on a body whose console asks another (`LadderNet`), so the byte's term is met by the countdown.
 */
export function climbAsked(a: LadderAsk): boolean {
  return a.wait >= 1;
}

/** One body as the ladder's functions see it: its id (`+4`), the ladder it holds (`+0x1062`) and its record. */
export interface LadderBody {
  readonly id: number;
  held: number;
  readonly ask: LadderAsk;
}

/** The ladder records one console holds: each ladder's occupant count `+0x1c` and holder `+0x20`. */
export interface LadderConsole {
  count(ladder: number): number;
  holder(ladder: number): number;
  setHolder(ladder: number, id: number): void;
}

/**
 * A body's own console as the port keeps it: the count is the body's own hold plus `others`, the other bodies' holds that
 * console counts (`./ladderSight` `LadderSight`: on a page, and on the room's mirror of it, the climbers its snapshot
 * draws, `SEEN_LADDER_HOLD_ADAPTATION`; on the host's own bodies, every other body's hold; offline, none); no holder is kept
 * (the grant's arrival empties it in the same call, `FUN_005b6fe0` D4:L508849-508853). The page's mover and the room's
 * mirror of it, the room's own bodies and an offline mover all run on it: nothing of the body's own outside the body, so a
 * re-run that lays the body back lays its hold back with it.
 */
export function ownConsole(body: { readonly held: number }, others?: (ladder: number) => number): LadderConsole {
  return {
    count: (l) => (body.held === l ? 1 : 0) + (others ? others(l) : 0),
    holder: () => NO_LADDER,
    setHolder: () => {},
  };
}

/**
 * The host's ladder records (the room's): each ladder's holder kept here, its occupant count every body's hold the host
 * runs (`count`, the room's seats' `Traversal.ladderHeld`) -- the arrival's count up and `FUN_005a3270`'s down are the
 * holds themselves, so no count outlives the body that held it.
 */
export class LadderHostRecords implements LadderConsole {
  private readonly holders = new Map<number, number>();
  constructor(private readonly occupants: (ladder: number) => number) {}
  count(ladder: number): number { return this.occupants(ladder); }
  holder(ladder: number): number { return this.holders.get(ladder) ?? NO_LADDER; }
  setHolder(ladder: number, id: number): void {
    if (id === NO_LADDER) this.holders.delete(ladder); else this.holders.set(ladder, id);
  }
  /** Every ladder held, with its holder: the room's frees walk them. */
  held(): [number, number][] { return [...this.holders]; }
}

/**
 * The eligibility the ask, the grant, the tick and the offer share (`FUN_005b7200` D4:L508920-508939, `FUN_005b76d0`
 * D4:L509066-509084, the offer `FUN_005b9ff0` D4:L510524-510550): the body holds this ladder, or holds none and the
 * ladder's count is under 1. The AI controller's further test (its vtable +0x30, then +0x38's `+0x3f4 == 7` and
 * `+0x448 & 7`) is not modelled (a bot's mount is its own ladder drive's: match `bots/ladderDrive.ts`).
 */
export function ladderEligible(body: LadderBody, con: LadderConsole, ladder: number): boolean {
  if (body.held === ladder) return true;
  return body.held === NO_LADDER && con.count(ladder) < 1;
}

/**
 * `FUN_005a3270` (D4:L498339-498357): the body's hold dropped -- `+0x1062` emptied (the held ladder's count down by one:
 * a host's count is the holds themselves, `LadderHostRecords`). Called where the ladder ends (the climb-off's end
 * D4:L487205, the step-off's D4:L487224, the slide's landing D4:L487370) and inline in the tick's refusal
 * (D4:L509030-509041) and the host's release (D4:L508901-508912).
 */
export function dropLadderHold(body: LadderBody): void {
  body.held = NO_LADDER;
}

/**
 * `FUN_005b6fe0` (D4:L508820-508883; r0001 `FUN_005b1130` D:L467579-467635, unchanged): the grant (ClimbOK) arrives for
 * the body's asked record of the same kind and ladder: a body that holds it already is granted; one that holds none takes
 * it while its count is under 1 (count up, `+0x1062` the ladder, the holder emptied, D4:L508849-508853); either way the
 * record goes to 3. Anything else leaves the record as it is. True when the record went to 3.
 */
export function ladderGrantArrives(body: LadderBody, con: LadderConsole, ladder: number): boolean {
  const a = body.ask;
  if (a.state !== 1 || a.ladder !== ladder) return false;
  if (body.held !== ladder) {
    if (body.held !== NO_LADDER || con.count(ladder) >= 1) return false;
    body.held = ladder;
    con.setHolder(ladder, NO_LADDER);
  }
  a.state = 3;
  return true;
}

/** A ladder message (`FUN_002bbb30`): 1 the ask (ClimbAsk), 4 the release r0004 adds. */
export type LadderMessage = 1 | 4;

/**
 * `FUN_005b7200` (D4:L508885-508989; r0001 `FUN_005b1350` D:L467642-467688): the host's handler of a body's ladder
 * message. True when it grants (`FUN_002bba20`, ClimbOK to the asker, D4:L508981-508984).
 * - Type 4, new in r0004 (D4:L508899-508914): when the ladder's holder is the body, the body's hold is dropped (whatever
 *   ladder `+0x1062` names: no ownership test there) and the holder emptied. Nothing is granted.
 * - Else, r0004 first clears a stale holder (D4:L508944-508952): under the eligibility, a holder that is not empty is kept
 *   only when it is the asker or a live body (`+0xf7a` 1: `alive`); then r0001's grant: eligible and the holder empty
 *   (D4:L508981) -> the holder is the asker, and the grant is sent (D4:L508982-508984). A refusal sends nothing.
 */
export function ladderHostHandles(body: LadderBody, con: LadderConsole, type: LadderMessage, ladder: number,
  alive: (id: number) => boolean): boolean {
  if (type === 4) {
    if (con.holder(ladder) === body.id) {
      dropLadderHold(body);
      con.setHolder(ladder, NO_LADDER);
    }
    return false;
  }
  if (!ladderEligible(body, con, ladder)) return false;
  const h = con.holder(ladder);
  if (h !== NO_LADDER && h !== body.id && !alive(h)) con.setHolder(ladder, NO_LADDER);
  if (con.holder(ladder) !== NO_LADDER) return false;
  con.setHolder(ladder, body.id);
  return true;
}

/**
 * `FUN_005b7640` (D4:L508993-509008; r0001 `FUN_005b14e0` D:L467692-467707): the record reset -- an asked or granted
 * record frees the ladder's holder when it is this body (on the console it runs on: the room's, the host's); the
 * state, the kind and (new in r0004, D4:L509006) the countdown are zeroed.
 */
export function releaseLadderAsk(body: LadderBody, con: LadderConsole): void {
  const a = body.ask;
  if ((a.state === 3 || a.state === 1) && con.holder(a.ladder) === body.id) con.setHolder(a.ladder, NO_LADDER);
  clearAsk(a);
}

/** What the tick hands back to its mover: the mount to run (the ladder, at the head or the foot), or nothing. */
export type LadderTick = { mount: number; top: boolean } | null;

/**
 * `FUN_005b76d0` (D4:L509016-509119; r0001 `FUN_005b1570` D:L467713-467775), once a game frame from the body's pre-tick
 * (D4:L457236):
 * - granted (3): the start is asked again (`FUN_00584cf0` at the head, `FUN_00584f20` at the foot, by `+0x1331`,
 *   D4:L509028-509029 -- r0001 mounted at once, D:L467724); refused, the body's hold is dropped and the release (type 4)
 *   sent (D4:L509030-509042); else the mount (`FUN_005b7f80`, D4:L509045). The record cleared (D4:L509047-509052).
 * - asked (1): while the body is eligible the countdown goes down by one, and at under 1 the record is cleared and the
 *   release sent (D4:L509087-509098, new in r0004); not eligible, the record is cleared (D4:L509100-509106).
 * - 2 or any other: cleared.
 * The port's commands run at 60 Hz: `frame` is whether this command is a game frame's first (`../mover`
 * `throttleFrameEnds` of the command before it), the one the countdown counts on -- 150 frames, 300 commands.
 */
export function tickLadderAsk(body: LadderBody, con: LadderConsole, frame: boolean, canStart: (top: boolean) => boolean,
  send: (type: LadderMessage, ladder: number) => void): LadderTick {
  const a = body.ask;
  if (a.state === 3) {
    const { ladder, top } = a;
    clearAsk(a);
    if (!canStart(top)) {
      dropLadderHold(body);
      send(4, ladder);
      return null;
    }
    return { mount: ladder, top };
  }
  if (a.state === 1) {
    if (!ladderEligible(body, con, a.ladder)) { clearAsk(a); return null; }
    if (!frame) return null;
    a.wait -= 1;
    if (a.wait < 1) {
      const ladder = a.ladder;
      clearAsk(a);
      send(4, ladder);
    }
    return null;
  }
  if (a.state !== 0) clearAsk(a);
  return null;
}

/**
 * `FUN_005b8920`'s ladder branch (D4:L509797-509842; r0001 `FUN_005b2620` D:L468435-468481), past the start's own test
 * (`FUN_00584cf0` / `FUN_00584f20`, D4:L509798-509811, the caller's): an asked record for this ladder already standing,
 * nothing (D4:L509814-509822). Else offline (`net` false, `DAT_0045d481` 0) the record is written and the grant made at
 * once while the count is under 1 (`FUN_005b6fe0(1, id)`, D4:L509823-509831); online the record is written and the ask
 * sent (`FUN_002bbb30`, D4:L509833-509839). The record: kind 1, the ladder, state 1, the head or foot, 150
 * (`LADDER_REQUEST_WAIT`), and the port's `seq`. `send` answers whether the grant came back within the ask (the host's
 * own body, `LadderNet.selfGrant`): then it arrives at once. True when the record stands granted (3) after the call.
 */
export function askLadder(body: LadderBody, con: LadderConsole, ladder: number, top: boolean, seq: number, online: boolean,
  send: (type: LadderMessage, ladder: number) => boolean): boolean {
  const a = body.ask;
  if (a.state === 1 && a.ladder === ladder) return false;
  if (!online && con.count(ladder) >= 1) return false;
  a.state = 1;
  a.ladder = ladder;
  a.top = top;
  a.wait = LADDER_REQUEST_WAIT;
  a.seq = seq;
  if (!online) return ladderGrantArrives(body, con, ladder);
  return send(1, ladder) && ladderGrantArrives(body, con, ladder);
}

/**
 * The console a body's ladder requests go through (`DAT_0045d481` set): absent, offline. The page's: a guest whose host
 * is the room, which reads the same commands -- `send` tells no one and answers false. The room's: its mirror of a
 * page's body, `send` the host's handler (`FUN_005b7200`) on the room's records and the grant's `climbOk` to the page; or
 * a body the room runs itself (a bot: `selfGrant`), whose grant arrives within the ask.
 */
export interface LadderNet {
  /** The body's id on the console (`+4`): the host's holder value. */
  readonly id: number;
  /** The host's grant reaches this body within its ask (the room's own bodies; `LADDER_HOST_SELF_GRANT_READING`). */
  readonly selfGrant: boolean;
  /** `FUN_002bbb30`: a message to the host; true when the host granted it. `seq`: the command it rode. */
  send(type: LadderMessage, ladder: number, seq: number): boolean;
  /**
   * The take (`Command.climbTake`): whether the host granted this body's ask for `ladder` (the room: it holds the
   * holder for it, so a take it never granted mounts nothing); absent, yes (the page, which takes only a `climbOk`).
   */
  granted?(ladder: number): boolean;
  /** The arrival taken: the host's holder emptied (the room; the arrival's own clear, D4:L508853). */
  arrived?(ladder: number): void;
  /** `FUN_005b7640` on the host's records (the room): the holder freed when it is this body. */
  release?(ladder: number): void;
}

/**
 * READING (R4-LADDER head 2, research 391 s2.9; read 2026-12-16 at head 2's review F4, reading, pending review): the
 * host's ClimbOK to its OWN body arrives within the ask -- `'within the ask'`: ClimbOK (`FUN_002bba20`) sends to the
 * asker's connection when the body is not the host's own (D4:L168430-168432) and otherwise runs the arrival
 * (`FUN_005b6fe0`) in place (D4:L168434-168436), so the host's body (the room's bots, the solo room's player) is granted
 * and mounts on the press as offline. A capture of the host's own SEAL pressing CLIMB (the mount's frame against the
 * press's) would measure it.
 */
export const LADDER_HOST_SELF_GRANT_READING = 'within the ask' as const;
