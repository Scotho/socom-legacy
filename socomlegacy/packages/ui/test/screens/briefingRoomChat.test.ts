import { describe, expect, it } from 'vitest';
import { DIALOG_EVENTS } from '../../src/dialog';
import { UiCommandHost, uiCommandRowByName } from '../../src/uiCommands';
import { UiVarManager, type UiVarValue } from '../../src/uiVars';
import { chatHiddenWords, setChatFilter } from '../../src/text/chatFilter';
import { setOwnNameDisplay } from '../../src/text/ownNameDisplay';
import type { ZAnimUiCommand } from '../../src/zanimRuntime';
import { lobbySessionStart, type ChannelListEntry } from '../../src/screens/worldOfSocomCommands';
import { MEDIUS_LOBBY_NAME_VAR } from '../../src/screens/briefingRoomCommands';
import {
  BRIEFING_ROOM_CHAT_ROWS, BriefingRoomChat, CHAT_COLOUR, CHAT_KIND, CHAT_MESSAGE_CHARS, CHAT_POLL_MS_ADAPTATION, CHAT_RECV_VAR, GAME_LOBBY_CHAT_LINES,
  GAME_LOBBY_CHAT_VAR, ROOM_CHAT_LINES, WHISPER_USAGE_TEXT, appendGameLobbyChat, gameLobbyChatLine, parseChatInput,
  type ChatFwdLine, type LobbyChatService,
  ROUND_PLAYER_NOT_FOUND_TEXT,
  CENSOR_HASH_C_READING, CHAT_OWN_LINE_AT_SEND_ADAPTATION, censorHashC,
} from '../../src/screens/briefingRoomChat';

/**
 * ONL-23's lobby-server half (web research 266 §1): `SendMediusChat` (0x27d220 -> `FUN_00281d40` D:L128201-128324 ->
 * 0x27d250 -> `FUN_002f4860` D:L194526-194590), the whisper's FindPlayer (`FUN_002f4a20` D:L194594-194651), the own line
 * (`FUN_002f4ba0` D:L194700-194707), a received ChatFwdMessage (`FUN_002f4ef0` D:L194781-194803), the screen's line
 * (`FUN_001f4d20` D:L54919-54934: `FUN_001f5020` D:L55020-55158 the room's 11 and `FUN_002f5020` D:L194822-194884 its
 * draw in state 11, else `FUN_001f4df0` D:L54939-55015 the game lobby's panel) and the poll that stands for the push
 * (`CHAT_POLL_MS_ADAPTATION`), over a fake service. Synthetic lines; nothing measured on the original running.
 */

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const room = (lobbyName: string, mediusWorldId: number): ChannelListEntry => ({
  status: 0, mediusWorldId, playerCount: 0, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName, endOfList: false,
});
const ROOMS = [room('Alpha', 1), room('Bravo', 2)];
/** A command as the disc's `send_chat` carries it: the text's variable at +8, the recipient's name at +0x10 (a C string). */
const command = (fn: string, arg: string, recipientVar: string): ZAnimUiCommand => {
  const bytes = new Uint8Array(0x30);
  for (let i = 0; i < recipientVar.length; i++) bytes[0x10 + i] = recipientVar.charCodeAt(i);
  return { anim: 'send_chat', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn, arg, loc: 0, bytes };
};
const fwd = (name: string, message: string, messageType = 0, id = 7): ChatFwdLine => ({ originatorAccountId: id, originatorAccountName: name, messageType, message });
const strings = (v: UiVarValue | undefined): string[] => (v?.type === 'array' ? v.value.map((e) => (e.type === 'string' ? e.value : `<${e.type}>`)) : []);

function rig(o: { state?: number; up?: boolean; found?: (name: string) => { status: number; accountId: number; accountName: string }; ticket?: () => string | null; censor?: (t: string) => string } = {}) {
  const uiVars = new UiVarManager();
  lobbySessionStart(uiVars);
  uiVars.set(uiVars.add(MEDIUS_LOBBY_NAME_VAR, null, 2), { type: 'string', value: 'Alpha' });
  const lobby = { up: o.up ?? true, st: o.state ?? 11, state(): number { return this.st; }, account: (): string | null => 'socomc' };
  const requests: { op: string; body: unknown }[] = [];
  const events: string[] = [];
  const names = Object.fromEntries(Object.entries(DIALOG_EVENTS).map(([k, v]) => [v, k]));
  let waiting: ChatFwdLine[] = [];
  let answer: ((lines: ChatFwdLine[]) => void) | null = null;
  let hold = false;
  const service: LobbyChatService = {
    findPlayer: (q) => { requests.push({ op: 'find-player', body: q }); return Promise.resolve(o.found?.(q.name) ?? { status: 0, accountId: 42, accountName: q.name }); },
    chat: (q) => { requests.push({ op: 'chat', body: q }); return Promise.resolve(); },
    chatLines: () => {
      requests.push({ op: 'chat-lines', body: {} });
      if (hold) return new Promise((r) => { answer = r; });
      const out = waiting; waiting = []; return Promise.resolve(out);
    },
  };
  const chat = new BriefingRoomChat({ uiVars, lobby, service, rooms: () => ROOMS, event: (k) => { events.push(names[k]!); }, ticket: o.ticket, ...(o.censor ? { censor: o.censor } : {}) });
  const host = new UiCommandHost({});
  chat.register(host);
  const set = (name: string, value: string): void => { uiVars.set(uiVars.add(name, null, 2), { type: 'string', value }); };
  /** The disc's `send_chat`: `SendMediusChat(CHATMESSAGE)` with MsgPlayer_Recipient at +0x10, CHATMESSAGE typed. */
  const send = async (text: string, recipient = ''): Promise<void> => {
    set('CHATMESSAGE', text); set('MsgPlayer_Recipient', recipient);
    const c = command('SendMediusChat', 'CHATMESSAGE', 'MsgPlayer_Recipient');
    expect(host.dispatch(c)).toMatchObject({ kind: 'table' });
    await flush(); await flush();
  };
  return {
    uiVars, lobby, chat, host, requests, events, send, set,
    deliver: (lines: ChatFwdLine[]) => { waiting.push(...lines); },
    holdPoll: (on: boolean) => { hold = on; },
    answerPoll: (lines: ChatFwdLine[]) => { answer?.(lines); answer = null; },
    panel: () => strings(uiVars.find(CHAT_RECV_VAR)?.value),
    lobbyPanel: () => strings(uiVars.find(GAME_LOBBY_CHAT_VAR)?.value),
  };
}

describe('SendMediusChat (row 48, 0x27d220): the briefing room\'s line', () => {
  it('is the table\'s row 48, ONL-23\'s, and this module\'s', () => {
    expect(BRIEFING_ROOM_CHAT_ROWS).toEqual([{ id: 48, name: 'SendMediusChat', fn: 0x27d220, task: 'ONL-23' }]);
    const row = uiCommandRowByName('SendMediusChat')!;
    expect([row.id, row.fn, row.task]).toEqual([48, 0x27d220, 'ONL-23']);
  });

  it('a room line: ChatMessage type 0 to -1 with the text (FUN_002f4860 D:L194556-194561); the own line drawn at once, "#C\\x80\\x80\\x80 name: text" (S:0x3f5648, S:0x3f5660)', async () => {
    const r = rig();
    await r.send('hello room');
    expect(r.requests).toEqual([{ op: 'chat', body: { messageType: 0, targetId: -1, message: 'hello room' } }]);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room} socomc: hello room`]);
  });

  it('the cut: 63 characters sent and drawn (the 64-byte field and its NUL, D:L194556-194558)', async () => {
    const r = rig();
    const long = 'x'.repeat(70);
    await r.send(long);
    expect(CHAT_MESSAGE_CHARS).toBe(63);
    expect(r.requests[0]!.body).toEqual({ messageType: 0, targetId: -1, message: 'x'.repeat(63) });
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room} socomc: ${'x'.repeat(63)}`]);
  });

  it('never sent: a blank line, one opening "$~" (D:L128300-128313); the lobby down sends nothing (FUN_002f4860\'s flag, +0x7d)', async () => {
    const r = rig();
    await r.send('    ');
    await r.send('$~x');
    expect([r.requests, r.panel()]).toEqual([[], []]);
    const down = rig({ up: false });
    await down.send('hello');
    expect([down.requests, down.panel()]).toEqual([[], []]);
  });

  it('a whisper typed "/w name text": FindPlayer by the name, then ChatMessage type 1 to the account found (+0x48), the own line in the whisper colour', async () => {
    const r = rig();
    await r.send('/w bob  hi there');
    expect(r.requests).toEqual([
      { op: 'find-player', body: { name: 'bob' } },
      { op: 'chat', body: { messageType: 1, targetId: 42, message: 'hi there' } },
    ]);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.whisper} socomc: hi there`]);
  });

  it('a quoted name runs to its closing quote; the keyboard\'s recipient edit (MsgPlayer_Recipient at +0x10) whispers without the /w', async () => {
    const r = rig();
    await r.send('/w "Big Bob" yo');
    await r.send('direct', 'carol');
    expect(r.requests.filter((q) => q.op === 'find-player').map((q) => q.body)).toEqual([{ name: 'Big Bob' }, { name: 'carol' }]);
    expect(r.requests.filter((q) => q.op === 'chat').map((q) => q.body)).toEqual([
      { messageType: 1, targetId: 42, message: 'yo' }, { messageType: 1, targetId: 42, message: 'direct' },
    ]);
  });

  it('no such player: MP_PLAYER_NOT_FOUND (S:0x3f5620, D:L194618) and nothing sent; a whisper to oneself draws no own line', async () => {
    const r = rig({ found: (name) => (name === 'socomc' ? { status: 0, accountId: 3, accountName: 'SOCOMC' } : { status: -998, accountId: 0, accountName: name }) });
    await r.send('/w nobody hi');
    expect([r.requests.map((q) => q.op), r.events, r.panel()]).toEqual([['find-player'], ['MP_PLAYER_NOT_FOUND'], []]);
    await r.send('/w socomc me');
    expect(r.requests.at(-1)).toEqual({ op: 'chat', body: { messageType: 1, targetId: 3, message: 'me' } });
    expect(r.panel()).toEqual([]);
  });

  it('"/w name" with no message: the usage line (S:0x3ef6d0), drawn as a universe line with no name; nothing sent', async () => {
    const r = rig();
    await r.send('/w bob');
    expect(r.requests).toEqual([]);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.universe}${WHISPER_USAGE_TEXT}`]);
  });
});

describe('parseChatInput (FUN_00281d40 D:L128225-128313)', () => {
  it('reads the /w, the name (to a space, or quoted), the text after the spaces; the line sent or not', () => {
    expect(parseChatInput('hello', null)).toEqual({ text: 'hello', recipient: null });
    expect(parseChatInput('/W  bob   hi', null)).toEqual({ text: 'hi', recipient: 'bob' });
    expect(parseChatInput('/w "a b" c', null)).toEqual({ text: 'c', recipient: 'a b' });
    expect(parseChatInput('/w bob', null)).toBe('usage');
    expect(parseChatInput('/w "bob', null)).toBe('usage');
    expect(parseChatInput('/w bob ', null)).toBeNull();                     // the name read, the text blank: not sent
    expect(parseChatInput('/wbob hi', null)).toEqual({ text: '/wbob hi', recipient: null });
    expect(parseChatInput('/w bob hi', 'carol')).toEqual({ text: '/w bob hi', recipient: 'carol' });   // a recipient named: no parse
    expect(parseChatInput('$~x', null)).toBeNull();
    expect(parseChatInput(' \t ', null)).toBeNull();
    expect(parseChatInput(null, null)).toBeNull();
  });
});

describe('the lines received (FUN_002f4ef0, the screen\'s line FUN_001f4d20)', () => {
  it('a room line arrives as one text "name: text" with no name of its own (S:0x3f5638; CHAT_LINE_ARGS_READING): "#C\\x80\\x80\\x80name: text"; a whisper in its colour, a universe line in its', () => {
    const r = rig();
    r.chat.received(fwd('bob', 'hi all'));
    r.chat.received(fwd('carol', 'psst', 1));
    r.chat.received(fwd('ops', 'restart soon', 2));
    expect(r.panel()).toEqual([
      `${CHAT_COLOUR.room}bob: hi all`, '\n', `${CHAT_COLOUR.whisper}carol: psst`, '\n', `${CHAT_COLOUR.universe}ops: restart soon`,
    ]);
  });

  it('the room keeps 11 (FUN_001f5020: past 10 the oldest dropped before the new one is added): the 12th drops the first', () => {
    const r = rig();
    for (let i = 1; i <= 12; i++) r.chat.received(fwd('bob', `line ${i}`));
    expect(ROOM_CHAT_LINES).toBe(11);
    const lines = r.panel().filter((s) => s !== '\n');
    expect(lines).toHaveLength(11);
    expect([lines[0], lines[10]]).toEqual([`${CHAT_COLOUR.room}bob: line 2`, `${CHAT_COLOUR.room}bob: line 12`]);
    expect(r.panel().filter((s) => s === '\n')).toHaveLength(10);
  });

  it('a received text cut to 63 with its name ("name: text" in the record\'s 64-byte field, FUN_0039fc60)', () => {
    const r = rig();
    r.chat.received(fwd('bob', 'y'.repeat(63)));
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}${`bob: ${'y'.repeat(63)}`.slice(0, 63)}`]);
  });

  it('per room: a room line goes to the room MEDIUS_LOBBY_NAME holds, a whisper to every room\'s list (D:L55052-55101)', () => {
    const r = rig();
    r.chat.received(fwd('bob', 'in alpha'));
    r.chat.received(fwd('carol', 'to me', 1));
    r.set(MEDIUS_LOBBY_NAME_VAR, 'Bravo');
    r.chat.drawRoom();
    expect(r.panel()).toEqual([`${CHAT_COLOUR.whisper}carol: to me`]);
    r.set(MEDIUS_LOBBY_NAME_VAR, 'Alpha');
    r.chat.drawRoom();
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}bob: in alpha`, '\n', `${CHAT_COLOUR.whisper}carol: to me`]);
  });

  it('out of state 11 (a game lobby, state 17): a room line is not drawn (D:L194797); a whisper goes to BCHATLISTVAR as "#C..name: text\\n" (FUN_001f4df0)', () => {
    const r = rig({ state: 17 });
    r.chat.received(fwd('bob', 'room line'));
    r.chat.received(fwd('carol', 'psst', 1));
    expect(r.panel()).toEqual([]);
    expect(r.lobbyPanel()).toEqual([`${CHAT_COLOUR.whisper}carol: psst\n`]);
  });
});

/**
 * PSR-6 (R4P.R11; product track, a browser adaptation with no original): the page's profanity filter, a `censor` the
 * viewer hands in (its `censorIfOn`). The room's history keeps the line as received and masks it at each draw, so the
 * switch applies to the lines already there; only a received line's message is masked, never its name, the page's own
 * line or a line with no sender.
 */
describe('PSR-6: the profanity filter (`censor`) on the received lines', () => {
  const darn = (t: string): string => t.replace(/\bdarn\b/gi, (w) => '*'.repeat(w.length));
  it('the room\'s history masked at draw time: a live toggle over the stored lines; the name, the own line and a nameless line untouched', async () => {
    let on = false;
    const r = rig({ censor: (t) => (on ? darn(t) : t) });
    r.chat.received(fwd('darn', 'darn it all'));
    await r.send('darn mine');
    r.chat.screenLine('darn notice', null, 1, CHAT_KIND.universe);
    const off = [`${CHAT_COLOUR.room}darn: darn it all`, '\n', `${CHAT_COLOUR.room} socomc: darn mine`, '\n', `${CHAT_COLOUR.universe}darn notice`];
    expect(r.panel()).toEqual(off);
    on = true;
    r.chat.drawRoom();
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}darn: **** it all`, '\n', `${CHAT_COLOUR.room} socomc: darn mine`, '\n', `${CHAT_COLOUR.universe}darn notice`]);
    expect(r.chat.roomLines()[0]!.text).toBe('darn: darn it all');   // the history keeps the line as received
    on = false;
    r.chat.drawRoom();
    expect(r.panel()).toEqual(off);
  });
  it('out of state 11, the game lobby\'s panel: the message masked as it is drawn, the name not', () => {
    const r = rig({ state: 17, censor: darn });
    r.chat.received(fwd('darn', 'darn it', 1));
    expect(r.lobbyPanel()).toEqual([`${CHAT_COLOUR.whisper}darn: **** it\n`]);
  });
  it('no censor: every line as before', () => {
    const r = rig();
    r.chat.received(fwd('bob', 'darn it'));
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}bob: darn it`]);
  });
  it('a round\'s line is handed on as received: the round\'s sink masks it (the viewer\'s `mountRoundChat`)', () => {
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    const taken: { text: string; name: string; kind: number }[] = [];
    const chat = new BriefingRoomChat({ uiVars, lobby: { up: true, state: () => 17 }, rooms: () => ROOMS, round: () => (l) => { taken.push(l); }, censor: darn });
    chat.received(fwd('carol', 'darn it', 1));
    expect(taken).toEqual([{ text: 'carol: darn it', name: 'carol', kind: CHAT_KIND.whisper }]);
  });
});

describe('the game lobby\'s panel (BCHATLISTVAR): FUN_002ba9d0\'s and FUN_001f4df0\'s 21', () => {
  it('a line "#C\\x80\\x80\\x80name (All): text\\n" (S:0x3f2720), "Unknown" with no name (S:0x3f26f8); the last 20 and the new one kept', () => {
    expect(gameLobbyChatLine('bob', 'hi')).toBe(`${CHAT_COLOUR.room}bob (All): hi\n`);
    expect(gameLobbyChatLine(null, 'hi')).toBe(`${CHAT_COLOUR.room}Unknown (All): hi\n`);
    const uiVars = new UiVarManager();
    for (let i = 1; i <= 22; i++) appendGameLobbyChat(uiVars, `l${i}\n`);
    const v = strings(uiVars.find(GAME_LOBBY_CHAT_VAR)?.value);
    expect(GAME_LOBBY_CHAT_LINES).toBe(21);
    expect([v.length, v[0], v[20]]).toEqual([21, 'l2\n', 'l22\n']);
  });
});

describe('the poll (CHAT_POLL_MS_ADAPTATION): the lobby server\'s push, as the HTTP seam serves it', () => {
  it('/lobby/chat-lines once a period while the session is up, one in flight; the lines drawn in order', async () => {
    const r = rig();
    r.deliver([fwd('bob', 'one'), fwd('bob', 'two')]);
    r.chat.frame(0);
    await flush();
    expect(r.requests.map((q) => q.op)).toEqual(['chat-lines']);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}bob: one`, '\n', `${CHAT_COLOUR.room}bob: two`]);
    r.chat.frame(CHAT_POLL_MS_ADAPTATION - 1);
    expect(r.requests).toHaveLength(1);
    r.holdPoll(true);
    r.chat.frame(CHAT_POLL_MS_ADAPTATION);
    r.chat.frame(3 * CHAT_POLL_MS_ADAPTATION);                        // one in flight: no second
    expect(r.requests).toHaveLength(2);
    r.answerPoll([fwd('bob', 'three')]);
    await flush();
    expect(r.panel().at(-1)).toBe(`${CHAT_COLOUR.room}bob: three`);
  });

  it('nothing asked with the lobby down or no ticket; a reply under a ticket since changed is dropped', async () => {
    const down = rig({ up: false });
    down.chat.frame(0);
    expect(down.requests).toEqual([]);
    const none = rig({ ticket: () => null });
    none.chat.frame(0);
    expect(none.requests).toEqual([]);
    let ticket = 'T1';
    const r = rig({ ticket: () => ticket });
    r.holdPoll(true);
    r.chat.frame(0);
    ticket = 'T2';
    r.answerPoll([fwd('bob', 'stale')]);
    await flush();
    expect(r.panel()).toEqual([]);
  });

  it('the ignore filter\'s effect is the server\'s (SVC-17): the page draws what it is sent -- an ignorer\'s poll without the line, a third\'s with it', async () => {
    const ignorer = rig(), third = rig();
    third.deliver([fwd('pest', 'spam')]);                              // the server held it back from the ignorer
    ignorer.chat.frame(0); third.chat.frame(0);
    await flush();
    expect([ignorer.panel(), third.panel()]).toEqual([[], [`${CHAT_COLOUR.room}pest: spam`]]);
    expect(CHAT_KIND).toEqual({ room: 0, universe: 1, whisper: 5 });
  });
});

/**
 * SVC-19 (web research 266 §3): the round's frame drains the lobby server's queue (`FUN_001f7ff0` D:L56708-56719), so a
 * line forwarded while a round runs goes to the round -- the queued text `"%s: %s"` (D:L194798), its sender's name (the
 * record's +0x89, `FUN_002a4050` D:L147657-147661) and its kind -- never to the front end's screen line; and the game
 * lobby's "(Team)" form (`FUN_002ba9d0` D:L160184, S:0x3f2700).
 */
describe('SVC-19: the round takes the queued lines while it runs; the game lobby line\'s (Team) form', () => {
  it('a polled whisper and universe line go to the round, with name and kind, not the lobby panel; a room line out of state 11 nowhere; no round, the panel', async () => {
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    let waiting: ChatFwdLine[] = [fwd('carol', 'psst', 1), fwd('ops', 'restart soon', 2), fwd('bob', 'in the room', 0)];
    const service: LobbyChatService = {
      findPlayer: () => Promise.resolve({ status: 0, accountId: 1, accountName: 'x' }), chat: () => Promise.resolve(),
      chatLines: () => { const out = waiting; waiting = []; return Promise.resolve(out); },
    };
    const taken: { text: string; name: string; kind: number }[] = [];
    let running = true;
    const chat = new BriefingRoomChat({
      uiVars, lobby: { up: true, state: () => 17 }, service, rooms: () => ROOMS,
      round: () => (running ? (l) => { taken.push(l); } : null),
    });
    chat.frame(0);
    await flush(); await flush();
    expect(taken).toEqual([{ text: 'carol: psst', name: 'carol', kind: CHAT_KIND.whisper }, { text: 'ops: restart soon', name: 'ops', kind: CHAT_KIND.universe }]);
    expect(uiVars.find(GAME_LOBBY_CHAT_VAR)).toBeUndefined();
    running = false;
    waiting = [fwd('carol', 'after', 1)];
    chat.frame(CHAT_POLL_MS_ADAPTATION);
    await flush(); await flush();
    expect(strings(uiVars.find(GAME_LOBBY_CHAT_VAR)?.value)).toEqual([`${CHAT_COLOUR.whisper}carol: after\n`]);
  });

  it('KEYBOARD-WHISPER: a whisper sent while a round runs answers on the round -- no such player the queued universe line, the own line on the round state -- never the dialog or the panel', async () => {
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    const sent: unknown[] = [];
    const events: number[] = [];
    const service: LobbyChatService = {
      findPlayer: (q) => Promise.resolve(q.name === 'nobody' ? { status: -998, accountId: 0, accountName: q.name } : { status: 0, accountId: 42, accountName: q.name }),
      chat: (q) => { sent.push(q); return Promise.resolve(); },
      chatLines: () => Promise.resolve([]),
    };
    const taken: unknown[] = [];
    let running = true;
    const chat = new BriefingRoomChat({
      uiVars, lobby: { up: true, state: () => 17, account: () => 'socomc' }, service, rooms: () => ROOMS, event: (k) => { events.push(k); },
      round: () => (running ? (l) => { taken.push(l); } : null),
    });
    chat.mediusChat('hi', 'nobody');
    await flush(); await flush();
    expect(events).toEqual([]);
    expect(taken).toEqual([{ text: ROUND_PLAYER_NOT_FOUND_TEXT, name: '', kind: CHAT_KIND.universe }]);
    expect(ROUND_PLAYER_NOT_FOUND_TEXT).toBe('PLAYER NAME DOES NOT EXIST. CHECK ENTERED NAME AND TRY AGAIN.');
    chat.mediusChat('yo', 'kilo');
    await flush(); await flush();
    expect(sent).toEqual([{ messageType: 1, targetId: 42, message: 'yo' }]);
    expect(taken.at(-1)).toEqual({ text: 'yo', name: 'socomc', kind: CHAT_KIND.whisper, own: true });
    expect(uiVars.find(GAME_LOBBY_CHAT_VAR)).toBeUndefined();
    running = false;
    chat.mediusChat('hi', 'nobody');
    await flush(); await flush();
    expect(events).toEqual([DIALOG_EVENTS['MP_PLAYER_NOT_FOUND']]);
  });

  it('the game lobby line\'s two forms: "(All)" for scope 0, "(Team)" in its own colour for a team scope', () => {
    expect(gameLobbyChatLine('host', 'gg')).toBe('#C\x80\x80\x80host (All): gg\n');
    expect(gameLobbyChatLine('host', 'on it', true)).toBe('#C@\x80@host (Team): on it\n');
    expect(gameLobbyChatLine(null, 'x', true)).toBe('#C@\x80@Unknown (Team): x\n');
  });
});

/**
 * R4P-324 (web research 263 §3a; `CENSOR_HASH_C_READING`): r0004's `Censor` (0x00311fc0) searches its copy of the text
 * for the literal at 0x004211f8 (`#C`) with `strstr` (0x00199a10) and writes 0xb2 over the `C` of each hit
 * (0x312050/0x312058), searching again from the start until none is left. The room line (0x311c1c) and the whisper
 * (0x311d28) send that text; the sender's own line is the typed one (0x311b54, 0x311c04, 0x311ee4), drawn at send here
 * (`CHAT_OWN_LINE_AT_SEND_ADAPTATION`). Synthetic lines; nothing measured on the original running.
 */
describe('R4P-324: censorHashC, r0004 Censor\'s #C rewrite, on the room line and the whisper', () => {
  it('every literal "#C" becomes "#" + 0xb2 (case-sensitive, every occurrence); "#c", "#B", other codes and the empty text untouched', () => {
    expect(censorHashC('#C\x80\x40\x40hi')).toBe('#\u00b2\x80\x40\x40hi');
    expect(censorHashC('a#Cb #Cc#C')).toBe('a#\u00b2b #\u00b2c#\u00b2');
    expect(censorHashC('##C')).toBe('##\u00b2');                                  // the hit is the second '#'
    expect(censorHashC('#CC')).toBe('#\u00b2C');                                  // only the C after the '#'
    expect(censorHashC('#cabc')).toBe('#cabc');
    expect(censorHashC('#Bbold#B')).toBe('#Bbold#B');
    expect(censorHashC('#Rhi ## #')).toBe('#Rhi ## #');
    expect(censorHashC('')).toBe('');
    expect(CENSOR_HASH_C_READING).toBe('every literal #C (0x23 0x43) becomes # and 0xb2, case-sensitive; the line\'s other bytes as typed');
  });

  it('a room line: the wire takes the rewrite, the own line the typed text (CHAT_OWN_LINE_AT_SEND_ADAPTATION)', async () => {
    const r = rig();
    await r.send('#Cabcred #c #B');
    expect(r.requests).toEqual([{ op: 'chat', body: { messageType: 0, targetId: -1, message: '#\u00b2abcred #c #B' } }]);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room} socomc: #Cabcred #c #B`]);
    expect(CHAT_OWN_LINE_AT_SEND_ADAPTATION).toBe('the room line\'s and the whisper\'s own line drawn at send, the page having no filter reply');
  });

  it('the 63-character cut, then the rewrite: a #C inside the 63 goes out rewritten, the line still 63', async () => {
    const r = rig();
    await r.send(`${'x'.repeat(60)}#Cab#C`);
    const sent = (r.requests[0]!.body as { message: string }).message;
    expect(sent).toBe(`${'x'.repeat(60)}#\u00b2a`);
    expect(sent).toHaveLength(CHAT_MESSAGE_CHARS);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room} socomc: ${'x'.repeat(60)}#Ca`]);
  });

  it('a whisper: FindPlayer by the typed name, the wire the rewrite, the own line typed', async () => {
    const r = rig();
    await r.send('/w bob #Cxyz hi');
    expect(r.requests).toEqual([
      { op: 'find-player', body: { name: 'bob' } },
      { op: 'chat', body: { messageType: 1, targetId: 42, message: '#\u00b2xyz hi' } },
    ]);
    expect(r.panel()).toEqual([`${CHAT_COLOUR.whisper} socomc: #Cxyz hi`]);
  });

  it('a whisper sent while a round runs: the wire the rewrite, the round sink\'s own line the typed text', async () => {
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    const sent: unknown[] = [];
    const service: LobbyChatService = {
      findPlayer: (q) => Promise.resolve({ status: 0, accountId: 42, accountName: q.name }),
      chat: (q) => { sent.push(q); return Promise.resolve(); },
      chatLines: () => Promise.resolve([]),
    };
    const taken: unknown[] = [];
    const chat = new BriefingRoomChat({
      uiVars, lobby: { up: true, state: () => 17, account: () => 'socomc' }, service, rooms: () => ROOMS, round: () => (l) => { taken.push(l); },
    });
    chat.mediusChat('#Cxyz go', 'kilo');
    await flush(); await flush();
    expect(sent).toEqual([{ messageType: 1, targetId: 42, message: '#\u00b2xyz go' }]);
    expect(taken).toEqual([{ text: '#Cxyz go', name: 'socomc', kind: CHAT_KIND.whisper, own: true }]);
  });

  it('R416: a whisper to oneself received while a round runs reaches the round sink as the OWN line (never masked)', () => {
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    const taken: unknown[] = [];
    const chat = new BriefingRoomChat({
      uiVars, lobby: { up: true, state: () => 17, account: () => 'socomc' }, rooms: () => ROOMS, round: () => (l) => { taken.push(l); },
    });
    chat.received(fwd('socomc', 'coon', 1));
    chat.received(fwd('bob', 'coon', 1));
    expect(taken).toEqual([
      { text: 'socomc: coon', name: 'socomc', kind: CHAT_KIND.whisper, own: true },
      { text: 'bob: coon', name: 'bob', kind: CHAT_KIND.whisper },
    ]);
  });
});

/**
 * STREAMER-P1 slice 2 (a browser adaptation, `../../src/text/chatFilter`): the page's chat filter, set by the viewer
 * (Streamer mode's Chat from others). A line it refuses is not drawn and is counted on ONE line, "N messages hidden
 * (streamer mode)", rewritten in place; the player's own lines always show; unset, every line as before.
 */
describe('STREAMER-P1: the briefing room\'s lines under the page\'s chat filter', () => {
  const only = (accountId: number) => (_place: 'lobby' | 'match', s: { accountId?: number | null; name?: string | null }) => s.accountId === accountId;

  it('unset: as before', () => {
    setChatFilter(null);
    const r = rig();
    r.chat.received(fwd('bob', 'hi all'));
    expect(r.panel()).toEqual([`${CHAT_COLOUR.room}bob: hi all`]);
  });

  it('in the room: a refused sender is not drawn; one count line, rewritten in place; a friend (by account id) drawn', () => {
    setChatFilter(only(9));
    try {
      const r = rig();
      r.chat.received(fwd('bob', 'slur', 0, 7));
      r.chat.received(fwd('dave', 'hey', 0, 9));
      r.chat.received(fwd('bob', 'more', 0, 7));
      r.chat.received(fwd('carol', 'psst', 1, 8));                                   // a whisper too
      const lines = r.panel().filter((s) => s !== '\n');
      expect(lines).toEqual([`${CHAT_COLOUR.room}${chatHiddenWords(3)}`, `${CHAT_COLOUR.room}dave: hey`]);
      expect(JSON.stringify(r.panel())).not.toMatch(/slur|more|psst/);
      expect(chatHiddenWords(1)).toBe('1 message hidden (streamer mode)');
    } finally { setChatFilter(null); }
  });

  it('in a game lobby (BCHATLISTVAR): a refused whisper not drawn, the count line there, rewritten in place', () => {
    setChatFilter(only(9));
    try {
      const r = rig({ state: 17 });
      r.chat.received(fwd('carol', 'psst', 1, 8));
      r.chat.received(fwd('dave', 'yo', 1, 9));
      r.chat.received(fwd('carol', 'again', 1, 8));
      expect(r.lobbyPanel()).toEqual([`${CHAT_COLOUR.room}${chatHiddenWords(2)}\n`, `${CHAT_COLOUR.whisper}dave: yo\n`]);
    } finally { setChatFilter(null); }
  });

  it('the player\'s own lines always show, whatever the filter', async () => {
    setChatFilter(() => false);
    try {
      const r = rig();
      await r.send('my line');
      r.chat.received(fwd('socomc', 'echo of mine', 0, 3));                        // the session's own account
      expect(r.panel().filter((s) => s !== '\n')).toEqual([`${CHAT_COLOUR.room} socomc: my line`, `${CHAT_COLOUR.room}socomc: echo of mine`]);
    } finally { setChatFilter(null); }
  });
});

/** IQ-183 (a browser adaptation, `../../src/text/ownNameDisplay`): the own line's name by the page's own-name rule. */
describe('IQ-183: the briefing room’s own line draws its name by the page’s own-name rule', () => {
  it('set: the own line reads the rule’s text; another’s line unchanged; unset as before', async () => {
    setOwnNameDisplay(() => 'YOU');
    try {
      const r = rig();
      await r.send('hello room');
      r.chat.received(fwd('bob', 'hi all'));
      expect(r.panel().filter((s) => s !== '\n')).toEqual([`${CHAT_COLOUR.room} YOU: hello room`, `${CHAT_COLOUR.room}bob: hi all`]);
      expect(r.requests).toEqual([{ op: 'chat', body: { messageType: 0, targetId: -1, message: 'hello room' } }]);   // nothing sent changes
      // A whisper to oneself (no own line, OWN_WHISPER_BY_NAME_ADAPTATION) comes back from the server: its name drawn too (the review's F2).
      r.chat.received(fwd('SoComC', 'psst', 1, 5));
      expect(r.panel().filter((s) => s !== '\n').at(-1)).toBe(`${CHAT_COLOUR.whisper}YOU: psst`);          // a whisper's colour and kind kept (the re-check's F1)
      expect(JSON.stringify(r.panel())).not.toMatch(/socomc/i);
      setOwnNameDisplay(null);
      const back = rig();
      await back.send('again');
      expect(back.panel()).toEqual([`${CHAT_COLOUR.room} socomc: again`]);
    } finally { setOwnNameDisplay(null); }
  });
});
