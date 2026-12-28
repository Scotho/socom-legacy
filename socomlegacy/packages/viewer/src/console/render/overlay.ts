import { PLAIN_TEXT_FIELD } from '../../deviceKeyboard';
import { oskHtml, ownKeysHtml } from './keyboard';
import { signInHtml } from './signIn';
export { NAME_ID, PASSWORD_ID, REMEMBER_WORDS, SIGNIN_ADD_NEW_WORDS, SIGNIN_NO_ACCOUNT_WORDS } from './signIn';
import { btn, esc, ico, shoulders } from '../icons';
import { closeButtonHtml, dialogHeadHtml } from './close';
import { deployPanelHtml, deploySteps } from '../deployPanel';
import { LOAD_IN_DISC, loadInLobbyLinkAt, loadInPanelHtml } from '../../loadIn';
import { conflictOffer } from './remap';
import { installAppHtml } from './installApp';
import { senderDialogHtml } from './discShare';
import { SHARE_CLOSE_CONFIRM, SHARE_DEPLOY_CONFIRM } from '../../discShareWords';
import { XBOX_PICK_CONFIRM } from '../../xboxSetup';
import { extractHtml } from './extract';
import { fieldMeta } from './profile';
import { PERSONA_WORDS } from '../adapters/profile';
import { addressOf } from '../../inviteAddressHold';
import { directOnline, leftBehind, skipMenuOn, skipMenuOpens } from '../skipMenu';
import { selectedRoom, type Adapters, type ConsoleState } from '../state';

/**
 * The dialogs over the stage (the S2U Briefing design system's prototype, `renderOverlay`; its SignInDialog,
 * OnScreenKeyboard, Confirm and LaunchScreen READMEs) and the toast. A browser adaptation with no original (OT.R28).
 *
 * MODAL-CLOSE (the owner, 2026-10-17; OT.R62): every dialog's head carries the close button (`./close`), Circle's press:
 * what Circle does in that dialog -- on a confirm No, the safe answer. Escape does the same in every build (`../input`).
 */
/** The Search dialog's field (slice 2). */
export const SEARCH_ID = 'cx-search';

/**
 * The server's news (slice 2; the news section's texts, `../adapters/server`): the universe card -- name, users,
 * description, every news chunk -- and the announcement, signed in only (MU.R6). CX-29 (CX.R14): Circle closes it; the
 * project's News page is not linked from here. Every server text is drawn as text.
 */
function newsHtml(a: Adapters): string {
  const n = a.server.news?.();
  const u = n?.universe;
  const an = n?.announcement;
  const uni = !u || u.kind === 'waiting' ? '<p class="cx-dialog__note">Reading the universe…</p>'
    : u.kind === 'failed' ? '<p class="cx-dialog__note">The universe did not answer.</p>'
    : `<p class="cx-dialog__lead">${esc(u.name)} · ${u.users} / ${u.max} users</p>${u.description ? `<p class="cx-dialog__note">${esc(u.description)}</p>` : ''}${u.news.map((x) => `<p class="cx-dialog__note">${esc(x)}</p>`).join('')}`;
  const ann = !an || an.kind === 'signed-out' ? 'Sign in to read the server\'s announcement.'
    : an.kind === 'waiting' ? 'Reading the announcement…' : an.kind === 'failed' ? 'The announcement did not answer.' : an.text;
  return `<div class="cx-scrim" data-key="news"><div class="cx-dialog cx-dialog--lx is-focused" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="nw-title">
      ${dialogHeadHtml('Server news', 'nw-title', 'cx-dialog', true)}
      ${uni}
      <div class="cx-readout__head">Announcement</div>
      <p class="cx-dialog__note">${esc(ann)}</p>
    </div></div>`;
}

/**
 * Search (slice 2: the live lobby's name query, Triangle in the room list; "Controller UI" 2 and 5): the keyboard shown.
 * LUI-9: Search and filter -- the room filter Browse rooms' L2 / R2 stepped (the rooms adapter's `filters`) above the
 * name, L1 / R1 step it here (`../grammar` `pressSearch`), a click picks one; the filter shown is pressed.
 */
function searchHtml(s: ConsoleState, a: Adapters): string {
  const q = s.q;
  const filters = a.rooms.filters();
  const chips = filters.length > 1 ? `<div class="cx-filters" role="group" aria-label="Filter rooms">${shoulders('L1')}${filters.map((f, i) =>
    `<button type="button" class="cx-filter" aria-pressed="${i === s.rooms.filter}" data-act="filter" data-i="${i}"><span class="cx-label">${esc(f.label)}</span></button>`).join('')}${shoulders('R1')}</div>` : '';
  return `<div class="cx-scrim" data-key="search"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="sq-title">
      ${dialogHeadHtml('Search and filter', 'sq-title')}
      <p class="cx-dialog__lead">Which rooms to show, and rooms whose name holds what you type.</p>
      ${chips}
      <form class="cx-field" data-form="search">
        <span class="cx-field__label" id="sq-label">Name</span>
        <label class="cx-field__box ${q.text ? '' : 'is-empty'}" for="${SEARCH_ID}"><input class="s2u-visually-hidden" type="search" id="${SEARCH_ID}" name="query" autocomplete="off" ${PLAIN_TEXT_FIELD} maxlength="64" aria-labelledby="sq-label"><span aria-hidden="true">${q.text ? esc(q.text) : (s.ownKeys ? 'Type here' : 'Use the keys below, or type on a keyboard')}</span><span class="cx-caret"></span></label>
      </form>
      ${ownKeysHtml(s.deviceKeys, s.ownKeys)}
      ${oskHtml({ kr: q.kr, kc: q.kc, shift: q.shift || s.shiftHeld === true, focused: true }, 'qkey', 'SEARCH')}
    </div></div>`;
}

/** CX-PERSONA: the Profile's text field (the match name, a home town, a phrase, the new persona's name and home town). */
export const FIELD_ID = 'cx-profile-field';

/**
 * CX-PERSONA: the Profile's text field, in the sign-in dialog's parts -- its field box over a real text field, visually
 * hidden inside it (a keyboard types natively in every build, a field and not navigation), the on-screen keyboard, the
 * refusal on its error line in the retired section's words, and the count against the field's cap. Done is R2 (or the
 * keyboard's Done key); Circle cancels, nothing written.
 */
function fieldHtml(s: ConsoleState, a: Adapters): string {
  const fd = s.fd;
  const m = fieldMeta(s, a);
  const n = Array.from(fd.text).length;
  return `<div class="cx-scrim" data-key="field"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="fd-title">
      ${dialogHeadHtml(esc(m.title), 'fd-title')}
      ${m.lead ? `<p class="cx-dialog__lead">${esc(m.lead)}</p>` : ''}
      <form class="cx-field" data-form="field">
        <span class="cx-field__label" id="fd-label">${esc(m.title)}</span>
        <label class="cx-field__box ${fd.text ? '' : 'is-empty'}" for="${FIELD_ID}"><input class="s2u-visually-hidden" type="text" id="${FIELD_ID}" name="value" autocomplete="off" ${PLAIN_TEXT_FIELD} maxlength="${m.cap}" aria-labelledby="fd-label"><span aria-hidden="true">${fd.text ? esc(fd.text) : (s.ownKeys ? 'Type here' : 'Use the keys below, or type on a keyboard')}</span><span class="cx-caret"></span></label>
        ${fd.error ? `<p class="cx-field__error" role="alert">${esc(fd.error)}</p>` : ''}
      </form>
      ${ownKeysHtml(s.deviceKeys, s.ownKeys)}
      ${oskHtml({ kr: fd.kr, kc: fd.kc, shift: fd.shift || s.shiftHeld === true, focused: true }, 'fkey', m.done)}
      <p class="cx-dialog__note" data-field-count>${n}/${m.cap}</p>
    </div></div>`;
}

/** CX-PERSONA: a persona's Delete, behind the console's Confirm (No first and focused): the retired section's question (`DeletePersona`'s #603). */
export const PERSONA_DELETE_CONFIRM = { title: 'Remove from card?', no: 'Keep', yes: 'Remove' } as const;

function personaDeleteHtml(s: ConsoleState, a: Adapters): string {
  const v = s.pf.id === null ? null : a.profile?.editor(s.pf.id) ?? null;
  const name = v?.kind === 'ok' ? v.name : '';
  return wordsConfirmHtml(s, { ...PERSONA_DELETE_CONFIRM, lead: PERSONA_WORDS.deleteLead(name) });
}

/**
 * The USER AGREEMENT (slice 2; the live session: the original's `dlgUsagePolicy` after every login, its words and text
 * through `../adapters/session`). Not in the design: its text box has no cx component yet, so its scroll box is set
 * inline (a gap the notes name). Accept first and focused, as the original's arrival.
 */
function agreementHtml(s: ConsoleState, a: Adapters): string {
  const ag = a.session.agreement;
  // R681: the privacy notice in the agreement's box. The review of c8523cdb99 (finding 1): Accept and Decline are not drawn
  // over it -- the agreement is not on screen, so nothing there accepts or declines it; its button, focused (Cross), goes back.
  const privacyShown = s.ag.view === 'privacy' && !!ag?.privacy;
  return `<div class="cx-scrim" data-key="agreement"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="ag-title">
      ${dialogHeadHtml(esc(privacyShown ? ag.privacy!.button : ag?.title ?? 'User agreement'), 'ag-title')}
      ${privacyShown ? '' : `<p class="cx-dialog__lead">${esc(ag?.lead ?? '')}</p>`}
      <div class="cx-dialog__note" data-agreement-text tabindex="0" style="max-height: 22rem; overflow-y: auto; white-space: pre-wrap">${esc(privacyShown ? s.ag.privacy ?? '' : s.ag.text)}</div>
      ${privacyShown ? '' : `<button type="button" class="cx-toggle ${s.ag.row === 0 ? 'is-focused' : ''}" data-act="agree" data-i="0" data-fk="ag-0" ${s.ag.usage === 'Loading' ? 'disabled' : ''}><span>${s.ag.usage ?? 'Accept'}</span></button>
      <button type="button" class="cx-toggle ${s.ag.row === 1 ? 'is-focused' : ''}" data-act="agree" data-i="1" data-fk="ag-1"><span>${s.ag.usage ? 'Back' : 'Decline'}</span></button>`}
      ${s.ag.notice ? `<button type="button" class="cx-toggle is-focused" data-act="ag-privacy" data-fk="ag-privacy" ${s.ag.notice === 'Loading' ? 'disabled' : ''}><span>${s.ag.notice}</span></button>
        <button type="button" class="cx-dialog__note" data-act="ag-cancel" data-fk="ag-cancel">Back</button>`
        : ag?.privacy ? `<button type="button" class="cx-dialog__note${privacyShown ? ' is-focused' : ''}" data-act="ag-privacy" data-fk="ag-privacy">${esc(privacyShown ? ag.privacy.back : ag.privacy.button)}</button>` : ''}
    </div></div>`;
}

// SKIP-MENU (LR.R33): where the hand-over enters (`../skipMenu` `skipMenuOpens`, the path `../adapters/launch` `gamePage`
// leaves) while it is on: the title screen (the base), LOGIN (LOGIN's route), or -- the review fold (2) -- a kept link's
// place. Off, the title screen's words as before.
const OPENS_NOTE = { title: 'The game opens at its own title screen.', login: 'The game opens at its own LOGIN screen.', link: 'The game opens where your link points.' } as const;
function launchHtml(s: ConsoleState, a: Adapters): string {
  // The target named when START was pressed (slice 3: the hand-over signs out first, which clears it); the sample
  // adapters' page never signs out, and reads it as the prototype did.
  const named = s.launch.target ?? (a.launch ? null : selectedRoom(s, a)?.name ?? null);
  const room = named !== null ? { name: named } : null;
  const path = globalThis.location?.pathname ?? '/';
  const base = String((import.meta.env as Record<string, unknown> | undefined)?.['BASE_URL'] ?? '/');
  const left = skipMenuOn() && !!globalThis.window && leftBehind(window, base);          // S2U-322: this page's own leftover address
  const opens = skipMenuOn() ? skipMenuOpens(path, base, true, left) : 'title';
  // WM-37 (`../../loadIn` `LOAD_IN_COVER_ADAPTATION`; the owner's "12 b approved on both", 2026-11-15; a browser
  // adaptation): the hand-over drawn by the shared DEPLOYING panel (`../deployPanel`) -- its words (the opening note, a
  // room's note), its error line, its Back button and its close button as before, the title DEPLOYING; the ordinary
  // route's steps the disc and where the game opens, its bar waiting (no share is known). On a lobby link's address it
  // draws the direct link's first stage (Disc) of four instead, so it and the cover after it read as one sequence.
  const extra = {
    titleId: 'launch-title', close: closeButtonHtml(), headClass: 'cx-launch__head', footClass: 'cx-launch__note',
    after: `${s.launch.error ? `<p class="cx-launch__note cx-field__error" role="alert">${esc(s.launch.error)}</p>` : ''}<button type="button" class="cx-launch__back is-focused" data-act="press" data-b="circle" data-fk="launch-back">${btn('circle')}Back to launcher</button>`,
  };
  const open = (attrs: string, panel: string): string =>
    `<div class="cx-launch dp-host" data-key="launch"${attrs} role="dialog" aria-modal="true" aria-labelledby="launch-title">${panel}</div>`;
  // The review's F1: whether this start is direct (a cover after it) is `../../lobbyLinkDirect`'s own, so the foot says
  // only what is true either way -- the link's place (`OPENS_NOTE.link`), no promise of no press.
  if (loadInLobbyLinkAt(path, base)) return open(' data-stage="disc"', loadInPanelHtml(LOAD_IN_DISC, { ...extra, foot: OPENS_NOTE.link, enter: true }));
  if (a.session.signedIn() && directOnline(addressOf(globalThis.location), base, skipMenuOn(), left)) {
    const foot = room ? `Join ${room.name} from the briefing rooms.` : 'Opening the online main menu with your selected profile.';
    return open(' data-stage="disc"', loadInPanelHtml(LOAD_IN_DISC, { ...extra, foot, enter: true }, true));
  }
  const target = room ? `Room ${room.name}` : opens === 'login' ? 'LOGIN screen' : opens === 'link' ? 'Your link' : 'Title screen';
  return open('', deployPanelHtml({
    kicker: 'Start', title: 'DEPLOYING', share: null, line: 'Starting SOCOM II from your disc image.', steps: deploySteps(['Disc', target], 0),
    foot: room ? `Room ${room.name} is your target. The game opens at its own LOGIN screen: sign in there, then join ${room.name} from the briefing rooms.` : OPENS_NOTE[opens],
    enter: true, ...extra,
  }));
}

function statesHtml(s: ConsoleState, a: Adapters): string {
  const rows = a.states?.rows() ?? [];
  return `<div class="cx-scrim" data-key="states"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="st-title" style="width: 44rem">
      ${dialogHeadHtml('Prototype states', 'st-title')}
      <p class="cx-dialog__lead">Not part of the launcher. Flip these to see how each screen handles them.</p>
      ${rows.map(([k, v], i) => `<button type="button" class="cx-toggle ${s.states.row === i ? 'is-focused' : ''}" data-act="stateflip" data-i="${i}" data-fk="state-${i}"><span>${esc(k)}</span><b>${esc(v)}</b></button>`).join('')}
      <p class="cx-dialog__note">Keys: arrows are the D-pad, Enter ✕, Esc ○, F □, T △, Q/E L1/R1, Z/C L2/R2, O the OPTIONS button (START), P this panel.</p>
    </div></div>`;
}

/**
 * The Confirm: sign out, or Decline's question over the agreement. The live session's words are the original's (#793,
 * #763, #246 No, #253 Yes; `../adapters/session`); the sample adapters keep the prototype's. No first and focused.
 */
function confirmHtml(s: ConsoleState, a: Adapters): string {
  if (s.confirmKind === 'kept') return keptConfirmHtml(s);
  if (s.confirmKind === 'conflict') return conflictConfirmHtml(s, a);
  if (s.confirmKind === 'restore') return restoreConfirmHtml(s);
  if (s.confirmKind === 'loadout-leave') return wordsConfirmHtml(s, LOADOUT_LEAVE_CONFIRM);        // CX-LOADOUTS
  if (s.confirmKind === 'loadout-defaults') return wordsConfirmHtml(s, LOADOUT_DEFAULTS_CONFIRM);
  if (s.confirmKind === 'persona-delete') return personaDeleteHtml(s, a);                       // CX-PERSONA
  if (s.confirmKind === 'share-deploy') return wordsConfirmHtml(s, SHARE_DEPLOY_CONFIRM);        // DSH-10 (RB-26's Q11)
  if (s.confirmKind === 'share-close') return wordsConfirmHtml(s, SHARE_CLOSE_CONFIRM);          // the DSH-10 review's F2
  if (s.confirmKind === 'xbox-pick') return wordsConfirmHtml(s, XBOX_PICK_CONFIRM);              // XBOX-PICK-WRONG
  const w = a.session.words?.();
  const decline = s.confirmKind === 'decline';
  const said = decline ? null : a.linked?.signOutWords() ?? null;
  const title = decline ? 'Decline?' : said?.title ?? w?.signOutTitle ?? 'Sign out?';
  const lead = decline ? a.session.agreement?.question ?? '' : said?.lead ?? w?.signOutLead ?? 'You will need your password to sign in again. Your memory card is not changed.';
  const no = said?.no ?? w?.no ?? 'No, stay signed in';
  const yes = said?.yes ?? w?.yes ?? 'Yes, sign out';
  // PERSONA-PERSIST (a) (OT.R61 (b)): Sign out's third answer, where the session offers it.
  const forget = !decline && a.session.signedIn() && a.session.forgets?.() ? w?.forget ?? 'Yes, and forget this device' : null;
  return `<div class="cx-scrim" data-key="confirm-${s.confirmKind}"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-title" style="width: 44rem">
      ${dialogHeadHtml(esc(title), 'cf-title')}
      <p class="cx-dialog__lead">${esc(lead)}</p>
      <button type="button" class="cx-toggle ${s.confirmRow === 0 ? 'is-focused' : ''}" data-act="confirm" data-i="0" data-fk="cf-0"><span>${esc(no)}</span></button>
      <button type="button" class="cx-toggle ${s.confirmRow === 1 ? 'is-focused' : ''}" data-act="confirm" data-i="1" data-fk="cf-1"><span>${esc(yes)}</span></button>
      ${forget === null ? '' : `<button type="button" class="cx-toggle ${s.confirmRow === 2 ? 'is-focused' : ''}" data-act="confirm" data-i="2" data-fk="cf-2"><span>${esc(forget)}</span></button>`}
    </div></div>`;
}

/**
 * DX-3: the confirm before "Delete the kept disc" (Options, `../adapters/options`), in DA.R7's way of saying a kept copy:
 * what is kept, where, and what deleting it does. No first and focused, as every confirm here.
 */
export const KEPT_CONFIRM = {
  title: 'Remove downloaded content?',
  lead: 'Your disc\'s files kept in this browser\'s storage are removed. Your disc, memory cards, profiles and preferences are kept. The next start asks for your disc again.',
  no: 'No, keep it',
  yes: 'Yes, remove content',
} as const;

function keptConfirmHtml(s: ConsoleState): string {
  const w = KEPT_CONFIRM;
  return `<div class="cx-scrim" data-key="confirm-kept"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-title" style="width: 44rem">
      ${dialogHeadHtml(esc(w.title), 'cf-title')}
      <p class="cx-dialog__lead">${esc(w.lead)}</p>
      <button type="button" class="cx-toggle ${s.confirmRow === 0 ? 'is-focused' : ''}" data-act="confirm" data-i="0" data-fk="cf-0"><span>${esc(w.no)}</span></button>
      <button type="button" class="cx-toggle ${s.confirmRow === 1 ? 'is-focused' : ''}" data-act="confirm" data-i="1" data-fk="cf-1"><span>${esc(w.yes)}</span></button>
    </div></div>`;
}

/**
 * CX-14: the conflict's question on the button mapping screen (`./remap`), in the words of the setup page's Controller
 * view (retired with CX-26): the button pressed is already bound to another; Swap, Replace or Cancel, Cancel focused
 * (every console Confirm starts on its safe answer, OT.R60's one design; that view focused Swap). A Replace that would unbind Cross, Circle, START or a d-pad direction is refused in `resolveConflict`'s
 * words, on the dialog's error line, and the question stays.
 * WM-9, a labelled departure from OT.R60 for those conflicts only (a browser adaptation; the controller's product-track
 * call): on a rebind that conflicts with a button the menus need (START, Cross, Circle, the d-pad), the dialog opens with
 * SWAP focused, the lead line says why, and Replace is shown unavailable there; everywhere else OT.R60's Cancel-first focus
 * stands unchanged. Where the listening action has no button to give, Swap is unavailable too and Cancel is focused, the
 * lead saying so (`conflictOffer`). `resolveConflict`'s refusal stays the backstop, its error line drawn as before.
 */
export const CONFLICT_ANSWERS = ['Swap', 'Replace', 'Cancel'] as const;

function conflictConfirmHtml(s: ConsoleState, a: Adapters): string {
  const b = a.remap?.current() ?? null;
  const q = b?.question() ?? null;
  if (!b || !q) return '';
  // BIND-COLUMN (review fold N2): a key or a trigger another slot holds -- that slot named, Swap's words only where it fits.
  const slotQ = q.occupiedSlot !== undefined;
  const name = `${b.bindName(q.occupied)}${slotQ && q.occupiedSlot === 1 ? ' (second)' : ''}`;   // an action's, Crouch / Prone (PP-5), a slot's
  // The controller's button and the action named apart (the merge controller's wording, 2026-10-16): the d-pad's
  // four say so, and the action is set in capitals as its row draws it.
  const physical = (p: number): string => (p >= 12 && p <= 15 ? `D-pad ${b.label(p)}` : b.label(p));
  const button = physical(q.physical);
  const offer = conflictOffer(b);
  const menu = offer?.menu ?? null;
  const need = `${menu} must stay bound: the menus need it`;
  const noFit = slotQ ? `${name}'s slot cannot take ${b.slotName(q.action, q.slot ?? 0)}` : '';
  // A stance on the action's button goes where the action goes (`PadBinding.answer`): named, since Replace leaves it with none.
  const stances = slotQ ? [] : b.stancesOn(q.physical).filter((id) => id !== q.occupied && id !== q.action).map((id) => b.bindName(id).toUpperCase());
  const both = stances.join(' and ');
  const lead = slotQ && !offer!.available[0] ? `${button} is already used for ${name.toUpperCase()}. ${noFit}, so replace it or cancel.`
    : !menu && stances.length ? `${button} is already used for ${stances.length > 1 ? `${name.toUpperCase()}, ` : `${name.toUpperCase()} and `}${both}. Swap them, replace it, or cancel. Replace leaves ${both} without a button.`
    : !menu ? `${button} is already used for ${name.toUpperCase()}. Swap them, replace it, or cancel.`
    : offer!.available[0] ? `${button} is already used for ${name.toUpperCase()}. ${need}, so swap them (${menu} moves to ${physical(offer!.old)}) or cancel.`
      : `${button} is already used for ${name.toUpperCase()}. ${need}, and ${b.bindName(q.action)} has no button to give it, so they cannot be swapped. Cancel, then choose another button.`;
  // WM-9: an unavailable answer stays reachable by the pointer but answers nothing (`aria-disabled`, its reason its title).
  const why = slotQ ? [`${noFit}.`, '', ''] : [`${b.bindName(q.action)} has no button to give ${menu}.`, `${need}.`, ''];
  return `<div class="cx-scrim" data-key="confirm-conflict"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-title" style="width: 44rem">
      ${dialogHeadHtml('Button already in use', 'cf-title')}
      <p class="cx-dialog__lead">${esc(lead)}</p>
      ${q.refused ? `<p class="cx-field__error" role="alert">${esc(q.refused)}</p>` : ''}
      ${CONFLICT_ANSWERS.map((w, i) => (offer?.available[i] ?? true)
    ? `<button type="button" class="cx-toggle ${s.confirmRow === i ? 'is-focused' : ''}" data-act="confirm" data-i="${i}" data-fk="cf-${i}"><span>${w}</span></button>`
    : `<button type="button" class="cx-toggle is-unavailable ${s.confirmRow === i ? 'is-focused' : ''}" aria-disabled="true" title="${esc(why[i]!)}" data-act="confirm" data-i="${i}" data-fk="cf-${i}"><span>${w} (unavailable)</span></button>`).join('')}
    </div></div>`;
}

/** CX-14: Restore defaults (Triangle on the button mapping screen), behind the console's confirm: No first and focused. */
export const RESTORE_CONFIRM = {
  title: 'Restore the defaults?',
  lead: 'Every binding, the stick dead zone and the Crouch and Prone binds go back to their defaults for this controller.',
  no: 'No, keep them',
  yes: 'Yes, restore',
} as const;

function restoreConfirmHtml(s: ConsoleState): string {
  const w = RESTORE_CONFIRM;
  return `<div class="cx-scrim" data-key="confirm-restore"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-title" style="width: 44rem">
      ${dialogHeadHtml(esc(w.title), 'cf-title')}
      <p class="cx-dialog__lead">${esc(w.lead)}</p>
      <button type="button" class="cx-toggle ${s.confirmRow === 0 ? 'is-focused' : ''}" data-act="confirm" data-i="0" data-fk="cf-0"><span>${esc(w.no)}</span></button>
      <button type="button" class="cx-toggle ${s.confirmRow === 1 ? 'is-focused' : ''}" data-act="confirm" data-i="1" data-fk="cf-1"><span>${esc(w.yes)}</span></button>
    </div></div>`;
}

/**
 * CX-LOADOUTS: the loadout editor's two questions, behind the console's Confirm (No first and focused, as every Confirm
 * here): leaving with unsaved changes (Circle), and Defaults (Triangle). The console's own words (the product track's
 * taste, for the owner's eye).
 */
export const LOADOUT_LEAVE_CONFIRM = {
  title: 'Leave without saving?',
  lead: 'Your changes to this loadout are not saved. The loadout on the server stays as it was.',
  no: 'No, keep editing',
  yes: 'Yes, leave',
} as const;
export const LOADOUT_DEFAULTS_CONFIRM = {
  title: 'Back to the defaults?',
  lead: 'The type’s own kit replaces this loadout, and a loadout stored for this mission and side is cleared on the server.',
  no: 'No, keep it',
  yes: 'Yes, use the defaults',
} as const;

function wordsConfirmHtml(s: ConsoleState, w: { title: string; lead: string; no: string; yes: string }): string {
  return `<div class="cx-scrim" data-key="confirm-${s.confirmKind}"><div class="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-title" style="width: 44rem">
      ${dialogHeadHtml(esc(w.title), 'cf-title')}
      <p class="cx-dialog__lead">${esc(w.lead)}</p>
      <button type="button" class="cx-toggle ${s.confirmRow === 0 ? 'is-focused' : ''}" data-act="confirm" data-i="0" data-fk="cf-0"><span>${esc(w.no)}</span></button>
      <button type="button" class="cx-toggle ${s.confirmRow === 1 ? 'is-focused' : ''}" data-act="confirm" data-i="1" data-fk="cf-1"><span>${esc(w.yes)}</span></button>
    </div></div>`;
}

export function overlayHtml(s: ConsoleState, a: Adapters): string {
  if (s.overlay === 'linked' && a.linked) return a.linked.html(a.session.signedIn() ? a.session.persona() : '');
  if (s.overlay === 'signin') return signInHtml(s, a);
  if (s.overlay === 'launch') return launchHtml(s, a);
  if (s.overlay === 'states') return statesHtml(s, a);
  if (s.overlay === 'confirm') return confirmHtml(s, a);
  if (s.overlay === 'agreement') return agreementHtml(s, a);
  if (s.overlay === 'search') return searchHtml(s, a);
  if (s.overlay === 'news') return newsHtml(a);
  if (s.overlay === 'extract') return s.extract ? extractHtml(s.extract) : '';   // DX-2: the extraction's popover
  if (s.overlay === 'field') return fieldHtml(s, a);                              // CX-PERSONA: the Profile's field
  if (s.overlay === 'install') return installAppHtml(a.options.installSurface?.() ?? 'other'); // PWA-6
  if (s.overlay === 'share') {                                                   // DSH-5: the sender's dialog
    const v = a.discShare?.sender();
    return v ? senderDialogHtml(v, s.snd.row) : '';
  }
  return '';
}

/** The Toast: one line, replaced by the next, gone in 2.6 s (the controller's timer). */
export const toastHtml = (s: ConsoleState): string => (s.toast ? `<div class="cx-toast" data-key="${esc(s.toast)}">${esc(s.toast)}</div>` : '');
