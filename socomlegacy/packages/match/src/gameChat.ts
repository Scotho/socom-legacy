/**
 * SA-7a (the server split): the game line's pure rules -- the cut and the scopes -- moved here from central's chat
 * service (`packages/central/src/chat.ts`, SVC-18 / SVC-19), which re-exports every name unchanged, so the game's match
 * process (`./game.ts`) and central's bridge read one source. Nothing in them changed with the move; their readings are
 * web research 263 §1-§3 and 266 §3.1 as before.
 */

/** The Medius chat field (`ChatMessage` +0x30, `ChatFwdMessage` +0x40): 64 bytes (desktop@be557831 `RT.Common/Constants.cs:34`). */
export const CHAT_MESSAGE_FIELD = 64;

/**
 * The longest line the console sends: 63 characters. It copies 64 bytes into the field and zeroes the last
 * (`FUN_002f4860` D:L194556-194558, again in `FUN_002f4ba0` D:L194694-194697), so a line of 64 or more characters --
 * the briefing room's keyboard takes up to 99 bytes (research 119 §5) -- goes out as its first 63; the game lobby's
 * keyboard stops at 63 (`ChatSkb` 63 / 63). Our Horizon forwards at most 63 too (`ChatClamp.Fit(.., 64)`).
 */
export const CHAT_LINE_CHARS = CHAT_MESSAGE_FIELD - 1;

/**
 * CHAT_PRINTABLE_ADAPTATION (OT.R26, hardening): a character outside printable ASCII becomes '?' before the cut -- all
 * but one. The console's keyboard produces printable ASCII only; a page could send anything. The rule is the desktop's
 * own clamp of what its Horizon forwards (desktop@be557831 `Server.Medius/Medius/ChatClamp.cs:22-50`, a local fix, not
 * Horizon's). R4P-324 (web research 263 §3a): the one byte the original's client itself puts past 0x7e is admitted --
 * r0004's `Censor` (0x00311fc0) writes 0xb2 over the `C` of every typed `#C` before the room line, the whisper and the
 * game line leave (the client's rewrite, ui `censorHashC`), carried as U+00B2. What the original's text filter (Lobby
 * 0x98) or Sony's server did with such bytes is unread.
 */
export const CHAT_PRINTABLE_ADAPTATION = 'outside 0x20-0x7e becomes ?, but 0xb2, which r0004 Censor writes for a typed #C' as const;

/**
 * SVC-19 (web research 266 §3.1): the game line's scope, its message's second short (`puVar2[1]`). The sender's
 * `FUN_002ba870` (D:L160079-160102) leaves it 0 -- "(All)" -- unless the `ChatRecipient` valve (S:0x3f26e8, the chat
 * keyboard's TEAM/ALL key, `Recip`; research 119 §2) is non-zero; then 1 when its side passes `FUN_002c31a0`, else 2 when
 * it passes `FUN_002c3080`, else 3 when it is a spectator (`FUN_002c2fa0` -> `FUN_002f6d00`: `JoinAsSpectator`
 * S:0x3f5730 or `DAT_004413d8`). The two side tests compare the team word `DAT_00441470` with the SEALs' and the
 * Terrorists' words (0x40000001 / 0x80000100, swapped together by `DAT_004412d8`, research 189 §2: `FUN_002c32e0` /
 * `FUN_002c32c0` D:L164779-164800), so 1 is the SEALs', 2 the Terrorists' whichever way the swap stands; a spectator's
 * word is 0x10000 (`FUN_002c3330(0x10000)` D:L159276, D:L159343, D:L166262), neither side's. The port keys the sides by
 * name: a seat with a side is that side's, one with none (the room's spectator) the spectators'.
 */
export const GAME_CHAT_SCOPE = { all: 0, seals: 1, terrorists: 2, spectators: 3 } as const;
export type GameChatScope = (typeof GAME_CHAT_SCOPE)[keyof typeof GAME_CHAT_SCOPE];
/** A seat's side for the scopes: the room's, null for a spectator. */
export type GameChatSide = 'seal' | 'terrorist' | null;

/** The scope the sender gives its line (`FUN_002ba870` D:L160079-160102): `team` is `ChatRecipient` non-zero. */
export function gameChatScope(team: boolean, side: GameChatSide): GameChatScope {
  if (!team) return GAME_CHAT_SCOPE.all;
  return side === 'seal' ? GAME_CHAT_SCOPE.seals : side === 'terrorist' ? GAME_CHAT_SCOPE.terrorists : GAME_CHAT_SCOPE.spectators;
}

/**
 * Whether a receiver keeps a line of that scope (`FUN_002ba9d0` D:L160137-160145): scope 0 always; 1, 2 and 3 only when
 * its own `FUN_002c31a0`, `FUN_002c3080` or `FUN_002c2fa0` passes. No life test: the team word alone decides, so the dead
 * take their side's lines and the living the dead's.
 */
export function gameChatReaches(scope: GameChatScope, side: GameChatSide): boolean {
  if (scope === GAME_CHAT_SCOPE.all) return true;
  return scope === gameChatScope(true, side);
}

/**
 * ROUND-CHAT (V21.R15a; plan `2026-11-13-round-chat.md`, RC.R1): **a browser adaptation beside OT.R48**, with no
 * original -- the original sends no open line in a round (the round's keyboard text is the `/w` whisper alone, research
 * 266 §3.1 and §3.9), so this rule is the owner's, not the game's. A seat for the round's rule: its side (null for a
 * spectator) and whether its body is alive. A spectator always counts as dead.
 */
export interface RoundChatSeat { side: GameChatSide; alive: boolean }

/** Dead for the round's rule: not alive, or a spectator (side null) whatever its body. */
function roundChatDead(seat: RoundChatSeat): boolean {
  return seat.side === null || !seat.alive;
}

/**
 * ROUND-CHAT (V21.R15a, the owner, 2026-11-13; a browser adaptation beside OT.R48, no original): whether a line sent IN A
 * ROUND (the room's play / expired / decided) reaches a receiver. The server decides from the sender's and the
 * receiver's side and life and the `/team` flag (`team`); outside a round the original's rule stays (`gameChatScope` /
 * `gameChatReaches`). Dead is not alive or a spectator.
 * - a LIVING sender's plain line: his living teammates and every dead receiver (both sides and the spectators);
 * - a living sender's `/team` line: his whole side, living or dead;
 * - a DEAD sender's plain line: every dead receiver (both sides) and the spectators;
 * - a dead sender's `/team` line: the dead of his side only;
 * - a SPECTATOR's plain line: every dead receiver and the spectators; its `/team` line: the spectators only.
 * So nothing a dead player or a spectator sends reaches a living player, and no line goes from the living to a living
 * enemy. In a round every relay also sends the line back to its sender, as the server judged it (central `bridge.ts`
 * :936, `game.ts` :910, `forgeGame.ts` :655), and the sender's page draws no line of its own: the receivers above are
 * whom it reaches beside the sender.
 */
export function roundChatReaches(sender: RoundChatSeat, team: boolean, receiver: RoundChatSeat): boolean {
  const receiverDead = roundChatDead(receiver);
  if (sender.side === null) return team ? receiver.side === null : receiverDead;
  if (!roundChatDead(sender)) return team ? receiver.side === sender.side : receiverDead || receiver.side === sender.side;
  return team ? receiverDead && receiver.side === sender.side : receiverDead;
}

/**
 * ROUND_CHAT_RATE_ADAPTATION (V21.R15a "an open line is rate-limited"; a browser adaptation, no original): a seat may have
 * at most `lines` game lines relayed in any `perMs` window; a line over it is dropped silently (no refusal, nothing sent
 * back -- and since in a round the page draws no line of its own, waiting for the relay's echo, a sender over the limit
 * sees nothing of that line). It binds every `chat` a relay takes, in a round and
 * in the game lobby alike: no chat-specific limit existed before it (the relays forwarded every line), and one limit
 * keeps a flood out of both. A line the cut sends nothing for (`chatCut` null) is not counted.
 */
export const ROUND_CHAT_RATE_ADAPTATION = { lines: 5, perMs: 10_000 } as const;

/**
 * The per-seat sliding window of `ROUND_CHAT_RATE_ADAPTATION` (product track, the adaptation's helper), keyed by whatever
 * the relay keys its seats by (an account, a forge lobby's key). `take` answers whether the seat may send now and, when
 * it may, counts the line; a refused line is not counted.
 */
export class ChatRateLimit<K> {
  private readonly sent = new Map<K, number[]>();
  constructor(private readonly limit: { readonly lines: number; readonly perMs: number } = ROUND_CHAT_RATE_ADAPTATION) {}

  take(key: K, now: number): boolean {
    const kept = (this.sent.get(key) ?? []).filter((t) => now - t < this.limit.perMs);
    if (kept.length >= this.limit.lines) { this.sent.set(key, kept); return false; }
    kept.push(now);
    this.sent.set(key, kept);
    return true;
  }

  /** The seat gone: its window forgotten. */
  forget(key: K): void {
    this.sent.delete(key);
  }
}

/**
 * The line as the console sends it, or null when it sends none: a line with no character but spaces, or opening `$~`, is
 * never sent (`FUN_00281d40` D:L128300-128313); else every character outside printable ASCII but U+00B2 (r0004's
 * `Censor` byte for a typed `#C`, R4P-324) becomes '?' (`CHAT_PRINTABLE_ADAPTATION`) and the line is cut to its first
 * `CHAT_LINE_CHARS`.
 */
export function chatCut(text: string): string | null {
  if (text.startsWith('$~') || !/[^\t\n\v\f\r ]/.test(text)) return null;
  // Per UTF-16 unit, as the desktop's clamp maps (a surrogate pair is two '?': a cut never splits one); 0xb2 kept.
  return text.replace(/[^\x20-\x7e\u00b2]/g, '?').slice(0, CHAT_LINE_CHARS);
}
