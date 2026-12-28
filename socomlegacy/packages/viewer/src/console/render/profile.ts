import { MATCH_NAME_MAX, NEW_NAME_MAX, PERSONA_WORDS } from '../adapters/profile';
import { linkedWire } from '../../linkedWire';
import { ownNameShown } from '../../streamerMode';
import { SHARE_CODE_LEAD, SHARE_CODE_TITLE } from '../../discShareWords';
import { DISCSHARE_CODE_LENGTH } from '../../discShareWire';
import { esc, ico, type IconName } from '../icons';
import { screenHead } from './head';
import { rowHtml as lxRow, stepRowHtml, type Row } from './rows';
export { stepRowHtml };
import { PERSONA_TOWN_MAX_CHARS } from '../../modern/profile/cardEdits';
import { TAUNT_MAX_CHARS } from '../../taunts';
import {
  PERSONA_DELETE_ROW, PERSONA_EDIT_ROWS, PERSONA_GENDER_ROW, PERSONA_NEW_ROWS, PERSONA_TOWN_ROW, type Adapters, type ConsoleState, type PersonaEditorView,
  type PhraseRow, type BoardPlace, type RecordRead, type ServiceRecordView, waysOf,
} from '../state';
import { mapLabel } from '@s2u/archive/mapNames';
import { int } from '../../site/statFormat';
import { browseCardHtml, browseRowHtml, stateBlockHtml, type BrowseCard, type BrowseFact, type BrowseRow, type BrowseState } from './browse';

/**
 * The Profile category's screens (CX-PERSONA of the console launcher plan; OT.R60 (c)): the persona list, one persona's
 * editor, the new persona's form and the Service record, pushed as the Armory's lists are, over `../adapters/profile` --
 * drawn, since LR-4 (the launcher redesign plan, the row "Profile"), in the artifact's panel (its "Profiles" and
 * "Service Record" panels wearing the card's and the server's semantics): the panel head (`./head`, with the Readout's
 * checks and a description), LR-1's rows (`./rows`) per persona and per record line, a select row with real step marks
 * for a roller (`stepRowHtml`), and the aside. A field is typed in the sign-in dialog's field over the on-screen keyboard and Delete asks the console's
 * Confirm (`./overlay`); the legend's prompts are `./legend`'s. The rows sit in their own scroll container (`data-scroll`,
 * CX-11). Every string from the card, the disc, the server or the page is set as text. A browser adaptation with no
 * original (OT.R28): nothing of the game's behaviour.
 */

/** One row of the persona list: a persona, the session's persona the card does not hold, a note, New persona, the match name. */
export interface PersonaItem {
  kind: 'persona' | 'session' | 'note' | 'new' | 'match-name';
  icon: IconName;
  title: string;
  sub: string;
  state?: [string, string];
  /** What Cross does (the legend's word), or null: nothing. */
  verb: string | null;
  /** A persona's record key (`persona`). */
  id?: string;
  /** Why the edit waits (the overlay's lock): Cross says it. */
  locked?: string;
  /** New persona's Cross is its universe's Try again. */
  retry?: boolean;
}

const SIGNED_IN: [string, string] = ['SIGNED IN', 'ready'];

/** The persona list's rows, in order: the session's persona when the card does not hold it, the card's, New persona, the match name. */
export function personaItems(a: Adapters): PersonaItem[] {
  const P = a.profile;
  if (!P) return [];
  const v = P.personas();
  const lock = P.locked();
  const name = ownNameShown(P.matchName());                         // STREAMER-P1: YOU while details are Hidden
  const match: PersonaItem = {
    // Locked, the row says why on itself, as New persona's does (OT.R60's refinement: each locked row in one line).
    kind: 'match-name', icon: lock ? 'lock' : 'display', title: 'Match name', sub: lock ?? `${name || 'Not set'} · ${PERSONA_WORDS.matchNameSub}`, verb: lock ? null : 'Edit',
    ...(lock ? { locked: lock } : {}),
  };
  if (v.kind === 'unreadable') return [{ kind: 'note', icon: 'card', title: 'Memory card', sub: v.line, verb: null }, match];
  const out: PersonaItem[] = [];
  if (v.signedIn !== null && !v.held) out.push({ kind: 'session', icon: 'user', title: ownNameShown(v.signedIn), sub: 'Signed in on this server · not on this memory card', state: SIGNED_IN, verb: null });
  for (const p of v.rows) {
    out.push({
      kind: 'persona', icon: 'user', title: ownNameShown(p.name), sub: `Server: ${p.host === '' ? 'this server' : p.host}`, verb: lock ? 'Open' : 'Edit', id: p.id,
      ...(p.signedIn ? { state: SIGNED_IN } : {}),
    });
  }
  if (v.empty) out.push({ kind: 'note', icon: 'card', title: v.empty, sub: v.slotLine, verb: null });
  const c = v.create;
  if (lock) out.push({ kind: 'new', icon: 'lock', title: 'Save to card', sub: lock, verb: null, locked: lock });
  else if (c.kind === 'ready') out.push({ kind: 'new', icon: 'plus', title: 'Save to card', sub: c.line, verb: 'Save to card' });
  else if (c.kind === 'failed') out.push({ kind: 'new', icon: 'alert', title: 'Save to card', sub: c.line, verb: 'Try again', retry: true });
  else out.push({ kind: 'new', icon: c.kind === 'full' ? 'lock' : 'plus', title: 'Save to card', sub: c.line, verb: null });
  out.push(match);
  return out;
}

/** The editor's rows' labels and values, in `PERSONA_EDIT_ROWS`' order (the town, the gender, the ten phrases, Delete). */
export function editorRows(v: Extract<PersonaEditorView, { kind: 'ok' }>): { label: string; value: string; phrase?: PhraseRow }[] {
  return [
    { label: 'Home town', value: v.town },
    { label: 'Gender', value: v.gender === 1 ? 'Female' : 'Male' },
    ...v.phrases.map((p) => ({ label: p.label, value: p.value, phrase: p })),
    { label: 'Remove from card', value: 'Remove' },
  ];
}

/**
 * One row of the Service record (LUI-14): an account fact, a note, a PLAYER INFO row, a leaderboard figure (`ours`), a
 * board with its places (all time, this week, today), a weapon, a map, or a mission's loadouts.
 */
export interface RecordRow {
  kind: 'fact' | 'note' | 'pinfo' | 'lb' | 'board' | 'weapon' | 'map' | 'mission';
  title: string;
  value: string;
  adaptation?: boolean;
  ours?: boolean;
  places?: readonly BoardPlace[];
}

/** LUI-14: the record page's sections in their order, each its head, its rows, and the shared block while read or refused. */
export type RecordSectionId = 'info' | 'account' | 'leaderboard' | 'boards' | 'weapons' | 'maps' | 'loadouts';
export interface RecordSection { id: RecordSectionId; rows: RecordRow[]; state?: BrowseState }
const SECTION_HEADS: Readonly<Record<RecordSectionId, string>> = {
  info: 'Player info', account: 'Account', leaderboard: 'Leaderboard', boards: 'Board positions', weapons: 'Kills by weapon', maps: 'Maps played', loadouts: 'Loadouts',
};

/**
 * FRIENDS_EMPTY_HINT_ADAPTATION (Trello d3xR0sr2, item 3; product track): the one line the Service record adds under
 * Friends when the count is 0, so a new account's empty list does not read as broken. A browser adaptation with no
 * original: the game's FRIENDS page (`dlgFriendList.rdr`) draws nothing on an empty list -- only MESSAGE, VIEW INFO or
 * REMOVE FRIEND pressed over it draws its literal "No Friends in your list." (research 269 §3.1) -- and nothing here
 * changes that page. The words follow the port's add path: FRIENDS' ADD NEW FRIEND by name, found only while that
 * player holds a room or game seat -- in a lobby or a game, not logged in at the menus (`FRIEND_REQUEST_BY_NAME_ADAPTATION`,
 * FindPlayer's rule, `packages/central/src/chat.ts` `findPlayer`), kept until he answers with CONFIRM
 * FRIEND, which puts him on the asker's list (`FRIEND_LIST_ONE_WAY_READING`; research 268 §2.1, §2.3).
 */
export const FRIENDS_EMPTY_HINT_ADAPTATION = 'Add a friend with FRIENDS > ADD NEW FRIEND and the name of a player in a lobby or game; they join your list once they confirm.';

/**
 * LUI-14 (the render of 6885ac6167): the note over PLAYER INFO when the record holds no counted match but Maps played
 * lists one -- a match cut short, with bots or under the minimum ends and is listed, yet is never folded into the
 * record -- so the page does not say "No matches recorded yet" over a map played.
 */
export const RECORD_UNCOUNTED_TITLE = 'No counted match yet';
export const RECORD_UNCOUNTED_LINE = 'Maps played below lists every match that ended';

/** LUI-14: a read being read or refused as the shared block (`./browse` `stateBlockHtml`); its value read, none. */
function readBlock(r: RecordRead<unknown>, reading: string): BrowseState | undefined {
  return r.kind === 'loading' ? { kind: 'loading', title: reading } : r.kind === 'failed' ? { kind: 'error', title: r.words } : undefined;
}

/**
 * LUI-14 (docs/plans/2026-12-09-launcher-submenus.md, "Service record"): the record page's sections, in order -- PLAYER
 * INFO whole as the server serves it (`statsRecord.ts` `playerInfoLines`, its captions as they are; a blank row left
 * out) under its note; the account (friends, ignored, the ladder); then, where the standing is read (`ProfileAdapter`
 * `standing`), the leaderboard's figures (each Ours, LCM.R12), the account's place on every board, its kills by weapon
 * and its maps played; then the loadouts, each named by its map (`@s2u/archive` `mapLabel`, OT.R113), never its code.
 * The name, the rank and the clan are the card's. A section the data lacks is not drawn (CX.R5): no standing (signed out
 * of it, a 401), no leaderboard and no board.
 */
export function recordSections(a: Adapters): RecordSection[] {
  const v = a.profile?.record();
  if (!v || v.kind === 'signed-out') return [];
  const out: RecordSection[] = [];
  const r = v.record;
  const st = a.profile?.standing?.() ?? null;
  // finding C: the refused block is a button, its click the Try again (`../grammar` `pfrefresh`: the page read again)
  if (r.kind !== 'ok') out.push({ id: 'info', rows: [], state: r.kind === 'loading' ? { kind: 'loading', title: 'Reading your record' } : { kind: 'error', title: r.words, hint: { button: 'cross', label: 'Try again' }, act: 'pfrefresh' } });
  else {
    const info: RecordRow[] = [];
    // The render of 6885ac6167: a record never posted (central folds only a counted result into it, `modernHttp.ts`
    // `lastResult`) beside a map played (`/maps` lists every ended match, `statsApiHttp.ts` `playerMaps`): said as what it is.
    const played = st?.maps.kind === 'ok' && st.maps.value.length > 0;
    if (r.note && !r.note.adaptation && played) info.push({ kind: 'note', title: RECORD_UNCOUNTED_TITLE, value: RECORD_UNCOUNTED_LINE });
    else if (r.note) info.push({ kind: 'note', title: r.note.text, value: '', ...(r.note.adaptation ? { adaptation: true } : {}) });
    for (const x of r.rows) if (x.label.trim() !== '') info.push({ kind: 'pinfo', title: x.label.trim(), value: x.value.trim() });
    out.push({ id: 'info', rows: info, ...(info.length ? {} : { state: { kind: 'empty' as const, title: 'Nothing recorded yet' } }) });
    const account: RecordRow[] = [{ kind: 'fact', title: 'Friends', value: String(r.friends) }];
    if (r.friends === 0) account.push({ kind: 'note', title: FRIENDS_EMPTY_HINT_ADAPTATION, value: '', adaptation: true });
    account.push({ kind: 'fact', title: 'Ignored', value: String(r.ignored) }, { kind: 'fact', title: 'Ladder', value: r.ladder });
    out.push({ id: 'account', rows: account });
  }
  if (st) {
    const c = st.career;
    out.push(c.kind !== 'ok' ? { id: 'leaderboard', rows: [], state: readBlock(c, 'Reading your leaderboard figures')! }
      : !c.value ? { id: 'leaderboard', rows: [], state: { kind: 'empty', title: 'Not on the leaderboard yet' } }
      : { id: 'leaderboard', rows: c.value.figures.map((f): RecordRow => ({ kind: 'lb', title: f.label, value: f.value, ours: true })) });
    const p = st.positions;
    if (p.kind !== 'none') {
      out.push(p.kind !== 'ok' ? { id: 'boards', rows: [], state: readBlock(p, 'Reading your board positions')! }
        : !p.value.length ? { id: 'boards', rows: [], state: { kind: 'empty', title: 'Not on any board yet' } }
        : { id: 'boards', rows: p.value.map((b): RecordRow => ({ kind: 'board', title: b.label, value: '', places: [b.all, b.week, b.day] })) });
    }
    const w = st.weapons;
    out.push(w.kind !== 'ok' ? { id: 'weapons', rows: [], state: readBlock(w, 'Reading your kills by weapon')! }
      : !w.value.length ? { id: 'weapons', rows: [], state: { kind: 'empty', title: 'No kills yet' } }
      : { id: 'weapons', rows: w.value.map((x): RecordRow => ({ kind: 'weapon', title: x.name, value: int(x.kills) })) });
    const m = st.maps;
    out.push(m.kind !== 'ok' ? { id: 'maps', rows: [], state: readBlock(m, 'Reading your maps played')! }
      : !m.value.length ? { id: 'maps', rows: [], state: { kind: 'empty', title: 'No maps yet' } }
      : { id: 'maps', rows: m.value.map((x): RecordRow => ({ kind: 'map', title: x.name, value: int(x.matches) })) });
  }
  const l = v.loadouts;
  if (l.kind === 'loading') out.push({ id: 'loadouts', rows: [], state: { kind: 'loading', title: 'Reading your loadouts' } });
  else if (l.kind === 'failed') out.push({ id: 'loadouts', rows: [], state: { kind: 'error', title: l.words, line: 'Your loadouts could not be read' } });
  else if (l.missions.length === 0) out.push({ id: 'loadouts', rows: [], state: { kind: 'empty', title: 'No loadout saved on this account yet' } });
  else out.push({ id: 'loadouts', rows: l.missions.map((x): RecordRow => ({ kind: 'mission', title: mapLabel(x.mission), value: `SEAL ${x.seal} · Terrorist ${x.terrorist}` })) });
  return out;
}

/** The Service record's rows, in the pad's order: every section's, as `recordSections` lists them (LUI-14). */
export function recordRows(a: Adapters): RecordRow[] {
  return recordSections(a).flatMap((s) => s.rows);
}

/**
 * The text field's words and cap for what it edits: the match name's 30 (`cleanMatchName`), the hometown keyboard's 20
 * (`PERSONA_TOWN_MAX_CHARS`), a phrase's 45 (`TAUNT_MAX_CHARS`), the name keyboard's 14 (`PERSONA_NAME_MAX`) -- the retired
 * section's fields' `maxLength`. `done` is the keyboard's Done key's word ("named for the action", the OnScreenKeyboard
 * README): the edits save; the new persona's fields are kept for its Create.
 */
export function fieldMeta(s: ConsoleState, a: Adapters): { title: string; lead: string; cap: number; done: string } {
  const t = s.fd.target;
  if (t.kind === 'match-name') return { title: 'Match name', lead: `${PERSONA_WORDS.matchNameSub}. Printable characters only.`, cap: MATCH_NAME_MAX, done: 'SAVE' };
  if (t.kind === 'town') return { title: 'Home town', lead: 'Up to 20 characters; it may be empty.', cap: PERSONA_TOWN_MAX_CHARS, done: 'SAVE' };
  if (t.kind === 'new-name') return { title: 'Profile name', lead: 'Use your sign-in name, up to 14 characters without double quotes.', cap: NEW_NAME_MAX, done: 'DONE' };
  if (t.kind === 'new-town') return { title: 'Home town', lead: 'Up to 20 characters; it may be empty.', cap: PERSONA_TOWN_MAX_CHARS, done: 'DONE' };
  // DSH-4: the sender's code entry (`./discShare`), over the same field.
  if (t.kind === 'share-code') return { title: SHARE_CODE_TITLE, lead: SHARE_CODE_LEAD, cap: DISCSHARE_CODE_LENGTH, done: 'DONE' };
  // CROSSHAIR-COLOUR: a typed Settings row (the options adapter's `typed`), over the same field.
  if (t.kind === 'option') { const m = a.options.typed?.meta(t.row) ?? null; return { title: m?.title ?? '', lead: m?.lead ?? '', cap: m?.cap ?? 0, done: 'SAVE' }; }
  const v = s.pf.id === null ? null : a.profile?.editor(s.pf.id) ?? null;
  const help = v?.kind === 'ok' ? v.help[t.phrase] : '';
  return { title: `${t.phrase === 'taunts' ? 'Taunt' : 'Message'} ${t.slot + 1}`, lead: help, cap: TAUNT_MAX_CHARS, done: 'SAVE' };
}

/** The new persona's rows' labels and values, in `PERSONA_NEW_ROWS`' order. */
export function newRows(s: ConsoleState): { label: string; value: string }[] {
  const n = s.pf.nw;
  return [
    { label: 'Name', value: n.name ? ownNameShown(n.name) : 'Enter a name' },
    { label: 'Home town', value: n.town || 'Optional' },
    { label: 'Gender', value: n.gender === 1 ? 'Female' : 'Male' },
    { label: 'Save to card', value: 'Save' },
  ];
}

/**
 * The screens stand only over a profile adapter; an editor whose persona is gone (deleted, the card changed) goes back
 * to the list; each screen's focus on one of its rows.
 */
export function normalizeProfile(s: ConsoleState, a: Adapters): void {
  const P = a.profile;
  const ours = s.screen === 'persona' || s.screen === 'personaEdit' || s.screen === 'personaNew' || s.screen === 'record';
  if (!ours) return;
  if (!P) { s.screen = 'home'; return; }
  if (s.screen === 'personaEdit' && (s.pf.id === null || P.editor(s.pf.id).kind === 'gone')) { s.screen = 'persona'; s.pf.id = null; }
  if (s.screen === 'persona') s.pf.row = Math.max(0, Math.min(s.pf.row, personaItems(a).length - 1));
  if (s.screen === 'personaEdit') s.pf.edit = Math.max(0, Math.min(s.pf.edit, PERSONA_EDIT_ROWS - 1));
  if (s.screen === 'personaNew') s.pf.nw.row = Math.max(0, Math.min(s.pf.nw.row, PERSONA_NEW_ROWS - 1));
  // LATER 2380: not while the record is read again (Refresh): its sections have no rows then, and a clamp there would leave
  // the focus on the first row once they come back. As the replays list (`../state` `normalize`, a list loading kept).
  if (s.screen === 'record' && !recordReading(P)) s.pf.rec = Math.max(0, Math.min(s.pf.rec, recordRows(a).length - 1));
}

/** LATER 2380: the signed-in record, or a part of it, still being read (its rows not there yet). */
function recordReading(P: NonNullable<Adapters['profile']>): boolean {
  const v = P.record();
  if (v.kind !== 'signed-in') return false;
  if (v.record.kind === 'loading' || v.loadouts.kind === 'loading') return true;
  const st = P.standing?.() ?? null;
  return !!st && [st.career, st.positions, st.weapons, st.maps].some((r) => r.kind === 'loading');
}

const head = (eyebrow: string, title: string, checks = '', back: string | null = 'Profile', desc = ''): string =>
  screenHead(`${ico('user')}${esc(eyebrow)}`, title, back, checks, desc);

/** The screen's aside (the Options aside's anatomy): its head, one line, a note. CX-LOBBIES' screens draw it too. */
export const aside = (label: string, title: string, about: string, note: string): string => `<aside class="cx-aside" aria-label="${esc(label)}">
        <div class="cx-readout__head">${esc(title)}</div>
        <p>${esc(about)}</p>
        ${note ? `<p class="cx-aside__note">${esc(note)}</p>` : ''}
      </aside>`;

/** The ScreenHead's checks (the Readout's): each line with its check or its wait mark. CX-LOBBIES' screens draw them too. */
export const checksOf = (lines: readonly { text: string; ok: boolean; attr?: string; mark?: string }[]): string => (lines.length === 0 ? ''
  : `<ul class="cx-checks" aria-label="About">${lines.map((l) => `<li class="cx-check ${l.ok ? '' : 'is-wait'}"${l.attr ?? ''}>${l.mark ?? ico(l.ok ? 'check' : 'alert')}${esc(l.text)}</li>`).join('')}</ul>`);

/** LR-4: the panel heads' lines under the Persona screens' titles. */
const PERSONA_DESC = 'Save profile names here for faster sign-in. Removing a name leaves your online profile intact.';
const PERSONA_EDIT_DESC = 'Edit home town, gender and shared phrases on this card. Your sign-in name stays the same.';
/** Where an online profile is made: with the provider, or (PSYNC-2) as a central without one says of itself. */
const personaNewDesc = (a: Adapters): string => 'Save an existing profile name on this card. ' + (waysOf(a)?.registrationClosed ? 'This server is not taking new profiles.'
  : !linkedWire() || (waysOf(a)?.registrationOpen && !a.linked?.enabled) ? 'To create an online profile, start the game and choose ONLINE.'
  : linkedWire()!.newProfileWords);

/**
 * A persona list row as the artifact's "Profiles" panel draws a profile (LR-4): a persona (or the session's) its name,
 * its line and its side value (SIGNED IN), New persona the create action (primary when it can be made, its alert when
 * the universe refused, muted otherwise), the match name a row with its line; a row whose Cross does nothing muted; a
 * locked row its lock.
 */
function personaRow(x: PersonaItem, i: number, focused: boolean): string {
  const o = { focused, index: i, act: 'pfrow' };
  const id = `pf-${i}`;
  if (x.kind === 'new') {
    const tone = x.verb === null ? 'muted' as const : x.retry ? undefined : 'primary' as const;
    return lxRowWith({ kind: 'action', id, label: x.title, hint: x.sub, ...(tone ? { tone } : {}) }, o, x.icon === 'plus' ? {} : { icon: x.icon });
  }
  return lxRowWith({ kind: 'list', id, label: x.title, ...(x.sub ? { hint: x.sub } : {}), ...(x.state ? { value: x.state[0] } : {}) }, o,
    { muted: x.verb === null, ...(x.icon === 'lock' ? { icon: 'lock' as const } : {}), ...(x.state?.[1] === 'ready' ? { tone: 'good' as const } : {}) });
}

/** The persona list: the card's personas, New persona and the match name; the aside says what the focused row is. */
export function personaHtml(s: ConsoleState, a: Adapters): string {
  const items = personaItems(a);
  const v = a.profile?.personas();
  const lock = a.profile?.locked() ?? null;
  const checks: { text: string; ok: boolean }[] = [];
  if (v?.kind === 'ok') {
    if (v.signedIn !== null) checks.push({ text: `Signed in as ${ownNameShown(v.signedIn)}`, ok: true });
    if (v.slotLine) checks.push({ text: v.slotLine, ok: true });
  }
  if (lock) checks.push({ text: lock, ok: false });
  const f = items[s.pf.row];
  const about = !f ? aside('About your profiles', 'Memory card', PERSONA_DESC, '')
    : f.kind === 'persona' ? aside('About this profile', f.title, PERSONA_EDIT_DESC, f.locked ?? lock ?? '')
    : f.kind === 'new' ? aside('About saving', 'Save to card', personaNewDesc(a), f.sub)
    : f.kind === 'match-name' ? aside('About the match name', 'Match name', PERSONA_WORDS.matchNameSub, lock ?? '')
    : aside('About your profiles', f.title, f.sub, '');
  return `<section class="cx-screen" aria-label="Profile" data-key="persona">
    ${head('Profile', 'Profiles', checksOf(checks), 'Profile', PERSONA_DESC)}
    <div class="cx-screen__body">
      <div class="cx-rlist" role="group" aria-label="Profiles" data-scroll data-key="pf-list">${items.map((x, i) => personaRow(x, i, i === s.pf.row)).join('')}</div>
      ${about}
    </div>
  </section>`;
}

/** One persona's editor: its home town, its gender, the card's ten phrases, Delete; locked rows say why. */
export function personaEditHtml(s: ConsoleState, a: Adapters): string {
  const v = s.pf.id === null ? null : a.profile?.editor(s.pf.id) ?? null;
  if (!v || v.kind !== 'ok') {
    return `<section class="cx-screen" aria-label="Profile" data-key="persona-edit">${head('Profiles · Memory card', 'Profile', '', 'Profiles')}<div class="cx-screen__body"><div class="cx-rlist" role="group" data-scroll data-key="pf-edit"></div></div></section>`;
  }
  const rows = editorRows(v);
  const locked = v.locked !== null;
  const checks = [{ text: `Server: ${v.host === '' ? 'this server' : v.host}`, ok: true }];
  if (v.slotLine) checks.push({ text: v.slotLine, ok: true });
  if (v.locked) checks.push({ text: v.locked, ok: false });
  const r = s.pf.edit;
  const f = rows[r];
  const about = r === PERSONA_TOWN_ROW ? aside('About this row', 'Home town', 'Up to 20 characters; it may be empty.', v.locked ?? '')
    : r === PERSONA_GENDER_ROW ? aside('About this row', 'Gender', 'Left and Right change it; it is saved at once.', v.locked ?? '')
    : r === PERSONA_DELETE_ROW ? aside('About this row', 'Remove from card', 'Remove the saved name from this card. You can still sign in online.', v.locked ?? '')
    : aside('About this row', f?.label ?? '', f?.phrase ? v.help[f.phrase.kind] : '', v.locked ?? (f?.phrase?.gated === 'locked' ? 'The game\'s own text comes from the game disc; edit to use your own.' : ''));
  const body = rows.map((x, i) => {
    const o = { focused: i === r, index: i, act: 'pfedit' };
    if (i === PERSONA_GENDER_ROW) return stepRowHtml('pfedit', 'pfstep', i, i === r, x.label, x.value, { muted: locked });
    if (i === PERSONA_DELETE_ROW) return lxRowWith({ kind: 'action', id: 'pf-delete', label: x.label, tone: locked ? 'muted' : 'danger' }, o);
    return lxRowWith({ kind: 'list', id: `pf-edit-${i}`, label: x.label, value: x.value }, o, { muted: locked, ...(x.phrase?.gated ? { attrs: 'data-gated' } : {}) });
  }).join('');
  return `<section class="cx-screen" aria-label="${esc(`Profile · ${ownNameShown(v.name)}`)}" data-key="persona-edit">
    ${head('Profiles · Memory card', ownNameShown(v.name), checksOf(checks), 'Profiles', PERSONA_EDIT_DESC)}
    <div class="cx-screen__body">
      <div class="cx-rlist" role="group" aria-label="Profile" data-scroll data-key="pf-edit">${body}</div>
      ${about}
    </div>
  </section>`;
}

/** The new persona's form: its name, home town and gender, then Create; the server it is filed under in the head. */
export function personaNewHtml(s: ConsoleState, a: Adapters): string {
  const v = a.profile?.personas();
  const c = v?.kind === 'ok' ? v.create : null;
  const checks = c ? [{ text: c.line, ok: c.kind === 'ready' }] : [];
  if (v?.kind === 'ok' && v.slotLine) checks.push({ text: v.slotLine, ok: true });
  const rows = newRows(s);
  const r = s.pf.nw.row;
  const about = r === 0 ? aside('About this row', 'Name', 'Enter your existing profile name exactly as you use it to sign in.', '')
    : r === 1 ? aside('About this row', 'Home town', 'Up to 20 characters; it may be empty.', '')
    : r === 2 ? aside('About this row', 'Gender', 'Left and Right change it.', '')
    : aside('About this row', 'Save to card', 'Save a shortcut for the next time you sign in.', c?.line ?? '');
  const body = rows.map((x, i) => {
    const o = { focused: i === r, index: i, act: 'pfnew' };
    if (i === 2) return stepRowHtml('pfnew', 'pfnewstep', i, i === r, x.label, x.value);
    if (i === PERSONA_NEW_ROWS - 1) return lxRowWith({ kind: 'action', id: 'pf-create', label: x.label, tone: 'primary' }, o);
    return lxRowWith({ kind: 'list', id: `pf-new-${i}`, label: x.label, value: x.value }, o);
  }).join('');
  return `<section class="cx-screen" aria-label="Save to card" data-key="persona-new">
    ${head('Profiles · Memory card', 'Save to card', checksOf(checks), 'Profiles', personaNewDesc(a))}
    <div class="cx-screen__body">
      <div class="cx-rlist" role="group" aria-label="Save to card" data-scroll data-key="pf-new">${body}</div>
      ${about}
    </div>
  </section>`;
}

/** The rank's mark (`../adapters/profile` `RankView`): the design's star, the disc's medal picture, or none. */
function rankCheck(a: Adapters): { text: string; ok: boolean; attr: string; mark: string }[] {
  const v = a.profile?.record();
  const r = v?.kind === 'signed-in' ? v.rank : null;
  if (!r) return [];
  const mark = r.mark === 'star' ? ico('star') : r.mark === 'medal' && r.picture ? `<img class="cx-ico" src="${esc(r.picture)}" alt="" aria-hidden="true" data-medal-picture>` : '';
  return [{ text: r.rank, ok: true, attr: ` data-rank data-medal="${r.medal}" data-mark="${r.mark}" title="${esc(r.band)}"`, mark }];
}

/**
 * LR-4 (the launcher redesign plan, the row "Profile"): an LR-1 row (`./rows` `rowHtml`) carrying what this screen's
 * rows carried before -- their own data marks (`attrs`, set before the class), an icon where the old item had a lock or
 * an alert, the old chip's ready tone as the info rows' good (`tone`), and a row whose Cross does nothing drawn as the
 * artifact's muted row (`aria-disabled`, as a muted action). The row's act, index and id stay `rowHtml`'s. `./loadouts`
 * draws its rows so too.
 */
export function lxRowWith(r: Row, o: { focused: boolean; index: number; act: string }, x: { attrs?: string; icon?: IconName; muted?: boolean; tone?: 'good' } = {}): string {
  return lxRow(r, { ...o, ...x });
}

/**
 * LUI-14: the panel head's one line under the title, in plain words (one line of the head's 40 characters, so the card
 * keeps its room at 1280x720: test/console/recordBrowseFit.test.ts).
 */
export const RECORD_DESC = 'Your record and standing on this server.';

/** LUI-14: the periods of a board's places, in the leaderboard's words (`../../leaderboard/model` `PERIODS`). */
const PERIOD_WORDS = ['All time', 'This week', 'Today'] as const;
/** LUI-14: the words for a board the account is on in no period, and its short form in one period's figure. */
const NOT_ON_BOARD = 'Not on this board yet';
const placeWords = (p: BoardPlace): string => (p ? `${p.pos} of ${p.total}` : 'Not yet');
/** LUI-14: a value this short is a figure at the row's right; a longer text (a home town, a description) the row's line. */
const FIGURE_CHARS = 12;

/**
 * LUI-14: a record row as a Browse row (`./browse`): a note muted (Cross does nothing on it); a board its three places
 * under their periods (a board it is on in no period says so in its line, with no figures); a mission its sides as
 * its line; any other its value as a figure (the leaderboard's with the Ours mark), or as its line when long.
 */
function recordBrowseRow(x: RecordRow, i: number): BrowseRow {
  const id = `rec-${i}`;
  if (x.kind === 'note') return { id, title: x.title, muted: true, ...(x.value ? { sub: x.value } : {}) };
  if (x.kind === 'mission') return { id, title: x.title, sub: x.value };
  if (x.kind === 'board') {
    const at = x.places ?? [];
    if (!at.some((p) => p)) return { id, title: x.title, sub: NOT_ON_BOARD };
    const said = PERIOD_WORDS.map((w, k) => `${w} ${at[k] ? placeWords(at[k]!) : NOT_ON_BOARD.toLowerCase()}`);
    return { id, title: x.title, figures: PERIOD_WORDS.map((label, k) => ({ label, value: placeWords(at[k] ?? null) })), label: `${x.title}, ${said.join(', ')}` };
  }
  if (x.value === '') return { id, title: x.title };
  return x.value.length <= FIGURE_CHARS ? { id, title: x.title, figures: [{ value: x.value, ...(x.ours ? { ours: true } : {}) }] } : { id, title: x.title, sub: x.value };
}

/**
 * LUI-14: the card -- no picture (the hero as tall as the name), the name its title; the rank with its mark (the
 * design's star, the disc's medal picture, or none) and its medal and band as before (`data-rank`); the clan, the
 * ranking (the account's place on the Score board over all time, the game's own Player Ranking, LCM.R12) and the score
 * where they are read; and Refresh (Square reads the page again).
 */
function recordCard(a: Adapters, v: Extract<ServiceRecordView, { kind: 'signed-in' }>): BrowseCard {
  const st = a.profile?.standing?.() ?? null;
  const facts: BrowseFact[] = [];
  if (v.record.kind === 'ok') facts.push({ label: 'Clan', value: v.record.clan });
  const score = st?.positions.kind === 'ok' ? st.positions.value.find((b) => b.by === 'score') : undefined;
  if (score) facts.push({ label: 'Ranking', value: score.all ? placeWords(score.all) : NOT_ON_BOARD });
  if (st?.career.kind === 'ok' && st.career.value) facts.push({ label: 'Score', value: int(st.career.value.rating) });
  const c = rankCheck(a)[0];
  return {
    label: 'Your service record', title: v.name, facts,
    ...(c ? { html: `<p class="cx-record__rank cx-tv-name"${c.attr}>${c.mark}${esc(c.text)}</p>` } : {}),
    actions: [{ button: 'square', label: 'Refresh', act: 'pfrefresh' }],                    // finding C: a click is its Square
  };
}

/**
 * LUI-14 (docs/plans/2026-12-09-launcher-submenus.md, "Service record"; was LR-4's label and value rows): the Service
 * record on LUI-0's Browse template (`./browse`) -- the list at the left in one scroll box (OT.R232), each section under
 * its head with its rows (the act `pfrec` and the index, as `recordRows` lists them) or the shared block while it is read
 * or refused; the card at the right. Signed out, the block alone, Cross Sign in. Every string from the server or the
 * card is escaped (`./browse` escapes its words; the card's rank line here). Its room: the LUI-14 block of
 * `../console.css`. A browser adaptation: nothing of the game.
 */
export function recordHtml(s: ConsoleState, a: Adapters): string {
  const v = a.profile?.record();
  let body: string;
  if (!v || v.kind === 'signed-out') {
    // finding C: signed out, the block is a button, its click the Sign in (`../grammar` `pfsignin`, the Cross)
    body = stateBlockHtml({ kind: 'empty', title: 'Signed out', ...(v ? { line: v.line, hint: { button: 'cross' as const, label: 'Sign in' }, act: 'pfsignin' } : {}) });
  } else {
    let i = 0;
    body = recordSections(a).map((sec) => `<h2 class="cx-record__head cx-tv-cap">${esc(SECTION_HEADS[sec.id])}</h2>`
      + sec.rows.map((x) => { const n = i++; return browseRowHtml(recordBrowseRow(x, n), n, { focused: n === s.pf.rec, act: 'pfrec', key: 'record' }); }).join('')
      + (sec.state ? stateBlockHtml(sec.state) : '')).join('');
  }
  const list = `<div class="cx-browse__list" data-scroll data-key="browse-record" role="group" aria-label="Service record">${body}</div>`;
  const card = v?.kind === 'signed-in' ? browseCardHtml(recordCard(a, v)) : '';
  return `<section class="cx-screen" aria-label="Service record" data-key="record">
    ${screenHead(`${ico('user')}Profile`, 'Service record', 'Profile', '', RECORD_DESC)}
    <div class="cx-screen__body"><div class="cx-browse"><div class="cx-browse__main">${list}</div>${card}</div></div>
  </section>`;
}
