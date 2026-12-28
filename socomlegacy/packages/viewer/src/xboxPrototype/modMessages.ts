import { localZoneOffset, type ModerationMessage } from '@s2u/ui';
import { modMessageSay } from '../modMessages';
import type { OperatorToast } from '../operatorToast';

/**
 * MODERATION-CORE on the Lite page (XBOX-PERF; product track, a browser adaptation -- no original; guarded: moderation):
 * a sign-in's moderation messages (central's `/account/login` `messages`, read by `./lobbySession` with `@s2u/ui`'s
 * `moderationMessagesOf`) shown exactly as the main page shows them (`../frontEnd` `modTold`): each as the say of
 * `../modMessages` `modMessageSay` (carrier `login`, the browser's zone) in the page's one toast (`../operatorToast`) --
 * one at a time, oldest first, closed by its OK button, Escape, the pad's Cross or a tap. Nothing goes back to central:
 * central marks a sign-in's messages told as it answers (central `moderation.ts` `takeLoginIn`), and the main page has no
 * acknowledgement call.
 */
export function liteModMessages(toast: Pick<OperatorToast, 'show'>): (list: readonly ModerationMessage[]) => void {
  return (list) => { for (const m of list) toast.show(modMessageSay(m, localZoneOffset, 'login')); };
}

/**
 * The Lite page's one moderation queue across its sign-ins (`./main`): each sign-in's handler from `signIn()`.
 * Session isolation (the review's fix-before-landing): the toast is page-wide, so what one sign-in leaves unread must never
 * show to another account. Central's `/account/login` reply carries no account id at this base (central `accountHttp.ts`
 * :177 answers `status`, `ticket`, `ban` and `messages` only, and a message is `id`, `kind`, `at`, `until`, `reason`;
 * `./lobbySession` reads no more), so the page cannot tell the same account from another -- a display name is not an
 * account -- and drops the queue at EVERY new sign-in, before it is sent. Stop alone keeps it (central marked those
 * messages told as it answered, so the toast is where its own player still reads them).
 */
export interface LiteModQueue {
  /**
   * A new sign-in begins (called before it is sent, refused or not): the open message and every queued one dropped
   * (`OperatorToast.dispose`: the panel and its Escape and Cross listeners gone, the queue emptied; the closed-ids memory
   * kept, and the dropped ids NOT added to it); every earlier sign-in's handler made inert; this sign-in's handler returned.
   */
  signIn(): (list: readonly ModerationMessage[]) => void;
}

export function liteModQueue(toast: Pick<OperatorToast, 'show' | 'dispose'>): LiteModQueue {
  let current = 0;
  return {
    signIn() {
      const mine = ++current;
      toast.dispose();
      const tell = liteModMessages(toast);
      return (list) => { if (mine === current) tell(list); };
    },
  };
}
