import { readSignInOptions, type SignInOptions } from '../signInOptions';

/** PSYNC-2 (product track, a browser adaptation; accounts have no original): what this page's central says it has open. */
export interface SignInWays {
  /** The address asked, where the page's sign-in goes to another one than its own. */
  readonly apart?: string;
  /** Central said new profiles are made with a name and a password. */
  readonly registrationOpen: boolean;
  /** Central said it takes no new profile. False while it has not said so. */
  readonly registrationClosed: boolean;
  /** Central said a name and password sign nobody in, so no form asks for them. */
  readonly passwordsOff: boolean;
  /** Asks central; true once an answer was taken. */
  observe(): Promise<boolean>;
  dispose(): void;
}

/** The page's own reader: `GET /account/options`, and nothing else. An older central, or no answer, changes no words. */
export class PageWays implements SignInWays {
  private said: SignInOptions | null = null;
  private reading?: Promise<boolean>;
  private disposed = false;
  private unheard = false;
  // Central gave no answer (it was starting): asked once more each time the player comes back to the page.
  private readonly onFocus = (): void => { if (this.unheard) void this.observe(); };
  constructor(private notify: () => void, readonly apart?: string, private request: typeof fetch = (...args) => fetch(...args),
    private win?: Pick<Window, 'addEventListener' | 'removeEventListener'>) {
    win?.addEventListener('focus', this.onFocus);
  }
  get registrationOpen() { return this.said?.register.password === true; }
  get registrationClosed() { return this.said?.register.password === false; }
  get passwordsOff() { return this.said?.signIn.password === false; }
  observe(): Promise<boolean> {
    return this.reading ??= readSignInOptions(this.request, this.apart).then((said) => {
      this.unheard = !said && !this.said;
      if (!said || this.disposed) return false;
      this.said = said;
      this.notify();
      return true;
    }).finally(() => { this.reading = undefined; });
  }
  dispose(): void { this.disposed = true; this.win?.removeEventListener('focus', this.onFocus); }
}
