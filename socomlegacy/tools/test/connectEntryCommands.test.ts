import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONNECT_COMMAND_ROWS, CONNECT_ENTRY_COMMANDS, MEDIUS_STATUS, uiCommandKey, uiCommandRowByKey, uiCommandRowByName } from '@s2u/ui';
import { MEDIUS } from '../../packages/central/src/accounts';

/**
 * ONL-07's list (web research 157 §3): every bound function the connecting screen's chapter names --
 * `dlgNetConnect.rdr`'s layout bindings, its own set and `UIanim.rdr`'s `OnSystemMessage`, pinned off the disc in
 * ONL-33's `onlineDialogs.pinned.json` (research 128 §4.5) -- is answered by a task in `@s2u/ui`'s
 * `CONNECT_ENTRY_COMMANDS`: implemented there (ONL-07), by an earlier task, or declared for its own with the reason.
 * As `personaEntryCommands.test.ts` holds ONL-06's. And the chapter itself: the bindings, the programs' ids and the one
 * edge the screen has.
 */
const PIN = resolve(import.meta.dirname, 'onlineDialogs.pinned.json');
interface Pin { chapters: { name: string; commands: string[]; bindings: string[]; edges: string[]; library: string[]; locs: number[]; valves: string[]; animations: Record<string, string[]> | string[] }[] }
const chapter = () => (JSON.parse(readFileSync(PIN, 'utf8')) as Pin).chapters.find((c) => c.name === 'dlgNetConnect.rdr')!;
const spelling = (line: string): string | null => (/\(no row\)$/.test(line) ? null : line.split(' ')[0]!);
const rowOf = (spelt: string) => uiCommandRowByKey(uiCommandKey(spelt));

describe("the connecting screen's chapter (ONL-33's pin)", () => {
  it('is the dialog of research 128 §4.5: three ONSTART animations, six events, one edge', () => {
    const c = chapter();
    expect(c.bindings).toEqual([
      'SCREEN EVENT ONSTART -> init_socom_online [dlgNetConnect.rdr]', 'SCREEN EVENT ONSTART -> Connect_flash [dlgNetConnect.rdr]',
      'SCREEN EVENT ONSTART -> monitor_timeout [dlgNetConnect.rdr]', 'SCREEN EVENT MP_MEDIUS_ERROR -> OnNetError [dlgNetConnect.rdr]',
      'SCREEN EVENT MP_SYSTEM_MESSAGE -> OnSystemMessage [UIanim.rdr]', 'SCREEN EVENT MP_INVALID_PASSWORD -> OnInvalidPassword [dlgNetConnect.rdr]',
      'SCREEN EVENT MP_PLAYER_LOGGED_IN -> OnPlayerLoggedIn [dlgNetConnect.rdr]', 'SCREEN EVENT MP_FILTER_FAILURE -> OnFilterFailure [dlgNetConnect.rdr]',
      'SCREEN EVENT MP_MEDIUS_FILE_DOES_NOT_EXIST -> StopProfileDownload [dlgNetConnect.rdr]',
    ]);
    expect(c.edges).toEqual(['SCREEN EVENT ONSTART init_socom_online SWITCHMENU -> dlgUsagePolicy.rdr']);
  });

  it('names the captions 448 and 542, the errors 543-547 and 515; 548 is not among them (N21 corrected)', () => {
    expect(chapter().locs).toEqual([448, 515, 542, 543, 544, 545, 546, 547]);
  });

  it('keeps five valves: the state, the return screen ONL-08 reads, the two popups\' and NameIsVulgar', () => {
    expect([...chapter().valves].sort()).toEqual(['AreYouSure', 'ConfirmPopup', 'NameIsVulgar', 'UsagePolicyReturnScreen', 'socom_online_state']);
  });
});

describe("which program raises which dialog, and where each returns (the set, ONL-33's pin; research 157 §4)", () => {
  const anim = (name: string): string[] => { const a = chapter().animations as Record<string, string[]>; return (a[name] ?? []).map((l) => l.trim()); };
  const popups = (name: string): string[] => anim(name).filter((l) => l.startsWith('POPUP ')).map((l) => l.split(' ')[1]!);

  it('543 MP_PLAYER_LOGGED_IN, 544 MP_FILTER_FAILURE, 545 MP_INVALID_PASSWORD; 547 the 90 s watchdog; MP_MEDIUS_ERROR its own text; 515 after the last two, for 5 s', () => {
    expect([popups('OnPlayerLoggedIn'), popups('OnFilterFailure'), popups('OnInvalidPassword')]).toEqual([['#543'], ['#544'], ['#545']]);
    expect(popups('notify_unknown_failure')).toEqual(['#547', '#515']);
    expect(popups('OnNetError')).toEqual(['INPUT_STRING', '#515']);
    expect(anim('monitor_timeout')).toEqual(['WAIT 90', 'CALL notify_unknown_failure (blocking)']);
    for (const a of ['notify_unknown_failure', 'OnNetError']) expect(anim(a).slice(-2), a).toEqual(['WAIT 5', 'CALL exit_connect_screen (blocking)']);
    expect(anim('OnFilterFailure')).toContain('VALVE NameIsVulgar = 1');
  });

  it('every failure program ends in exit_connect_screen, which is SWITCHMENU(PREVIOUS_SCREEN): the persona form', () => {
    for (const a of ['OnPlayerLoggedIn', 'OnFilterFailure', 'OnInvalidPassword', 'notify_connect_failure', 'notify_unknown_failure', 'OnNetError']) {
      expect(anim(a)[anim(a).length - 1], a).toBe('CALL exit_connect_screen (blocking)');
    }
    expect(anim('exit_connect_screen')).toContain('SWITCHMENU(PREVIOUS_SCREEN)');
    expect(anim('exit_connect_screen')).toContain('VALVE socom_online_state = 0');
  });

  it('546 (notify_connect_failure) is defined and started by nothing: no binding of the layout and no program of any online chapter names it', () => {
    expect(popups('notify_connect_failure')).toEqual(['#546']);
    expect(chapter().bindings.join(' | ')).not.toContain('notify_connect_failure');
    expect(readFileSync(PIN, 'utf8').split('notify_connect_failure').length - 1).toBe(1);   // the pin holds the name once: the definition's key
  });

  it('the way on: UsagePolicyReturnScreen = 1 before LobbyLogin, and at state 11 the profile download, WAIT 1 and the switch to the agreement', () => {
    const a = anim('init_socom_online');
    expect(a.slice(0, 3)).toEqual(['CALL ScaleSet', 'VALVE UsagePolicyReturnScreen = 1', 'IF LobbyLogin(NA)']);
    const at = a.indexOf('IF socom_online_state == 11');
    expect(a.slice(at + 1, at + 5).map((l) => l.replace(/<text \d+>/, '<text>'))).toEqual([
      'ONLINE_LOBBY_STATE.op1(<text>)', 'CALL DownloadCharacterProfile (blocking)', 'WAIT 1', 'SWITCHMENU(dlgUsagePolicy.rdr)',
    ]);
    expect(a.filter((l) => /^(IF|ELSEIF) socom_online_state == \d+$/.test(l)).map((l) => Number(l.split(' ').pop()))).toEqual([12, 7, 3, 8, 4, 9, 5, 10, 6, 11, 11]);
    expect(anim('DownloadCharacterProfile')).toEqual(['== NA (1)', 'CharacterProfile(NA)', 'CharacterProfile(NA)', '== NA (1)', 'WAIT 3', 'STOP DownloadCharacterProfile']);
  });
});

describe('every name the chapter uses is answered by a task (CONNECT_ENTRY_COMMANDS)', () => {
  it('each pinned spelling reaches a row, and that row has exactly one entry naming the spelling', () => {
    const byRow = new Map(CONNECT_ENTRY_COMMANDS.map((e) => [e.name, e]));
    expect(byRow.size).toBe(CONNECT_ENTRY_COMMANDS.length);
    for (const line of chapter().commands) {
      const spelt = spelling(line);
      if (spelt === null) continue;
      const row = rowOf(spelt);
      expect(row, `${spelt} reaches no row of the table`).not.toBeNull();
      const entry = byRow.get(row!.name);
      expect(entry, `${spelt} (row ${row!.name}) has no entry`).toBeDefined();
      if (spelt !== row!.name) expect(entry!.spelt, `${row!.name}'s spellings lack ${spelt}`).toContain(spelt);
    }
  });

  it('no entry names a row the chapter does not use', () => {
    const spelt = chapter().commands.map(spelling).filter((s): s is string => s !== null);
    const used = new Set(spelt.map((n) => rowOf(n)!.name));
    for (const e of CONNECT_ENTRY_COMMANDS) expect(used.has(e.name), e.name).toBe(true);
    for (const e of CONNECT_ENTRY_COMMANDS) for (const s of e.spelt) expect(spelt, `${e.name} spelt ${s}`).toContain(s);
  });

  it("'here' is ONL-07's two rows; a declared row names the table's task and says why", () => {
    for (const e of CONNECT_ENTRY_COMMANDS) {
      if (e.status === 'here') expect(e.task).toBe('ONL-07');
      else if (e.status === 'declared') {
        expect(e.why, e.name).toBeTruthy();
        expect(uiCommandRowByName(e.name)!.task, e.name).toBe(e.task);
      }
    }
    expect(CONNECT_ENTRY_COMMANDS.filter((e) => e.status === 'here').map((e) => e.name).sort()).toEqual(CONNECT_COMMAND_ROWS.map((r) => r.name).sort());
    expect(CONNECT_ENTRY_COMMANDS.filter((e) => e.status === 'declared').map((e) => `${e.name} ${e.task}`)).toEqual(['CharacterProfile PLAT-34']);
  });
});

describe("the statuses the client tells apart are the service's (SVC-03, research 132 §2)", () => {
  it("each name @s2u/ui's MEDIUS_STATUS shares with the server's MEDIUS has the same number", () => {
    const client: Record<string, number> = MEDIUS_STATUS, server: Record<string, number> = MEDIUS;
    const shared = Object.keys(server).filter((k) => k in client);
    expect(shared.sort()).toEqual(['AccountAlreadyExists', 'AccountLoggedIn', 'AccountNotFound', 'InvalidPassword', 'LoginFailed', 'RegistrationFailed', 'Success']);
    for (const k of shared) expect(client[k], k).toBe(server[k]);
  });
});
