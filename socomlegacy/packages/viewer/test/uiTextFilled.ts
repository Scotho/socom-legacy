import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Zar, parseRdr } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { FONTS_RDR, loadLocService } from '@s2u/scene';
import { DIALOG_EVENTS, MEDIUS_LOBBY_NAME_VAR, UsagePolicyCommands, readTextFaces, type UiDrawItem } from '@s2u/ui';
import { pageUiTextures } from '../src/frontEndAssets';
import type { UiTextures } from '../src/uiCompositorView';
import { gameLobbyRig, seat } from '../../ui/test/screens/gameLobbyRig';
import { DISC } from './uiGpuCorpus';

/**
 * MENU-FONT-SMOOTHING's filled screens: what a lobby with people in it puts on the disc's own dialogs, which GM-04's
 * corpus (`./uiGpuCorpus`, each dialog a deep link with empty lists) does not -- SOCOM II ONLINE with a notice longer
 * than its pane, the BRIEFING ROOM with more chat than its panel, USER AGREEMENT with a long text, the GAME LOBBY with
 * twelve a side and its chat -- each with a popup opening over it and closing. A list scrolls its lines out of its clip and
 * out of the frame, which is where the layer's first split threw. The rigs are the dialogs' own tests' (`packages/ui`);
 * names and lines are invented; nothing is measured on the original running.
 */
export interface FilledScreen { name: string; frames: (readonly UiDrawItem[])[]; textures: UiTextures }

const channel = (lobbyName: string, mediusWorldId: number, endOfList = false) =>
  ({ status: 0, mediusWorldId, playerCount: 2, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName, endOfList });
const stats = (o: Record<number, number>): string => { const b = new Uint8Array(256); b[0] = 0x44; for (const [k, v] of Object.entries(o)) b[Number(k)] = v; return [...b].map((x) => x.toString(16).padStart(2, '0')).join(''); };
const GAME = {
  status: 0, mediusWorldId: 7, playerCount: 1, minPlayers: 2, maxPlayers: 24, gameLevel: 2, playerSkillLevel: 0, rulesSet: 1, genericField1: 1, genericField2: 65000,
  genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameName: 'test$~Alpha', gameStats: stats({ 1: 5, 2: 6, 4: 8, 8: 2 }), endOfList: true,
};
const NOTICE = Array.from({ length: 8 }, (_, i) => `Notice line ${i + 1}: the servers are up`).join('\n');
const AGREEMENT = Array.from({ length: 18 }, (_, i) => `Clause ${i + 1}. Each player keeps to the rules of the room he is in.`).join('\n');
const CHAT = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the talk in this room tonight`);
const SYSTEM = 'The server restarts in ten minutes. Finish your game and log in again after that.';

export async function filledScreens(): Promise<FilledScreen[]> {
  const src = new FsAssetSource(DISC), banks = pageUiTextures(src);
  await banks.ready;
  const fz = Zar.parse(new Uint8Array(readFileSync(join(DISC, FONTS_RDR.archive))));
  const faces = readTextFaces(parseRdr(fz.data(fz.find(FONTS_RDR.member)!)));
  const { service } = await loadLocService(src, 'RUN/MP2.ZDB');
  const look = { face: (n: string) => faces.find((f) => f.name.toLowerCase() === n.toLowerCase()) ?? null, captions: service, hasTexture: (n: string) => banks.textures(n) !== null };
  const out: FilledScreen[] = [];
  type Rig = Pick<Awaited<ReturnType<typeof gameLobbyRig>>, 'settle' | 'press' | 'last' | 'focused' | 'current' | 'shown' | 'postWith'>;
  /** `n` frames of the rig's, kept. */
  const keep = async (frames: (readonly UiDrawItem[])[], r: Rig, n: number): Promise<void> => { for (let i = 0; i < n; i++) { await r.settle(1); frames.push(r.last().slice()); } };
  /** The server's message raised as a popup over the screen, then closed: its frames. */
  const popup = async (frames: (readonly UiDrawItem[])[], r: Rig): Promise<void> => {
    r.postWith(DIALOG_EVENTS['MP_SYSTEM_MESSAGE']!, SYSTEM);
    await keep(frames, r, 40);
    if (!r.shown()) throw new Error(`filledScreens: no popup over ${r.current()}`);
    r.press('CROSS', 1);
    await keep(frames, r, 20);
  };
  const go = (r: Rig, name: string): void => { for (let i = 0; i < 14 && r.focused() !== name; i++) r.press('DOWN', 6); if (r.focused() !== name) throw new Error(`filledScreens: no focus on ${name}`); };

  {
    const frames: (readonly UiDrawItem[])[] = [];
    const r = await gameLobbyRig({ ...look, name: 'Marlin', announcement: NOTICE, rooms: [channel('Alpha', 1, true)] });
    await keep(frames, r, 60);                                     // SERVER NEWS over the notice
    r.press('CROSS', 1);
    await keep(frames, r, 30);
    await popup(frames, r);
    out.push({ name: 'SOCOM II ONLINE, an eight-line notice', frames, textures: banks.textures });
  }
  {
    const frames: (readonly UiDrawItem[])[] = [];
    const r = await gameLobbyRig({ ...look, name: 'Marlin', start: 'dlgUsagePolicy.rdr', register: (host, ctx) => {
      new UsagePolicyCommands({ uiVars: ctx.uiVars, service: { policy: () => Promise.resolve([{ status: 0, policy: AGREEMENT, endOfText: true }]) } }).register(host);
    } });
    await keep(frames, r, 60);
    await popup(frames, r);
    for (let i = 0; i < 12; i++) { r.press('DOWN', 1); frames.push(r.last().slice()); }
    await popup(frames, r);                                        // part way down the text
    out.push({ name: 'USER AGREEMENT, eighteen lines', frames, textures: banks.textures });
  }
  {
    const room: (readonly UiDrawItem[])[] = [], lobby: (readonly UiDrawItem[])[] = [];
    const twelve = (team: 'seal' | 'terrorist', from: number) => Array.from({ length: 12 }, (_, i) => seat(from + i, i === 0 && team === 'terrorist' ? 'Marlin' : `Operator_${from + i}`, team, { host: from + i === 1, ready: i % 2 === 0 }));
    const seats = [...twelve('seal', 1).map((s) => (s.id === 2 ? { ...s, id: 99 } : s)), ...twelve('terrorist', 13).map((s, i) => (i === 0 ? { ...s, id: 2 } : s))];
    let waiting: string[] = [];
    const r = await gameLobbyRig({ ...look, name: 'Marlin', announcement: '', rooms: [channel('Alpha', 1, true)], games: [GAME],
      chatLines: () => waiting.splice(0).map((message, i) => ({ originatorAccountId: 40 + i, originatorAccountName: `Operator_${i}`, messageType: 0, message })),
      lobbyView: () => ({ seats, countdown: null, launched: false }) });
    await r.settle(60);
    r.press('CROSS', 10);
    go(r, 'briefingrooms');
    r.press('CROSS', 6); r.press('CROSS', 2);
    for (let i = 0; i < 200 && r.current() !== 'dlgMPBriefingRoom.rdr'; i++) await r.settle(1);
    waiting = CHAT.slice(0, 7);
    await keep(room, r, 90);
    await popup(room, r);
    waiting = CHAT.slice(7);                                       // and three more
    await keep(room, r, 90);
    await popup(room, r);
    go(r, 'JoinGame');
    r.press('CROSS', 6);
    // The join refused (`JoinMPGame` answers 0, here for a room with no name): aux_join_game's panel #1441, "a map that is
    // not installed", from y 110 down over the chat's lines scrolled out above it.
    const named = (value: string): void => { r.uiVars.set(r.uiVars.add(MEDIUS_LOBBY_NAME_VAR, null, 2), { type: 'string', value }); };
    named('');
    r.press('CROSS', 1);
    await keep(room, r, 60);
    const panel = (r.parts.current?.popup()?.popup.text.lines ?? []).map((l) => String.fromCharCode(...l.bytes)).join(' ');
    if (!r.shown() || !/not installed/.test(panel)) throw new Error(`filledScreens: no panel over the chat (${panel})`);
    named('Alpha');
    r.press('CROSS', 1);
    await keep(room, r, 30);
    if (r.focused() !== 'GAMELIST') { go(r, 'JoinGame'); r.press('CROSS', 6); }
    r.press('CROSS', 1);
    for (let i = 0; i < 900 && r.current() !== 'dlgGameLobby.rdr'; i++) await keep(room, r, 1);
    if (r.current() !== 'dlgGameLobby.rdr') throw new Error(`filledScreens: the join never reached the game lobby (${r.current()}, ${r.focused()})`);
    out.push({ name: 'BRIEFING ROOM, ten chat lines', frames: room, textures: banks.textures });
    for (const [i, text] of [...CHAT, ...CHAT, ...CHAT].entries()) r.commands.chatLine({ sender: 3 + (i % 8), name: `Operator_${3 + (i % 8)}`, text });
    await keep(lobby, r, 90);
    await popup(lobby, r);
    out.push({ name: 'GAME LOBBY, twelve a side', frames: lobby, textures: banks.textures });
  }
  return out;
}
