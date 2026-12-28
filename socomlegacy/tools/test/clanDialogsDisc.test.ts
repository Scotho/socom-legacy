import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRdr, Zar } from '@s2u/archive';
import { locTable, parseAnimSets, readLocArchive } from '@s2u/scene';
import {
  CLAN_DESCRIPTION_VAR, CLAN_LADDER_LEADERS_VAR, CLAN_LADDER_LOBBY, CLAN_LADDER_RANKING_VAR, CLAN_NAME_VAR, CREATE_CLAN, INVITED_PLAYERS, LADDER_INFO_MODE, MANAGE_ROSTER,
  MANAGE_ROSTER_LEADER, PLAYER_INVITE_NAME_VAR, RESPOND_TO_INVITES, SEND_CLAN_MESSAGE_VAR, UI_PARAMS_RDR, WORLD_OF_SOCOM, conditionTokens, decodeTextInput, loadDialog, readSoftKeyboards,
  type TextInputRequest,
} from '@s2u/ui';
import { CLAN_NAME_CHARS_PLACEHOLDER } from '../../packages/central/src/clans';
import { WIDTHS } from '../../packages/central/src/serviceStore';
import { openedOn, typeUsb, usb } from '../../packages/ui/test/keyboard/walk';
import { discRoot } from '../dump-dialogs';
import { readChapters } from '../dump-online-dialogs';

/**
 * CLAN-DIALOGS-READ's dev-disc check (web research 331; ONL-33's clan slice): what the survey found held by no test,
 * read off the disc with the repository's readers (`tools/dump-online-dialogs.ts`'s chapter: the layouts of
 * `RUN/UI/READERC.ZAR`, the sets of `RUN/UIZANIM.ZAR`; `loadDialog` for the lists' geometry; `UIMNLOC` for the captions'
 * texts; `decodeTextInput` for the keyboards' blocks; `readSoftKeyboards` for `UiParams.rdr`) -- names, ids, decoded
 * texts and the ops as decoded, no bytes (RS.R8):
 * - CLAN RANKING (`dlgClanLadderLobby.rdr`) at the dialog level: its layout, bindings, animations' ops, the `GetLadderInfo`
 *   mode at each command's +0x10 (research 311 §2.2), its two lists' geometry and its captions' texts;
 * - SOCOM II ONLINE's three clan rows (CLAN, CLAN RANKING, INVITATIONS): their captions, help lines (the CLAN row's set
 *   literals), CROSS scripts, panes, and the menu's podium request (modes 1 then 7);
 * - every `GetTextInput` block of the clan dialogs' own sets (ONL-33's "which keyboard limits the clan name, clan message
 *   and description"), and each typed one past its caps on the page's keyboard (`SoftKeyboard` over the disc's layouts:
 *   the cap the page applies is the block's), beside the services' fields that hold what it sends.
 * The new tests are the read's holders: they pass from their first run against the transcription (research 331 §2).
 * The disc resolves through `SOCOM_DISC`, else `SOCOM_PC_ROOT/game/disc`; with neither it skips.
 */
const DISC = discRoot();
const HAVE_PARAMS = !!DISC && existsSync(resolve(DISC, UI_PARAMS_RDR.archive));

const sets = () => parseAnimSets(Zar.parse(new Uint8Array(readFileSync(resolve(DISC!, 'RUN/UIZANIM.ZAR'))))).sets;
const design = (name: string) => {
  const z = Zar.parse(new Uint8Array(readFileSync(resolve(DISC!, 'RUN/UI/READERC.ZAR'))));
  const key = z.root.children.find((k) => k.name.toLowerCase() === name.toLowerCase())!;
  return loadDialog(parseRdr(z.data(key)));
};
const loc = () => locTable(readLocArchive(new Uint8Array(readFileSync(resolve(DISC!, 'RUN/LOCALE/STATES/UIMNLOC.ZAR'))), 'UIMn').entries);
const text = (ids: number[]): string[] => { const l = loc(); return ids.map((id) => l.byId.get(id)!.trim()); };
type Chapter = ReturnType<typeof readChapters>[number];
const bound = (c: Chapter): string[] => c.bindings.map((x) => `${x.owner} ${x.trigger} -> ${x.animation}${x.argument !== null ? `(${x.argument})` : ''}`);
const lines = (c: Chapter): string[] => c.widgets.map((w) => `${w.type} ${w.name}${w.parent ? ` childof ${w.parent}` : ''}${w.caption ? ` ${w.caption}` : ''}${w.uivar ? ` uivar ${w.uivar}` : ''}`);
/**
 * A set's commands of `name` in `anim`, in the set's order -- each statement, and each one an IF's condition carries
 * (`conditionTokens`, the runtime's reader) -- the word at +0x10 of each (the mode `GetLadderInfo` reads).
 */
const words = (dialog: string, anim: string, name: string): number[] =>
  sets().filter((s) => s.name.toLowerCase() === dialog.toLowerCase()).flatMap((s) => s.anims.filter((a) => a.name === anim).flatMap((a) =>
    a.sequences.flatMap((q) => q.commands.flatMap((c) => [c, ...conditionTokens({ offset: c.offset, set: c.set, cmd: c.cmd, timeless: c.timeless, size: c.bytes.length, bytes: c.bytes })]))
      .filter((c) => c.set !== 0 && a.names[c.bytes[6]!]?.toLowerCase() === name.toLowerCase()).map((c) => c.bytes[0x10]!)));
/** A dialog's own set's `GetTextInput` blocks (the command's 0xAC bytes, `decodeTextInput`), by animation. */
const keyboards = (dialog: string): { anim: string; req: TextInputRequest }[] =>
  sets().filter((s) => s.name.toLowerCase() === dialog.toLowerCase()).flatMap((s) => s.anims.flatMap((a) => a.sequences.flatMap((q) => q.commands
    .filter((c) => c.set !== 0 && a.names[c.bytes[6]!]?.toLowerCase() === 'gettextinput').map((c) => ({ anim: a.name, req: decodeTextInput(c.bytes, (i) => a.names[i] ?? null) })))));
const brief = (k: { anim: string; req: TextInputRequest }): string =>
  `${k.anim} ${k.req.uiVar} ${k.req.skbName} ${k.req.purpose || '-'} ${k.req.maxChars}/${k.req.maxBytes}${k.req.maxChars2 || k.req.maxBytes2 ? ` 2:${k.req.maxChars2}/${k.req.maxBytes2}` : ''}`;

describe.skipIf(!DISC)('CLAN RANKING off the disc (dlgClanLadderLobby.rdr)', () => {
  const chapter = () => readChapters(DISC!, [CLAN_LADDER_LOBBY])[0]!;
  const ops = (a: string): string[] => chapter().animations[a]!.map((l) => l.trim());

  it('the layout: the title #148, THE PODIUM #151, the heads RANK (the layout\'s literal) and #521 CLAN twice, the help #395; the lists on CLAN_LADDER_RANKING and CLAN_LADDER_LEADERS; no BUTTON', () => {
    const c = chapter();
    expect(lines(c)).toEqual(expect.arrayContaining([
      'TEXT bar_title _148_ClanRanking_MSG', 'TEXT desc_low_text _395_ScrollRoster_MSG', 'TEXT InfoTextT _149_Back_MSG', 'TEXT player_text_lft _521_CLAN_MSG',
      'TEXT player_text_rt _521_CLAN_MSG', 'TEXT rank_text RANK', 'TEXT TopTen_text _151_ThePodium_MSG', 'WRAPPEDTEXT playername uivar PLAYER_NAME_AND_TAG',
      `TEXT txtClanName uivar ${CLAN_NAME_VAR}`, `LISTBOX LadderList uivar ${CLAN_LADDER_RANKING_VAR}`, `LISTBOX LadderTop10 uivar ${CLAN_LADDER_LEADERS_VAR}`,
    ]));
    expect(c.widgets.filter((w) => w.type === 'BUTTON')).toEqual([]);
    expect(c.locs).toEqual([54, 148, 149, 151, 395, 521]);
    expect(c.uivars).toEqual(['PLAYER_NAME_AND_TAG', CLAN_NAME_VAR, CLAN_LADDER_RANKING_VAR, CLAN_LADDER_LEADERS_VAR]);
  });

  it('the captions\' texts (UIMNLOC): #148, #151, #395, #521, #149, and #54 (txtClanName\'s default)', () => {
    expect(text([148, 151, 395, 521, 149, 54])).toEqual(['CLAN RANKING', 'THE PODIUM', '¶ and ¼ to scroll roster list.', 'CLAN', '¬ BACK', 'Unaffiliated']);
  });

  it('the bindings: ONSTART PulseArrows, net_monitor, get_ladder_top_10, ActivateMedalOfMerit; TRIANGLE back; ON_LADDER_REFRESH RefreshArrows; the list\'s L1 / L2 (pressed and held) and UP / DOWN to NONE; no CROSS', () => {
    expect(bound(chapter())).toEqual([
      'SCREEN EVENT ONSTART -> PulseArrows', 'SCREEN EVENT ONSTART -> net_monitor', 'SCREEN EVENT ONSTART -> get_ladder_top_10', 'SCREEN EVENT ONSTART -> ActivateMedalOfMerit',
      'SCREEN BUTTON TRIANGLE -> goto_menu(PREVIOUS_SCREEN)', 'SCREEN EVENT MP_MEDIUS_ERROR -> OnMultiplayerDisconnect', 'SCREEN EVENT ON_LADDER_REFRESH -> RefreshArrows',
      'SCREEN EVENT MP_SYSTEM_MESSAGE -> OnSystemMessage', 'LadderList BUTTON TRIGGER_L1 -> ladder_up', 'LadderList BUTTON TRIGGER_L2 -> ladder_down',
      'LadderList BUTTON TRIGGER_L1 -> ladder_up', 'LadderList BUTTON TRIGGER_L2 -> ladder_down', 'LadderList BUTTON UP -> NONE', 'LadderList BUTTON DOWN -> NONE',
      'LadderList BUTTON UP -> NONE', 'LadderList BUTTON DOWN -> NONE',
    ]);
  });

  it('the animations\' ops; the one edge out is the library\'s; the one command of its own is GetLadderInfo (FUN_002784d0)', () => {
    expect(ops('get_ladder_top_10')).toEqual([`ClearUIVar(${CLAN_LADDER_LEADERS_VAR})`, 'GetLadderInfo(NA)', 'DisableButton(LadderTop10)']);
    expect([ops('ladder_up'), ops('ladder_down')]).toEqual([
      ['IF GetLadderInfo(NA)', 'GetLadderInfo(NA)', 'WAIT 0.5', 'ENDIF'], ['IF GetLadderInfo(NA)', 'GetLadderInfo(NA)', 'WAIT 0.5', 'ENDIF'],
    ]);
    expect(ops('RefreshArrows')).toEqual(['IF GetLadderInfo(NA)', 'SHOW arrow_dwn', 'ELSE', 'HIDE arrow_dwn', 'ENDIF', 'IF GetLadderInfo(NA)', 'SHOW arrow_up', 'ELSE', 'HIDE arrow_up', 'ENDIF']);
    expect(ops('PulseArrows')).toEqual([
      '== NA (1)', 'OPACITY arrow_dwn 0.2->0.99 0.5', 'OPACITY arrow_dwn 0.99->0.2 0.5', 'LOOP forever', '== NA (1)', 'OPACITY arrow_up 0.2->0.99 0.5', 'OPACITY arrow_up 0.99->0.2 0.5', 'LOOP forever',
    ]);
    const c = chapter();
    expect(c.edges.filter((e) => !e.endsWith('(library)'))).toEqual([]);
    expect(c.commands.filter((x) => /^(GetLadderInfo|ClearUIVar|DisableButton) /.test(x))).toEqual(['ClearUIVar FUN_002780a0', 'DisableButton FUN_0027c160', 'GetLadderInfo FUN_002784d0']);
  });

  it('the modes at each GetLadderInfo\'s +0x10 (research 311 §2.2): the entry 6; L1 8 then 10; L2 9 then 11; RefreshArrows 9 then 8 -- the module\'s LADDER_INFO_MODE', () => {
    const M = LADDER_INFO_MODE;
    expect(words(CLAN_LADDER_LOBBY, 'get_ladder_top_10', 'GetLadderInfo')).toEqual([M.clanPage]);
    expect(words(CLAN_LADDER_LOBBY, 'ladder_up', 'GetLadderInfo')).toEqual([M.clanPressUp, M.clanUp]);
    expect(words(CLAN_LADDER_LOBBY, 'ladder_down', 'GetLadderInfo')).toEqual([M.clanPressDown, M.clanDown]);
    expect(words(CLAN_LADDER_LOBBY, 'RefreshArrows', 'GetLadderInfo')).toEqual([M.clanPressDown, M.clanPressUp]);
    expect([M.clanPage, M.clanPressUp, M.clanUp, M.clanPressDown, M.clanDown]).toEqual([6, 8, 10, 9, 11]);
  });

  it('the lists as laid out (research 311 §2.1): LadderList at (320, 90), 350 x 400, SPACING 19, LEFT_MARGIN -15, TOP_MARGIN 22, PADHOG, NOSELECT, the columns 50 / 130 / 820 (the medal image at TOP_OFFSET -20); LadderTop10 at (23, 90), 250 x 220, columns 10 / 90', () => {
    const d = design(CLAN_LADDER_LOBBY);
    const list = (name: string) => {
      const r = [...d.controls, ...d.objects].find((c) => c.name === name)!;
      if (r.widget.type !== 'LISTBOX') throw new Error(`${name} is ${r.widget.type}`);
      return { r, w: r.widget };
    };
    const ranking = list('LadderList'), podium = list('LadderTop10');
    expect([ranking.r.x, ranking.r.y, ranking.w.image.size, ranking.w.spacing, ranking.w.leftMargin, ranking.w.topMargin, ranking.w.padHog, ranking.w.noSelect]).toEqual([
      320, 90, [350, 400], 19, -15, 22, true, true,
    ]);
    expect(ranking.w.columns.map((c) => [c.kind, c.position, c.topOffset])).toEqual([[1, 50, 0], [1, 130, 0], [0, 820, -20]]);
    expect(ranking.w.columns[2]!.size).toEqual([16, 16]);
    expect(ranking.w.columns[2]!.textures).toEqual(['null.tif', 'Medal_Blue.tif', 'Medal_Bronze.tif', 'Medal_Silver.tif', 'Medal_Gold.tif', 'Medal_Black.tif']);
    expect([podium.r.x, podium.r.y, podium.w.image.size, podium.w.spacing, podium.w.leftMargin, podium.w.topMargin]).toEqual([23, 90, [250, 220], 19, 25, 30]);
    expect(podium.w.columns.map((c) => [c.kind, c.position])).toEqual([[1, 10], [1, 90]]);
  });
});

describe.skipIf(!DISC)('SOCOM II ONLINE\'s clan rows off the disc (dlgWorldOfSOCOM.rdr)', () => {
  const chapter = () => readChapters(DISC!, [WORLD_OF_SOCOM])[0]!;
  const ops = (a: string): string[] => chapter().animations[a]!.map((l) => l.trim());

  it('the rows: ClanManage #521, Clanranking #148, invitations #476; their ONACTIVATE and CROSS; the panes RosterList, ClanLadderTop10 (CLAN_LADDER_LEADERS) and InvitedPlayers', () => {
    const c = chapter();
    expect(lines(c)).toEqual(expect.arrayContaining([
      'BUTTON ClanManage _521_CLAN_MSG', 'BUTTON Clanranking _148_ClanRanking_MSG', 'BUTTON invitations _476_INVITATIONS_MSG', 'LISTBOX RosterList uivar CLAN_ROSTER',
      `LISTBOX ClanLadderTop10 uivar ${CLAN_LADDER_LEADERS_VAR}`, 'LISTBOX InvitedPlayers uivar MY_CLAN_INVITES', 'TEXT ClanTopTenText childof BlueBack _766_TopTenOnlineClans_MSG',
      'TEXT CategoryText2c childof CategoryText1c _774_ClanName_MSG',
    ]));
    expect(bound(c)).toEqual(expect.arrayContaining([
      'ClanManage EVENT ONACTIVATE -> ClanManageAct', 'ClanManage BUTTON CROSS -> create_modify_clan', 'Clanranking EVENT ONACTIVATE -> ClanRankingAct',
      'Clanranking BUTTON CROSS -> Goto_ClanLadder', 'invitations EVENT ONACTIVATE -> invitationsAct', 'invitations BUTTON CROSS -> Goto_Invites',
      'SCREEN EVENT MP_CLAN_DISBANDED -> clan_disbanded',
    ]));
  });

  it('the CROSS scripts: create_modify_clan by IsMemberOfClan / IsLeaderOfClan to the three clan pages; Goto_ClanLadder and Goto_Invites StartMusic 1 and the switch', () => {
    expect(ops('create_modify_clan')).toEqual([
      'VALVE StartMusic = 1', 'SOUND .DINK', 'IF IsMemberOfClan(NA)', 'IF IsLeaderOfClan(NA)', `SwitchMenu(${MANAGE_ROSTER_LEADER})`, 'ELSE', `SwitchMenu(${MANAGE_ROSTER})`, 'ENDIF', 'ELSE',
      `SwitchMenu(${CREATE_CLAN})`, 'ENDIF',
    ]);
    expect([ops('Goto_ClanLadder'), ops('Goto_Invites')]).toEqual([['VALVE StartMusic = 1', `SwitchMenu(${CLAN_LADDER_LOBBY})`], ['VALVE StartMusic = 1', `SwitchMenu(${RESPOND_TO_INVITES})`]]);
    expect(ops('TurnOnInvitations')).toEqual([
      'IF HasClanInvitations(NA)', 'EnableButton(invitations)', 'invitations.op1(_476_INVITATIONS_MSG)', 'ELSE', 'invitations.op1(_794_NoInvitations_MSG)', 'DisableButton(invitations)', 'ENDIF',
      'WAIT 1', 'LOOP forever',
    ]);
    expect(ops('clan_disbanded').filter((l) => l.startsWith('POPUP '))).toEqual(['POPUP #470 buttons #226 -> AreYouReallySure']);
    expect(chapter().commands.filter((x) => /^(IsMemberOfClan|IsLeaderOfClan|HasClanInvitations|CheckMyInvites|GetClan|GetLadderInfo|GetTextInput) /.test(x))).toEqual([
      'CheckMyInvites FUN_0027a3c0', 'GetClan FUN_0027aa60', 'GetLadderInfo FUN_002784d0', 'HasClanInvitations FUN_00277950', 'IsLeaderOfClan FUN_0027a890', 'IsMemberOfClan FUN_0027a910',
    ]);
  });

  it('the help lines: ClanRankingAct #789, invitationsAct #787; ClanManageAct the set\'s literals -- the no-clan line (16 bytes) and the member\'s and the leader\'s (19 bytes each)', () => {
    expect(ops('ClanRankingAct')).toContain('DescriptionText.op1(#789)');
    expect(ops('invitationsAct')).toContain('DescriptionText.op1(#787)');
    expect(ops('ClanManageAct').filter((l) => l.startsWith('DescriptionText') || /^(IF|ELSEIF|ELSE|ENDIF)\b/.test(l) || /OfClan/.test(l))).toEqual([
      'IF IsLeaderOfClan(NA)', 'DescriptionText.op1(<text 19>)', 'ELSEIF', 'IsMemberOfClan(NA)', 'DescriptionText.op1(<text 19>)', 'ELSE', 'DescriptionText.op1(<text 16>)', 'ENDIF',
    ]);
    const own = sets().filter((s) => s.name.toLowerCase() === WORLD_OF_SOCOM.toLowerCase());
    const names = own.flatMap((s) => s.anims.filter((a) => a.name === 'ClanManageAct').flatMap((a) => a.names)).filter((n) => n.startsWith('¦'));
    expect([...new Set(names)].sort()).toEqual(['¦ Create a clan.', '¦ Manage your clan.', '¦ View clan roster.']);
  });

  it('the captions\' texts (UIMNLOC): #521, #148, #476, #794, #766, #774, #787, #789', () => {
    expect(text([521, 148, 476, 794, 766, 774, 787, 789])).toEqual([
      'CLAN', 'CLAN RANKING', 'INVITATIONS', 'NO INVITATIONS', 'TOP TEN SOCOM II ONLINE CLANS', 'CLAN NAME', '¦ View current Clan invites.', '¦ View Clan Ranking.',
    ]);
  });

  it('the menu\'s podium: get_ladder_top_10\'s two GetLadderInfo are modes 1 then 7 (research 311 §2.2, §7); ClanLadderTop10 at (178, 138), columns 20 / 130', () => {
    expect(words(WORLD_OF_SOCOM, 'get_ladder_top_10', 'GetLadderInfo')).toEqual([LADDER_INFO_MODE.top10, LADDER_INFO_MODE.clanPodium]);
    const w = design(WORLD_OF_SOCOM);
    const r = [...w.controls, ...w.objects].find((c) => c.name === 'ClanLadderTop10')!;
    if (r.widget.type !== 'LISTBOX') throw new Error(`ClanLadderTop10 is ${r.widget.type}`);
    expect([r.x, r.y, r.widget.columns.map((c) => c.position)]).toEqual([178, 138, [20, 130]]);
  });
});

/**
 * Every `UIMnLOC` id the five clan pages and CLAN RANKING name (their chapters' `locs`), with the popups' buttons
 * (`popupButtons`) and the keyboards' titles (`keyboardTitles`, the recipient edit's #331 / #332 among them) the chapters
 * do not list -- both sets derived off the disc -- decoded through `UIMNLOC` (trimmed): research 331 §2. Literals, read once off the disc and written here; the test compares the disc
 * with them.
 */
const CAPTIONS: Record<number, string> = {
  54: 'Unaffiliated',
  67: 'RETURN',
  148: 'CLAN RANKING',
  149: '¬ BACK',
  150: '¦ SELECT',
  151: 'THE PODIUM',
  217: 'CREATE CLAN',
  218: 'Creating a Clan will make you the leader of the Clan.  As the Clan leader, command your Clan. Invite great players to join your Clan and remove the dead-weight players. Send News to your Clan members, informing them of upcoming matches or practice sessions.  Use the Briefing Room\'s Create Game screen to set your Clan\'s side to either SEAL or Terrorist and allow other players to challenge your Clan\'s abilities.',
  219: 'SET CLAN NAME',
  220: 'CREATE CLAN',
  221: '¦ Create your new Clan.',
  222: '¦ Give your Clan a name.',
  223: 'Clan Creation Failure. It is possible that that name is already in use. ¦ CONTINUE.',
  224: 'Create Clan Name',
  225: 'The Clan name you selected could not be registered due to questionable content in the name. Please select another Clan name and try again.',
  226: 'CONTINUE',
  246: 'NO',
  253: 'YES',
  314: 'RETURN',
  316: 'ONLINE',
  322: '¦ Return to SOCOM II Online.',
  331: 'Enter Player Name. ¤ To Accept and Enter Message.',
  332: 'Enter Name of Player to Ignore.',
  361: 'Enter a Chat Message',
  377: 'INVITE PLAYERS',
  378: 'CLAN ROSTER',
  379: 'INVITED PLAYERS',
  380: 'STATUS',
  381: 'Select a player and ¦ Remove them',
  382: 'INVITE PLAYER',
  383: 'REVOKE INVITE',
  384: 'There may only be a total of 16 members and invitees for any Clan. To invite more people to join your Clan, revoke existing invites or remove current members.',
  385: '¦ Invite players.',
  386: '¦ Revoke invitations.',
  387: 'There are no outstanding Clan invitations.',
  388: 'Do you really want to remove this player from the invite list?',
  389: 'Action cancelled, ¦ CONTINUE.',
  390: 'That player does not exist. ¦ CONTINUE.',
  391: 'Player has already been invited to join your Clan. ¦ CONTINUE.',
  392: 'That player is already a member of your Clan.\n ¦ CONTINUE.',
  393: 'You are the leader of the Clan; you cannot invite yourself. ¦ CONTINUE.',
  394: 'Enter Name of Player to Invite',
  395: '¶ and ¼ to scroll roster list.',
  459: 'LEAVE CLAN',
  460: 'VIEW INFO',
  462: 'Clan Rating:',
  464: 'RANK',
  465: 'MEDAL',
  466: 'MEMBER',
  467: 'POSITION',
  468: '¦ Leave your Clan.',
  469: 'You have become leader of the Clan.',
  470: 'Your Clan has been disbanded.',
  471: '¦ Browse roster and view player stats.',
  472: '¦ View player stats.',
  473: 'Are you sure you want to leave the Clan?',
  474: 'You have successfully left your Clan',
  475: 'EDIT NEWS',
  476: 'INVITATIONS',
  477: 'REMOVE PLAYERS',
  478: 'APPOINT LEADER',
  479: 'DISBAND CLAN',
  480: 'CLAN TAG',
  483: 'INVITED PLAYER',
  485: '¦ Edit your Clan news.',
  486: '¦ Invite players to join.',
  487: '¦ Select players for removal.',
  488: '¦ Disband your Clan.',
  489: '¦ Modify your Clan tag.',
  490: '¦ Appoint a new leader.',
  491: 'You have selected a different Clan leader. If you continue with this selection, you will no longer be the leader of this Clan. Do you wish to continue and appoint a new leader?',
  492: 'Do you really want to remove this player from the Clan?',
  493: 'You have successfully removed the player.',
  495: '¦ Remove Player.',
  496: 'Select a member and appoint them as leader',
  497: 'Enter a Message to Send to Clan.',
  498: '¦ Edit. · Delete. ¬ Cancel.',
  499: 'Enter the Text for Your Clan Tag.',
  500: 'Are you sure you want to disband your Clan? This action is irreversible.',
  501: 'Disband cancelled. ¦ CONTINUE.',
  502: 'Unable to perform action. Player is Leader.',
  503: 'That message could not be deleted. ¦ CONTINUE.',
  504: 'You cannot post blank messages. ¦ CONTINUE.',
  505: 'That player does not exist. ¦ CONTINUE.',
  506: 'Player has been successfully removed from the Clan. ¦ CONTINUE.',
  521: 'CLAN',
  724: 'RESPOND TO INVITES',
  725: 'CLAN INVITATION',
  726: 'ACCEPT',
  727: 'DECLINE',
  728: '¦ Activate the accept invitations list.',
  729: '¦ Activate the decline invitations list.',
  730: 'Select invitation and ¦ Accept.',
  731: 'Select invitation and ¦ Decline.',
  732: 'You must leave the your currect Clan before you can join another. ¦ CONTINUE.',
  733: 'I accept the invite.',
  734: 'Invitation accepted.  You have been added to the Clan. ¦ CONTINUE.',
  735: 'Thanks anyway.',
  736: 'Are you sure you wish to leave the Clan?',
  863: 'PLAYER STATS',
  864: '½ TEXT CHAT  ¬ BACK',
};

/**
 * The ids of the popups' buttons a chapter shows (`POPUP #<text> buttons #<a>/#<b>` in its own animations and the library
 * ones its bindings reach -- the same ops its `locs` read the popups' texts from; a literal button, e.g. "Continue", has
 * none). The chapter's `locs` hold each popup's text and not its buttons (`namedBy`, `tools/onlineDialogs.ts`).
 */
const popupButtons = (c: Chapter): number[] => [...Object.values(c.animations), ...Object.values(c.library)].flat()
  .flatMap((l) => /POPUP #\d+ buttons (#\d+(?:\/#\d+)*)/.exec(l.trim())?.[1]!.split('/').map((b) => Number(b.slice(1))) ?? []);
/** The ids of a dialog's keyboards' titles: each block's `Purpose`, `MsgPlayerTitle` and `Action2Title` (`_<id>_..._MSG`). */
const keyboardTitles = (dialog: string): number[] => keyboards(dialog).flatMap((k) => [k.req.purpose, k.req.msgPlayerTitle, k.req.action2Title])
  .flatMap((t) => { const m = /^_(\d+)_/.exec(t); return m ? [Number(m[1])] : []; });

describe.skipIf(!DISC)('the clan pages\' captions decoded (UIMNLOC)', () => {
  it('every id the six clan dialogs name, the popups\' buttons and the keyboards\' titles', () => {
    const dialogs = [CREATE_CLAN, MANAGE_ROSTER, MANAGE_ROSTER_LEADER, INVITED_PLAYERS, RESPOND_TO_INVITES, CLAN_LADDER_LOBBY];
    const chapters = readChapters(DISC!, dialogs);
    const ids = [...new Set([...chapters.flatMap((c) => c.locs), ...chapters.flatMap(popupButtons), ...dialogs.flatMap(keyboardTitles)])].sort((a, b) => a - b);
    // RESPOND TO INVITES' LEAVE CLAN asks #736 with NO / YES (its chapter's locs hold #736 alone)
    expect(chapters[4]!.animations['leave_clan']!.map((x) => x.trim())).toContain('POPUP #736 buttons #246/#253 -> AreYouSure');
    expect([...new Set(popupButtons(chapters[4]!))].sort()).toEqual([246, 253]);
    expect(keyboardTitles(MANAGE_ROSTER_LEADER).sort()).toEqual([331, 332, 361, 497, 499]);
    const l = loc();
    expect(Object.fromEntries(ids.map((id) => [id, l.byId.get(id)?.trim() ?? null]))).toEqual(CAPTIONS);
  });
});

describe.skipIf(!DISC)('the clan dialogs\' keyboards off the disc (ONL-33\'s caps)', () => {
  it('every GetTextInput of the clan dialogs\' own sets: the clan name 13 / 31, the tag (Clan_Description) 3 / 15, the clan message 199 / 199, the invite 14 / 31, PLAYER INFO\'s whisper 55 / 55 (#361); none on RESPOND TO INVITES or CLAN RANKING', () => {
    const all = (d: string) => keyboards(d).map(brief).sort();
    expect(all(CREATE_CLAN)).toEqual(['SetVariable $1 MPPLAYERNAME _224_CreateClanName_MSG 13/31']);
    expect(all(MANAGE_ROSTER)).toEqual(['playerinfo_send_message CHATMESSAGE PlayerChatSkb _361_EnterChatMessage_MSG 55/55']);
    expect(all(MANAGE_ROSTER_LEADER)).toEqual([
      `SendClanMessage ${SEND_CLAN_MESSAGE_VAR} ChatSkb _497_EnterMessageClan_MSG 199/199 2:14/31`, `clan_tag ${CLAN_DESCRIPTION_VAR} MPPLAYERNAME _499_EnterTextTag_MSG 3/15`,
      'playerinfo_send_message CHATMESSAGE PlayerChatSkb _361_EnterChatMessage_MSG 55/55',
    ]);
    expect(all(INVITED_PLAYERS)).toEqual([`invite_player ${PLAYER_INVITE_NAME_VAR} MPPLAYERNAME _394_EnterInvite_MSG 14/31`]);
    expect([all(RESPOND_TO_INVITES), all(CLAN_LADDER_LOBBY)]).toEqual([[], []]);
  });

  it('the keyboards\' titles (UIMNLOC): #224, #499, #497, #394, #361', () => {
    expect(text([224, 499, 497, 394, 361])).toEqual([
      'Create Clan Name', 'Enter the Text for Your Clan Tag.', 'Enter a Message to Send to Clan.', 'Enter Name of Player to Invite', 'Enter a Chat Message',
    ]);
  });

  it('the services\' fields hold what the caps let through: the clan name 31 bytes of 32 and CLAN_NAME_CHARS_PLACEHOLDER the block\'s 13; the message 199 of 200; the invite\'s name 31 of 32', () => {
    const block = (d: string, a: string) => keyboards(d).find((k) => k.anim === a)!.req;
    const name = block(CREATE_CLAN, 'SetVariable'), message = block(MANAGE_ROSTER_LEADER, 'SendClanMessage'), invite = block(INVITED_PLAYERS, 'invite_player');
    expect([name.maxBytes, name.maxChars]).toEqual([WIDTHS.clanName - 1, CLAN_NAME_CHARS_PLACEHOLDER]);
    expect(message.maxBytes).toBe(WIDTHS.clanMessage - 1);
    expect(invite.maxBytes).toBe(WIDTHS.accountName - 1);
  });
});

describe.skipIf(!HAVE_PARAMS)('the page\'s keyboard applies each clan block\'s caps (SoftKeyboard over UiParams.rdr)', () => {
  const params = () => {
    const z = Zar.parse(new Uint8Array(readFileSync(resolve(DISC!, UI_PARAMS_RDR.archive))));
    const k = z.root.children.find((c) => c.name.toLowerCase() === UI_PARAMS_RDR.member.toLowerCase())!;
    return readSoftKeyboards(parseRdr(z.data(k)));
  };
  const CASES: [string, string, number, string][] = [
    // dialog, animation, a code point whose UTF-8 is wider than one byte, how many of it the byte cap lets through
    [CREATE_CLAN, 'SetVariable', 0x3042, 'U+3042 x 10 (30 of 31 bytes)'],
    [MANAGE_ROSTER_LEADER, 'clan_tag', 0x3042, 'U+3042 x 3 (9 of 15 bytes: the 3 characters bind first)'],
    [MANAGE_ROSTER_LEADER, 'SendClanMessage', 0xe9, 'U+00E9 x 99 (198 of 199 bytes)'],
    [INVITED_PLAYERS, 'invite_player', 0x3042, 'U+3042 x 10 (30 of 31 bytes)'],
    [MANAGE_ROSTER, 'playerinfo_send_message', 0xe9, 'U+00E9 x 27 (54 of 55 bytes)'],
  ];

  it.each(CASES)('%s / %s: one character past MaxChars refused; a wide character past MaxBytes refused (%s)', (dialog, anim, wide) => {
    const req = keyboards(dialog).find((k) => k.anim === anim)!.req;
    const p = params();
    const a = openedOn(p, req);
    typeUsb(a, Array.from({ length: req.maxChars + 1 }, () => usb(0x04)));                // 'a' (HID 0x04), one past the cap
    expect(a.kb.text).toBe('a'.repeat(req.maxChars));
    const b = openedOn(p, req);
    const width = wide < 0x80 ? 1 : wide < 0x800 ? 2 : 3;
    const fits = Math.min(req.maxChars, Math.floor(req.maxBytes / width));
    for (let i = 0; i < fits; i++) expect(b.kb.insert(wide), `${i}`).toBe(true);
    expect(b.kb.insert(wide)).toBe(false);
    expect(b.kb.text).toBe(String.fromCodePoint(wide).repeat(fits));
  });
});
