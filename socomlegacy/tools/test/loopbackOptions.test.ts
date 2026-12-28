import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * P34 (F2), the online-parity sweep's class F guard (2026-11-02): a loopback seam -- what the solo page's room is handed
 * differs from what the server hands a game's room. A product-track guard: it reads source text and changes nothing the
 * game does.
 *
 * The two sets of `RoomOptions` keys (`packages/match/src/room.ts`), read off the syntax tree (`ts.createSourceFile`, no
 * program) -- an object literal's properties, shorthand and methods, and the object literals it spreads (through a
 * `?:`, a `&&` and parentheses):
 * - **the test room's solo room** (`packages/viewer/src/net/loopback.ts`, `LoopbackMatch`): the literal it builds its
 *   `Room` with (`now`, `rules`, `solo`), and what reaches it through `...room` -- the keys `viewer/src/main.ts` hands
 *   `new LoopbackMatch(...)` and the playtest's `setLoopbackDefaults` (`viewer/src/playtestSession.ts`), less the keys the
 *   constructor takes for itself (its destructure: `auto`, `kits`, `world`, ...);
 * - **a game's room on the server** (`packages/match/src/server.ts` `makeRoom`: `{ ...this.opts.room, ...opts }` and
 *   `recording`'s): the game server's `room` (`packages/match/src/matchProcess.ts`), the game's `roomOptions`
 *   (`packages/match/src/game.ts`), and `recording`'s return (`recorder`).
 *
 * The two must be equal but for `DIVERGENT`, a key a side lacks with its reason: a ruling, an instrument, a stand-in,
 * or -- for a divergence open as a key -- `todo`, the sweep's row, reported as a `test.todo` (none today). The sweep's
 * class F rows are in `OUTSIDE`: those that are no `RoomOptions` key (DMA-1's NetPage deps, DMA-5's world follow, MS-2's
 * clips, MS-3's free walk (ruled), BO-2's map list, BO-3's bomb candidates), and RS-1 (ruled) and RS-3 (P32, central's), whose
 * keys are plain `DIVERGENT` lines; each still open is a `test.todo`. Fails: a key one side passes and the other does not
 * with no `DIVERGENT` line, a `DIVERGENT` line whose key both pass now (or neither), a key on the wrong side, or a
 * spread the reader cannot read.
 */

const root = resolve(import.meta.dirname, '../..');
const src = (...p: string[]): string => readFileSync(join(root, 'packages', ...p), 'utf8');

function parse(text: string, file = 'x.ts'): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function unwrap(e: ts.Expression): ts.Expression {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  return n;
}

/**
 * An object literal's keys, and those of the object literals it spreads (both arms of `?:`, the right of `&&`). Any other
 * spread -- a variable, a call, a property -- throws, so a key cannot slip past unread, unless its text is in `read`: a
 * spread the caller reads elsewhere (loopback.ts's `...room`, its callers' keys).
 */
export function objectKeys(o: ts.ObjectLiteralExpression, read: readonly string[] = []): string[] {
  const out: string[] = [];
  const spread = (e: ts.Expression): void => {
    const n = unwrap(e);
    if (ts.isObjectLiteralExpression(n)) out.push(...objectKeys(n, read));
    else if (ts.isConditionalExpression(n)) { spread(n.whenTrue); spread(n.whenFalse); }
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) spread(n.right);
    else if (!read.includes(n.getText())) throw new Error(`a spread this guard cannot read: ...${n.getText()} -- read its keys, or name it read elsewhere`);
  };
  for (const p of o.properties) {
    if (ts.isSpreadAssignment(p)) spread(p.expression);
    else if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.push(p.name.text);
  }
  return out;
}

function find<T extends ts.Node>(sf: ts.SourceFile, pick: (n: ts.Node) => T | undefined): T[] {
  const out: T[] = [];
  const visit = (n: ts.Node): void => { const t = pick(n); if (t) out.push(t); ts.forEachChild(n, visit); };
  visit(sf);
  return out;
}

/** The object literal argument `i` of every `new <cls>(...)` in a text. */
function newArgs(text: string, cls: string, i: number): ts.ObjectLiteralExpression[] {
  return find(parse(text), (n) => {
    if (!ts.isNewExpression(n) || n.expression.getText() !== cls) return undefined;
    const a = n.arguments?.[i];
    return a && ts.isObjectLiteralExpression(unwrap(a)) ? unwrap(a) as ts.ObjectLiteralExpression : undefined;
  });
}

/** The object literals returned by a named method or function (its `return { ... }` and an arrow's body). */
function returned(text: string, name: string): ts.ObjectLiteralExpression[] {
  const out: ts.ObjectLiteralExpression[] = [];
  for (const f of find(parse(text), (n) => ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name?.getText() === name ? n : undefined))) {
    const visit = (n: ts.Node): void => {
      if (ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(unwrap(n.expression))) out.push(unwrap(n.expression) as ts.ObjectLiteralExpression);
      if (!ts.isFunctionLike(n) || n === f) ts.forEachChild(n, visit);
    };
    visit(f);
  }
  return out;
}

/** The arguments of every `<fn>(...)` call whose argument is an object literal or an arrow returning one. */
function callObjects(text: string, fn: string): ts.ObjectLiteralExpression[] {
  const out: ts.ObjectLiteralExpression[] = [];
  for (const c of find(parse(text), (n) => (ts.isCallExpression(n) && n.expression.getText() === fn ? n : undefined))) {
    for (const a of c.arguments) {
      const e = unwrap(a);
      if (ts.isObjectLiteralExpression(e)) out.push(e);
      else if (ts.isArrowFunction(e)) {
        const visit = (n: ts.Node): void => {
          if (ts.isReturnStatement(n) && n.expression) {
            const r = unwrap(n.expression);
            const add = (x: ts.Expression): void => { const y = unwrap(x); if (ts.isObjectLiteralExpression(y)) out.push(y); else if (ts.isConditionalExpression(y)) { add(y.whenTrue); add(y.whenFalse); } };
            add(r);
          }
          if (!ts.isFunctionLike(n) || n === e) ts.forEachChild(n, visit);
        };
        visit(e);
      }
    }
  }
  return out;
}

/** The solo room's keys (see the file's doc). */
export function loopbackKeys(): Set<string> {
  const loop = src('viewer', 'src', 'net', 'loopback.ts');
  const lsf = parse(loop);
  // The constructor's own keys: its destructure of `{ ...defaults, ...opts }` (`const { auto = true, ..., ...room } = ...`).
  const own = new Set<string>();
  for (const d of find(lsf, (n) => (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.name.elements.some((e) => e.dotDotDotToken && e.name.getText() === 'room') ? n.name : undefined))) {
    for (const e of d.elements) if (!e.dotDotDotToken) own.add((e.propertyName ?? e.name).getText());
  }
  if (own.size === 0) throw new Error('loopback.ts: the constructor\'s destructure of its options was not found');
  const built = newArgs(loop, 'Room', 2);
  if (built.length !== 1) throw new Error(`loopback.ts: ${built.length} \`new Room\` option literals, expected 1`);
  const keys = new Set(objectKeys(built[0]!, ['room']));
  const callers = [...newArgs(src('viewer', 'src', 'main.ts'), 'LoopbackMatch', 2), ...callObjects(src('viewer', 'src', 'playtestSession.ts'), 'setLoopbackDefaults')];
  if (callers.length < 2) throw new Error('main.ts\'s LoopbackMatch or playtestSession\'s setLoopbackDefaults was not found');
  for (const o of callers) for (const k of objectKeys(o)) if (!own.has(k)) keys.add(k);
  return keys;
}

/** A game room's keys on the server (see the file's doc). */
export function serverKeys(): Set<string> {
  const server = src('match', 'src', 'server.ts');
  if (!/const merged = \{ \.\.\.this\.opts\.room, \.\.\.opts \};/.test(server)) throw new Error('server.ts makeRoom: `{ ...this.opts.room, ...opts }` was not found');
  const keys = new Set<string>();
  const room = find(parse(src('match', 'src', 'matchProcess.ts')), (n) => (ts.isPropertyAssignment(n) && n.name.getText() === 'room' && ts.isObjectLiteralExpression(n.initializer) ? n.initializer : undefined));
  const game = returned(src('match', 'src', 'game.ts'), 'roomOptions');
  const recording = returned(server, 'recording');
  if (room.length !== 1 || game.length !== 1 || recording.length === 0) throw new Error(`server's room options: ${room.length} matchProcess.ts room, ${game.length} game.ts roomOptions, ${recording.length} recording`);
  for (const o of [...room, ...game, ...recording]) for (const k of objectKeys(o)) keys.add(k);
  return keys;
}

/** The sweep's class F rows (section 1 of `agent-mail/handoffs/2026-11-02/online-parity-sweep.md`). */
type Row = 'DMA-1' | 'DMA-5' | 'MS-2' | 'MS-3' | 'RS-1' | 'RS-3' | 'BO-2' | 'BO-3';
interface Divergent { only: 'server' | 'loopback'; why: string; todo?: Row }

/** Today's divergent keys (main `e181bf6c3`, 2026-11-02), each with the side that passes it and why the other does not. */
export const DIVERGENT: Record<string, Divergent> = {
  // The loopback's own.
  now: { only: 'loopback', why: 'the page\'s clock (performance.now); the server takes the default Date.now -- the same ticks, another epoch' },
  solo: { only: 'loopback', why: 'the solo room\'s own branches (SOLO_ROUND_PLACEHOLDER and the rows RS-0 lists); P33 counts them' },
  soloKit: { only: 'loopback', why: 'the developer\'s kit (`loadouts.devKit`), a test-room instrument' },
  soloSide: { only: 'loopback', why: 'TESTROOM-SIDE: the test room\'s `?side=terrorist` seats its one player a Terrorist (`viewer/src/testroomSide`), a dev affordance; a server room seats by its own rule' },
  onActionMiss: { only: 'loopback', why: 'a development build\'s disc check (`__room.lastActionMiss`), an instrument' },
  lookRate: { only: 'loopback', why: 'free look in the solo practice room (RB-2/RB-9, OT.R114; reviewed: \'free\' only when solo, CPU seats and server rooms \'law\')' },
  chargeCopyOwn: { only: 'loopback', why: 'S2U-285 (CHARGE_COPY_OWN_ADAPTATION): the solo test room\'s instrument (`&minecopy`), the placer\'s own charge judged as the original judges another player\'s online; no server room reads it' },
  // The server's game room's own: the lobby, the bots, central.
  idleKickMs: { only: 'server', why: 'W3.R13: the idle kick is the online rule, the original has none (RS-5)' },
  serverName: { only: 'server', why: 'the operator\'s server name: no server offline' },
  combatReport: { only: 'server', why: 'INT.R5\'s playtest instrument, switched by the server\'s environment' },
  heldLaunch: { only: 'server', why: 'the lobby\'s launch starts round 1 (RS-2, ruled); solo starts at once' },
  loneStart: { only: 'server', why: 'RESPAWN-LONE-START (RESPAWN_LONE_START_ADAPTATION): a game lobby\'s held respawn room takes one seat for both sides seated; the solo room has no lobby launch and starts at once with its one seat (SOLO_ROUND_PLACEHOLDER)' },
  fixedNames: { only: 'server', why: 'the lobby\'s names, held for the game' },
  lobbyPark: { only: 'server', why: 'LATER 752 (LOBBY_PARK_MS_ADAPTATION): a game lobby parks a dropped seat before its launch; the test room has no lobby' },
  voiceMuted: { only: 'server', why: 'LATER 1971: a mute by a moderator covers voice -- the moderation of central answers it through the bridge; the test room has no moderation and nobody to mute' },
  hostSeat: { only: 'server', why: 'the breach point goes to the lobby\'s host-role holder (`room.ts`, `RoomOptions.hostSeat`); the test room has no lobby and no host role' },
  maxPlayers: { only: 'server', why: 'CREATE GAME\'s seats; the test room seats one player' },
  maxSpectators: { only: 'server', why: 'CREATE GAME\'s spectator slots; none offline' },
  seatClaims: { only: 'server', why: 'SEAT_CLAIM_ADAPTATION: a game\'s claims closed in clan games; the solo room has no watcher' },
  onPromoted: { only: 'server', why: 'SEAT_CLAIM_ADAPTATION: central marks a promoted seat a player; no central offline' },
  onSeatHeld: { only: 'server', why: 'SEAT_CLAIM_ADAPTATION: central counts a held seat a player\'s from the hold; no central offline' },
  waitingLine: { only: 'server', why: 'HS-033, WAITING_LINE_ADAPTATION: the line over a game\'s map change; no spectators and no rotation offline' },
  onDemoted: { only: 'server', why: 'HS-033: a player moved out for idling told to the pre-match; no queue offline' },
  mayPlay: { only: 'server', why: 'HS-033, SEAT_CLAIM_ADAPTATION: central\'s word on who may take a player\'s place; no central offline' },
  onClaimQueued: { only: 'server', why: 'SEAT_CLAIM_ADAPTATION: a queued claim lets a CPU yield (BTL.R8); no lobby bots offline' },
  allowFriendlyFire: { only: 'server', why: 'CREATE GAME\'s FF bit; the solo room is off, the create-game default (DHD-3, refuted)' },
  eqLimit: { only: 'server', why: 'CREATE GAME\'s weapon restriction; the test room has no CREATE GAME (none)' },
  bans: { only: 'server', why: 'ROOM-BANS (ROOM_BANS_ADAPTATION, research 463): CREATE GAME\'s CUSTOM bans; the test room has no CREATE GAME (none)' },
  countdownOver: { only: 'server', why: 'HELD_SIDE_STARTS_NOTHING_ADAPTATION: a game lobby\'s countdown over a side of held seats only is called off; the test room has no lobby' },
  beforeStep: { only: 'server', why: 'the lobby\'s bots step with the room (RS-12: FF.R3/R8/R9, BTL.R10)' },
  beforeRoundStart: { only: 'server', why: 'the lobby\'s bots at a round\'s start (RS-12)' },
  botReplacementSlots: { only: 'server', why: 'the lobby\'s bots (RS-12)' },
  humanJoinSide: { only: 'server', why: 'an FF lobby\'s join side (RS-12, FF.R9)' },
  onTooManyPlayers: { only: 'server', why: 'LATER 1800 (TOO_MANY_PLAYERS_LINE_ADAPTATION): the log line for the operator when a lobby refuses a full forced side; the solo room has no lobby, forces no side and refuses nobody' },
  handOver: { only: 'server', why: 'a seat\'s account across the game\'s rooms (central)' },
  onRoundStart: { only: 'server', why: 'the game\'s report to central' },
  onRoundOver: { only: 'server', why: 'the results to central (BTL.R10)' },
  onRemoved: { only: 'server', why: 'a vote ban\'s report to central' },
  onAbandon: { only: 'server', why: 'the lobby re-opened when the match is abandoned (RS-4: solo never abandons, SOLO_ROUND_PLACEHOLDER)' },
  closeAtMatchEnd: { only: 'server', why: 'OBF-4: the host\'s pending update closes the game' },
  onMatchReturn: { only: 'server', why: 'the lobby and the playlist after GAME COMPLETE; solo starts the next match at once (RS-6)' },
  // The round's shape: the solo room's own stand-ins (RS-1, RS-3 -- not open gaps here; see OUTSIDE).
  roundSeconds: { only: 'server', why: 'CREATE GAME\'s round length; the solo room plays the room\'s defaults, which are CREATE GAME\'s' },
  maxRounds: { only: 'server', why: 'CREATE GAME\'s round count; the solo room plays the room\'s defaults, which are CREATE GAME\'s' },
  loadBarrierS: { only: 'server', why: 'the load barrier holds round 1 for every load; solo round 1 starts at once (SOLO_ROUND_PLACEHOLDER; RS-1)' },
  onLoadHold: { only: 'server', why: 'the load barrier\'s end (the bots, the launch report); none solo (SOLO_ROUND_PLACEHOLDER; RS-1)' },
  onLoadEvent: { only: 'server', why: 'IP3\'s measurement instrument (0f9117c69d, card bbXnSJNH): each step of the load hold logged; none solo (no hold, RS-1)' },
  variant: { only: 'loopback', why: 'DAY-7b/#1146: a server room gets its variant beside `roomOptions`, not in it -- game.ts open and rotate and central bridge.ts open and rotate spread `variantOption(...)` into `makeRoom`, merged by server.ts (central test/bridge.test.ts holds `room.opts.variant`); the solo room is handed the variant of the map the page drew' },
  ruleHost: { only: 'server', why:'a community plugin\'s listener (2026-11-12). Absent unless that plugin loaded; the solo room has none, and an unmodded match does not pass it' },
};

/**
 * The sweep's class F rows, as this guard sees them: no `RoomOptions` key, or a key listed above that is no open gap.
 * `open`: the row still waits on a task (a `test.todo`); not open, it is ruled.
 */
export const OUTSIDE: Record<Row, { why: string; open: boolean }> = {
  'DMA-1': { open: true, why: 'the solo NetPage is not lent `world` (main.ts), so a new epoch never resets the page\'s world offline -- NetPage deps, class C.2' },
  'DMA-5': { open: true, why: 'the loopback\'s world follow is direct (`LoopbackOptions.world`), not the wire\'s epoch/revision path -- the constructor\'s own key' },
  'MS-2': { open: true, why: 'a server without MOTION_P.ZAR runs on clips === null; the loopback waits for the clips -- the constructor\'s argument' },
  'MS-3': { open: false, why: 'ruled: the free walk (`&nomatch`) is an instrument with no room (the sweep: no task, DEATH_LANDING_GETUP_PLACEHOLDER ledgered) -- no options to compare' },
  'BO-2': { open: true, why: 'CREATE GAME offers four maps; the test room every map -- the map list, not the room\'s options' },
  'BO-3': { open: true, why: 'a CPU seat is a bomb-pickup candidate on a dev-server bot lobby -- the room\'s rule, not its options' },
  'RS-1': { open: false, why: 'ruled: none (ledgered both sides, SOLO_ROUND_PLACEHOLDER and LOAD_BARRIER_TIMEOUT_PLACEHOLDER) -- DIVERGENT loadBarrierS, onLoadHold' },
  'RS-3': { open: true, why: 'P32: central placement.ts resolves a respawn game\'s 0 bytes to CLASSIC\'s defaults -- moves no room key (DIVERGENT roundSeconds, maxRounds)' },
};

describe('P34 (F2): the solo room is handed the server\'s RoomOptions keys, but for an explicit allow-list', () => {
  it('reads an object literal\'s keys through its spreads', () => {
    const lit = (text: string): ts.ObjectLiteralExpression =>
      find(parse(text), (n) => (ts.isObjectLiteralExpression(n) && n.parent && ts.isVariableDeclaration(n.parent) ? n : undefined))[0]!;
    expect(objectKeys(lit("const o = { a: 1, b, c() {}, ...(x ? { d: 1 } : {}), ...(y && { e: 2 }), ...{ f: 3 } };"))).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    // A spread it cannot read fails, never dropped -- but one the caller names as read elsewhere (loopback.ts's `...room`).
    expect(() => objectKeys(lit('const o = { a: 1, ...rest };'))).toThrow(/rest/);
    expect(() => objectKeys(lit('const o = { a: 1, ...(x ? rest : {}) };'))).toThrow(/rest/);
    expect(() => objectKeys(lit('const o = { a: 1, ...f() };'))).toThrow(/f\(\)/);
    expect(objectKeys(lit('const o = { a: 1, ...room };'), ['room'])).toEqual(['a']);
  });

  const loop = loopbackKeys(), server = serverKeys();

  it('reads both sides: the loopback\'s literal and the game\'s roomOptions', () => {
    for (const k of ['now', 'rules', 'solo']) expect(loop.has(k), k).toBe(true);
    for (const k of ['rules', 'heldLaunch', 'idleKickMs', 'recorder']) expect(server.has(k), k).toBe(true);
  });

  it('every key one side passes and the other does not is listed, on its side', () => {
    const only = (a: Set<string>, b: Set<string>): string[] => [...a].filter((k) => !b.has(k)).sort();
    const unlisted = [
      ...only(server, loop).filter((k) => DIVERGENT[k]?.only !== 'server').map((k) => `server only: ${k}`),
      ...only(loop, server).filter((k) => DIVERGENT[k]?.only !== 'loopback').map((k) => `loopback only: ${k}`),
    ];
    expect(unlisted, 'a RoomOptions key one side passes alone: hand it to the other, or list it in DIVERGENT with its reason').toEqual([]);
  });

  it('lists no key both sides pass now, or neither', () => {
    const stale = Object.entries(DIVERGENT).filter(([k, d]) => (d.only === 'server' ? !server.has(k) || loop.has(k) : !loop.has(k) || server.has(k)))
      .map(([k, d]) => `${k} (listed ${d.only} only; loopback ${loop.has(k)}, server ${server.has(k)})${d.todo ? ` -- ${d.todo}` : ''}`);
    expect(stale, 'a DIVERGENT line no longer divergent: remove it (its row may be closed)').toEqual([]);
  });

  it('names only RoomOptions keys', () => {
    const room = src('match', 'src', 'room.ts');
    const decl = find(parse(room), (n) => (ts.isInterfaceDeclaration(n) && n.name.text === 'RoomOptions' ? n : undefined))[0]!;
    const names = new Set(decl.members.map((m) => m.name?.getText() ?? ''));
    expect([...loop, ...server].filter((k) => !names.has(k))).toEqual([]);
    expect(Object.keys(DIVERGENT).filter((k) => !names.has(k))).toEqual([]);
  });

  for (const [k, d] of Object.entries(DIVERGENT)) if (d.todo) it.todo(`${d.todo}: ${k} -- ${d.why}`);
  for (const [row, o] of Object.entries(OUTSIDE)) if (o.open) it.todo(`${row}: ${o.why}`);
});
