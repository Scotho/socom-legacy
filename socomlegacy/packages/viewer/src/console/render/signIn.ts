import { esc, ico } from '../icons';
import { cardNames, SAMPLE_DATA, waysOf, type Adapters, type ConsoleState } from '../state';
import { dialogHeadHtml } from './close';
import { oskHtml } from './keyboard';

/** The password field's id (the page keeps its value in step with the dialog's text). */
export const PASSWORD_ID = 'cx-password';
/** Add new's name field's id (slice 2: a persona the card does not hold). */
export const NAME_ID = 'cx-persona-name';
/**
 * ADD-NEW (the owner, 2026-10-17: "On the sign in page, "ANOTHER" should just be replaced with "ADD NEW""): the last
 * tile's words, a persona the card does not hold, typed by name. The title in the card's personas' own casing, drawn
 * upper-case by part G's `.cx-persona__name` as theirs are: ADD NEW on the page. The code's name stays `another`.
 */
export const SIGNIN_ADD_NEW_WORDS = { title: 'Add new', sub: 'Type a persona name' } as const;

/**
 * CX-25's fold (the merge controller's call, product track; the words a matter of taste, logged in the console plan):
 * account creation stays in the game's own ONLINE flow -- its LOGIN, as the original's -- and the console has no form
 * for it, so the sign-in says where a player with no account goes. ONLINE is the original main menu's item. The in-game
 * words only where the game's front end runs under the overlay (`ConsolePageReads.frontEndRuns`, CX-25's review F2);
 * everywhere else -- the launcher, and the overlay over the forge, the test room, the launch sheet or the disc page
 * before START -- the launcher's.
 */
export const SIGNIN_NO_ACCOUNT_WORDS = {
  page: 'No account yet? Start the game and choose ONLINE to create one.',
  overlay: 'No account yet? Choose ONLINE in the game to create one.',
} as const;

/**
 * PERSONA-PERSIST (a) (MISSION OT.R61 (b), the owner, 2026-10-17): "Remember me", ticked by default, where the session
 * offers it (the launcher: the card is the console's): a switch (the pointer's and touch's; L1 on the pad, the legend
 * says so) and the line saying what it keeps. Not offered -- over a game page, where the card is the game's -- the line
 * that says so. The words are the console's own (the product track's taste, for the owner's eye).
 */
export const REMEMBER_WORDS = {
  label: 'Remember me on this browser',
  on: 'Keeps you signed in on this browser after a reload. Turn it off on a shared computer; Sign out offers to forget it.',
  off: 'You sign in again after a reload.',
  unoffered: 'Remember me is off here.',
} as const;

/**
 * PSYNC-2 (product track, a browser adaptation): the words for a central with no sign-in provider that says what it has
 * open (`../../signInOptions`): no new profiles, and no sign-in at all.
 */
export const SIGNIN_CLOSED_WORDS = {
  register: 'This server is not taking new profiles. Sign in with one you already have.',
  signIn: 'Sign-in is closed on this server.',
} as const;

function rememberHtml(s: ConsoleState, a: Adapters): string {
  if ((s.si.slot && s.si.slot !== a.card.slot()) || !(a.session.remembers?.() ?? false)) return `<p class="cx-dialog__note">${REMEMBER_WORDS.unoffered}</p>`;
  return rememberSwitchHtml(s.si.remember, 'si', 'data-act="remember"', s.si.busy);
}

/**
 * The switch and its line, on this card and beside a linked sign-in (`../linked`); `id` begins its ids, `off` is the line when
 * it is off: a reload ends a name-and-password sign-in, not every linked one.
 */
export function rememberSwitchHtml(on: boolean, id: string, act: string, busy: boolean, off: string = REMEMBER_WORDS.off): string {
  return `<button type="button" role="switch" aria-checked="${on}" class="cx-toggle" aria-describedby="${id}-remember-note" ${act}${busy ? ' disabled' : ''} data-fk="${id}-remember"><span>${REMEMBER_WORDS.label}</span><b>${on ? 'On' : 'Off'}</b></button>
      <p id="${id}-remember-note" class="cx-dialog__note" data-remember-note>${on ? REMEMBER_WORDS.on : off}</p>`;
}

/** Keep selection independent of focus. The pad moves left/right along the same rail as the arrow keys. */
function profileChoice(s: ConsoleState, i: number, name?: string, existing = false): string {
  const si = s.si;
  const selected = si.persona === i;
  const focus = selected && si.zone === 'personas';
  const title = name ?? (existing ? 'Use another profile' : SIGNIN_ADD_NEW_WORDS.title);
  const sub = name === undefined ? (existing ? 'Enter a name' : SIGNIN_ADD_NEW_WORDS.sub) : `Profile ${String(i + 1).padStart(2, '0')}`;
  return `<button type="button" role="radio" aria-checked="${selected}" tabindex="${selected ? 0 : -1}"
      class="s2u-choice cx-persona${selected ? ' is-current' : ''}${focus ? ' is-focused' : ''}"
      data-act="persona" data-i="${i}" data-fk="persona-${i}"${si.busy ? ' disabled' : ''}>
      ${ico(name === undefined ? 'plus' : selected ? 'check' : 'user')}
      <span><span class="cx-persona__name">${esc(title)}</span><span class="cx-persona__sub">${esc(sub)}</span></span>
    </button>`;
}

/** Native inputs preserve selection, autofill and mobile keyboards. The pad preview mirrors only mask dots for a password. */
function credential(s: ConsoleState, kind: 'name' | 'password', label: string, cap: number): string {
  const si = s.si;
  const masked = kind === 'password';
  const id = masked ? PASSWORD_ID : NAME_ID;
  const hint = masked ? 'Enter password' : 'Enter profile name';
  const preview = masked ? '•'.repeat(si.text.length) : esc(si.name);
  const active = si.zone === 'keys' && si.target === kind;
  const error = si.error && si.target === kind ? ' aria-invalid="true" aria-describedby="si-error"' : '';
  return `<label class="cx-signin__field" for="${id}">
    <span class="cx-field__label" id="${id}-label">${esc(label)}</span>
    <span class="cx-field__box${active ? ' is-target' : ''}">
      ${ico(masked ? 'lock' : 'user')}
      <input type="${masked ? 'password' : 'text'}" id="${id}" name="${!masked ? 'username' : 'password'}"
        autocomplete="${!masked ? 'username' : 'current-password'}" enterkeyhint="${masked ? 'go' : 'next'}"
        spellcheck="false" autocapitalize="none" maxlength="${cap}" placeholder="${hint}" aria-labelledby="${id}-label"${error}${si.busy ? ' disabled' : ''}>
      <span class="cx-signin__preview" aria-hidden="true">${preview || hint}${active ? '<span class="cx-caret"></span>' : ''}</span>
    </span>
  </label>`;
}

/** Launcher adaptation. One form serves pointer, native keyboard, password manager and pad. */
export function signInHtml(s: ConsoleState, a: Adapters): string {
  const { si } = s;
  if (si.checking) return `<div class="cx-scrim" data-key="signin">
    <div class="cx-dialog cx-dialog--lx cx-signin s2u-sheet" role="dialog" aria-modal="true" aria-labelledby="si-title">
      ${dialogHeadHtml('Sign in', 'si-title', 'cx-dialog', true)}
      <p class="cx-dialog__note" role="status">Checking sign-in options…</p>
    </div>
  </div>`;
  if (waysOf(a)?.passwordsOff) return `<div class="cx-scrim" data-key="signin">
    <div class="cx-dialog cx-dialog--lx cx-signin s2u-sheet" role="dialog" aria-modal="true" aria-labelledby="si-title">
      ${dialogHeadHtml('Sign in', 'si-title', 'cx-dialog', true)}
      <p class="cx-dialog__note" role="status" data-signin-account>${SIGNIN_CLOSED_WORDS.signIn}</p>
    </div>
  </div>`;
  const names = cardNames(a, si);
  const slot = si.slot ?? a.card.slot();
  const sources = a.card.namesAt
    ? [1, 2].map(n => `<button type="button" data-act="signin-card" data-i="${n}" aria-pressed="${slot === n}"${si.busy ? ' disabled' : ''}>${ico('card')} Memory card ${n}</button>`).join('')
    : `${ico('card')} Memory card slot ${slot}`;
  const linked = a.linked?.cardProfile(a, si);
  const nameField = si.persona >= names.length && a.data !== SAMPLE_DATA;
  const selected = names[si.persona] ?? '';
  const cap = a.session.limits?.() ?? { name: 24, password: 24 };
  const action = nameField && si.target === 'name' ? 'Next' : 'Sign in';
  // Product adaptation: a server that takes new profiles brings back the classic create's words.
  const ways = waysOf(a);
  const open = ways?.registrationOpen === true;
  const existing = a.linked ? !a.linked.unheard && !open : ways?.registrationClosed === true;
  const help = ways?.registrationClosed ? SIGNIN_CLOSED_WORDS.register : existing && a.linked ? a.linked.words.unavailable : SIGNIN_NO_ACCOUNT_WORDS[s.mode === 'overlay' && s.page?.frontEndRuns?.() ? 'overlay' : 'page'];
  return `<div class="cx-scrim" data-key="signin">
    <div class="cx-dialog cx-dialog--lx cx-signin s2u-sheet" role="dialog" aria-modal="true" aria-labelledby="si-title" aria-busy="${si.busy}">
      ${dialogHeadHtml('Sign in', 'si-title', 'cx-dialog', true)}
      <div class="cx-sources" role="group" aria-label="Profile source">
        ${a.linked?.connected ? a.linked.accessHtml('source', si.busy) : ''}${sources}
      </div>
      <div class="cx-personas" role="radiogroup" aria-label="Memory card ${slot} profiles">
        ${names.map((name, i) => profileChoice(s, i, name)).join('')}
        ${profileChoice(s, names.length, undefined, existing)}
      </div>
      ${linked ? `<form data-form="signin">
        <button type="submit" class="s2u-action s2u-action--primary cx-signin__submit">${a.linked!.words.submit}${ico('right')}</button>
      </form>` : `<form class="cx-field" data-form="signin" autocomplete="on">
        <div class="cx-signin__credentials">
          ${nameField ? credential(s, 'name', 'Profile name', cap.name)
            : `<input class="s2u-visually-hidden" type="text" name="username" autocomplete="username" value="${esc(selected)}" readonly tabindex="-1" aria-hidden="true">`}
          ${credential(s, 'password', selected ? 'Password for ' + selected : 'Password', cap.password)}
          <button class="s2u-action s2u-action--primary cx-signin__submit" type="submit"${si.busy ? ' disabled' : ''}>${si.busy ? 'Signing in…' : action}${ico('right')}</button>
        </div>
        ${si.error ? `<p class="cx-field__error" id="si-error" role="alert">${esc(si.error)}</p>` : ''}
      </form>
      ${oskHtml({ kr: si.kr, kc: si.kc, shift: si.shift || s.shiftHeld === true, focused: si.zone === 'keys' }, 'key', action.toUpperCase())}
      <div class="cx-signin__remember">${rememberHtml(s, a)}</div>`}
      <div class="cx-signin__tools">
        ${a.linked?.enabled ? a.linked.accessHtml(linked ? 'settings' : 'recover', si.busy) : ''}${!a.linked?.enabled || open ? `<p class="cx-dialog__note" data-signin-account>${help}</p>` : ''}
        ${a.profile && a.card.namesAt ? `<button type="button" class="cx-signin__link" data-act="edit-card"${si.busy ? ' disabled' : ''}>Edit saved profiles</button>` : ''}
      </div>
    </div>
  </div>`;
}
