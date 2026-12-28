import type { OnlinePicker } from '../launchProfile';
import type { ModernSession } from '../modern/session';
import type { LastEntry } from './adapters/session';
import type { SignInWays } from './signInWays';
import type { Adapters, Button, ConsoleState, HomeItem, PrivacyNotice, SignInResult, SignInState } from './state';

/**
 * Linked profiles, the launcher's half (a browser adaptation; accounts have no original): several online profiles under
 * one sign-in, switched without a password. Our own build has such a part under `../private`; the public one has none:
 * `Adapters.linked` is then absent, and the launcher has the memory card's profiles, a name and a password. The
 * connection's half is `../linkedWire`.
 */
export interface LinkedAccounts extends SignInWays {
  /** The part's sign-in is on here. */
  readonly enabled: boolean;
  /** Signed in, and its profiles may be used. */
  readonly connected: boolean;
  /** Signed in, its profiles usable or not. */
  readonly identified: boolean;
  /** Nothing heard from an address apart (`SignInWays.apart`). */
  readonly unheard: boolean;
  /** The words and the row for a sign-out that did not finish. */
  readonly retryRow: HomeItem | null;
  /** The account's rows before Profile's own; `menu`: the header's. */
  rows(s: ConsoleState, a: Adapters, menu?: boolean): HomeItem[];
  /** Home's rows. */
  homeRows(s: ConsoleState, a: Adapters): HomeItem[];
  /** The linked profile the card's chosen name is. */
  cardProfile(a: Adapters, si: SignInState): { id: number; name: string } | undefined;
  /** The header's account button and menu, while connected. */
  menu(s: ConsoleState, a: Adapters): LinkedMenu | null;
  /** Sign out's words where the part's session ends too. */
  signOutWords(): { title?: string; lead: string; no?: string; yes?: string } | null;
  readonly words: { submit: string; unavailable: string };
  /** The sign-in sheet's buttons into the part's own sheet. */
  accessHtml(which: 'source' | 'recover' | 'settings', busy: boolean): string;
  /** The part's own sheet (`ConsoleState.overlay` 'linked'). */
  html(active: string): string;
  readonly sheet: string;
  focusSheet(doc: Document, narrow: boolean): void;
  focusIn(target: EventTarget | null): boolean;
  isForm(el: HTMLElement | null): boolean;
  submit(): void;
  press(b: Button): void;
  dismiss(): void;
  control(host: LinkedHost): LinkedControl;
  logout(): Promise<void>;
  prepareCardChoice(): void;
  loadLinkedChoice(): Promise<void>;
  resumeSignIn(): boolean;
  /** ROLLING-SIGN-IN: the launcher's own first read, which `last` waits for instead of asking again. */
  load(): void;
  /** The profile this browser entered last, for a load to enter by itself; null: none, or only by the player's own press. */
  last(session: Pick<ModernSession, 'linkedLogin'>): Promise<LastEntry | null>;
  /** Remember me was changed in this browser: the part's sign-in follows it. */
  chosen(): Promise<void>;
}

export interface LinkedMenu {
  title: string;
  label: string;
  count: string;
  /** Whether a row is the profile in use. */
  active(act: string): boolean;
  /** How many of the rows are the part's, drawn apart. */
  split(items: readonly HomeItem[]): number;
  group(rows: string): string;
}

/** What the part's controller asks of the launcher's (`./grammar`). */
export interface LinkedHost {
  S: ConsoleState;
  A: Adapters;
  render(): void;
  toast(words: string): void;
  close(): void;
  signOut(): void;
  password(slot?: 1 | 2): void;
  checkWays(ready: () => boolean, unavailable: () => void): void;
  persona(): void;
  agreement(): void;
  signedIn(accepted?: string): void;
  notice(read: PrivacyNotice, choose: () => boolean, verify?: () => Promise<boolean>): void;
  request(switching: boolean, login: () => Promise<SignInResult>, active: () => boolean): Promise<SignInResult>;
}

export interface LinkedControl {
  /** One of the part's own rows. False: not its act. */
  act(kind: string, arg: string): boolean;
  /** Sign in. False: the part is not on, and the password's sheet opens. */
  first(missingName?: string): boolean;
  /** Profiles over a game, before the part was asked. False: not its case. */
  profiles(): boolean;
  open(): void;
  /** The card's chosen name signed in without its password. False: it is no linked profile. */
  submitCard(): boolean;
  recover(): void;
  /** After a password sign-in: linking offered, once a name. */
  offer(): void;
  /** At each draw: what waits for a free page. */
  flush(): void;
  pointer(act: string, d: DOMStringMap): boolean;
}

/** The button beside the original's PLAYER NAME form. */
export interface LinkedShortcut {
  wasEnabled(): boolean;
  registrationOpen(): boolean;
  sync(form: OnlinePicker | null, obscured: boolean): void;
  dispose(): void;
}

export interface LinkedPart {
  create(win: Window, notify: () => void, apart?: string): LinkedAccounts;
  shortcut(doc: Document, open: () => boolean, mayCheckSession: (name: string) => Promise<boolean>): LinkedShortcut;
  openFailed: string;
}
