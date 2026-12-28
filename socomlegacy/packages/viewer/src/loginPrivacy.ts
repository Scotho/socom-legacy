import { MEDIUS_STATUS, type LobbyClient, type LobbyService } from '@s2u/ui';
import { holdLoginMessages } from './connectHost';
import { launchProfile } from './launchProfile';
import { isSavedPasswordStandIn } from './personaHost';

/** Browser adaptation. The overlay gets the name and the server, never the credentials.
 * Only the current request can release a login. CONNECT waits until the player has been shown the notice (H546, accepted
 * as built by the owner on 2026-12-22): a failed overlay sends no login and asks for a reload (`unavailable`). */
export interface OnlineLogin {
  name: string;
  server: { host: string; port: number } | null;
  shown(): void;
  continue(): void;
  cancel(navigating?: boolean): void;
  reveal(): void;
}

export interface LoginPrivacyOptions {
  handoff(): boolean;
  unavailable(): void;
}

const CONNECT = 'dlgnetconnect.rdr';
const FORM = 'dlgnetplayername.rdr';
const PRESENTER_TIMEOUT_MS = 15_000; // Allow the 10 s policy read under an invite cover, plus mount time. Never limit reading.

type Visit = OnlineLogin & { drop(): void; valid(): boolean; approved: boolean; matches(q: object): boolean };

export class LoginPrivacy {
  private visit: Visit | null = null;
  private missingName?: (name: string) => boolean;

  /** The browser may offer creation on the form. A missing or declining presenter leaves the game in charge. */
  setMissingNameHandler(handler?: (name: string) => boolean): void { this.missingName = handler; }

  constructor(private lobby: LobbyClient, private service: LobbyService, private options: LoginPrivacyOptions,
    private dialog: () => string | undefined, private switchMenu: (name: string) => void, private reveal: () => void) {
    // Preserve the service identity used by saved passwords and the moderation lines.
    const login = service.login.bind(service), register = service.register.bind(service);
    // Only the one-use launcher ticket has already passed its own notice. A cover or URL grants nothing.
    service.login = q => {
      if (options.handoff()) return login(q);
      // A linked profile and a memory card can both show a saved-password mask. Don't silently
      // change which login is used if the overlay refreshes the linked profiles.
      const saved = isSavedPasswordStandIn(q.password);
      const selected = saved ? launchProfile() : undefined;
      // Scope both admission and message delivery to this attempt, even if a caller reuses q.
      const request = { ...q };
      return this.ask(request, () => login(request), () => selected === undefined || launchProfile() === selected,
        holdLoginMessages(request, q), !saved && !!q.password);
    };
    service.register = q => this.ask(q, () => register(q));
    lobby.onReset(() => this.visit?.drop());
  }

  private ask<T extends { status: number; ticket?: string }>(query: { name: string }, send: () => Promise<T>,
    sameProfile = () => true, accepted?: () => void, typedLogin = false): Promise<T | { status: number }> {
    this.visit?.drop();
    return new Promise((resolve, reject) => {
      const server = this.lobby.connectedTo();
      const timer = setTimeout(() => this.unavailable(), PRESENTER_TIMEOUT_MS);
      const finish = () => {
        if (this.visit !== visit) return false;
        clearTimeout(timer);
        this.visit = null;
        return true;
      };
      const failed = (error: unknown) => { if (finish()) reject(error); };
      const visit: Visit = this.visit = {
        name: query.name, server, valid: () => this.dialog() === CONNECT && sameProfile(), reveal: this.reveal,
        approved: false, matches: (q: object) => q === query,
        shown: () => clearTimeout(timer),
        drop: () => { if (finish()) resolve({ status: MEDIUS_STATUS.Fail }); },
        continue: () => {
          if (this.pending() !== visit) return;
          clearTimeout(timer);
          visit.approved = true;
          // Keep the identity valid only for this request through the invite guard's asynchronous check.
          try {
            void send().then(reply => {
              // A late reply must never reopen a dismissed form or interrupt a newer login. Only the name
              // crosses to the picker. Leaving CONNECT clears the typed password as it does on Back.
              if (typedLogin && reply.status === MEDIUS_STATUS.AccountNotFound && !reply.ticket
                && this.visit === visit && visit.valid() && this.missingName?.(visit.name)) {
                visit.reveal();
                visit.cancel();
                return;
              }
              // A profile refresh or dialog change may precede the next frame. A refusal can itself clear
              // the selection, so recheck only a success before releasing its ticket and messages.
              if (reply.status === MEDIUS_STATUS.Success && this.visit === visit && !visit.valid()) visit.cancel();
              if (finish()) { resolve(reply); accepted?.(); return; }
              // The lobby dropped this attempt. Retire only its late ticket.
              if (reply.ticket) return this.service.logout?.(reply.ticket);
            }).catch(failed);
          } catch (e) { failed(e); }
        },
        cancel: (navigating = false) => {
          if (this.visit !== visit) return;
          visit.drop();
          const dialog = this.dialog();
          // Invalidate the lobby's outstanding request before resolving its reply. Browser Back
          // may already have selected the destination, in which case never switch a second time.
          this.lobby.close();
          const connected = server && (dialog === CONNECT || dialog === FORM) && this.lobby.connect(server.host, server.port);
          if (!navigating && dialog === CONNECT) this.switchMenu(connected ? 'dlgNetPlayerName.rdr' : 'dlgNetLogin.rdr');
        },
      };
    });
  }

  /** The router owns the destination. Invalidate synchronously even while CONNECT is still visible. */
  navigating(): void { this.visit?.cancel(true); }

  admitted(query: object): boolean {
    const visit = this.visit;
    if (!visit?.approved || !visit.matches(query)) return false;
    if (!visit.valid()) { visit.cancel(); return false; }
    return true;
  }

  pending(): OnlineLogin | null {
    if (this.visit && !this.visit.valid()) this.visit.cancel();
    return this.visit?.approved ? null : this.visit;
  }

  unavailable(): void {
    const visit = this.pending();
    if (visit) { visit.reveal(); visit.cancel(); this.options.unavailable(); }
  }
}
