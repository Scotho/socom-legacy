/**
 * PSYNC-2 (product track, a browser adaptation; accounts have no original): which ways to sign in and register this
 * page's central has open, in its own words (central `signInOptions.ts`, `GET /account/options`). It names no provider,
 * so a central that has none can answer it. The page asks only where the provider's own route told it nothing is there
 * (`./console/linked`), or on its own where it has no such part (`./console/signInWays`): a page against the hosted central sends what it always sent.
 */
export interface SignInOptions {
  signIn: { password: boolean; provider: boolean };
  register: { password: boolean; provider: boolean };
}

/** Short: this second read holds "Checking sign-in options" open, and no answer only leaves the words as they were. */
const OPTIONS_WAIT_MS = 4_000;

const ways = (v: unknown): { password: boolean; provider: boolean } | null => {
  const w = v as { password?: unknown; provider?: unknown } | null | undefined;
  return typeof w?.password === 'boolean' && typeof w.provider === 'boolean' ? { password: w.password, provider: w.provider } : null;
};

/**
 * Central's answer, asked of this page's own address, or of `base` where its sign-in goes elsewhere (no cookie either way);
 * null for none: an older central, no answer, or one of another shape. Never throws.
 */
export async function readSignInOptions(request: typeof fetch, base = ''): Promise<SignInOptions | null> {
  try {
    const r = await request(base + '/account/options', { mode: base ? 'cors' : 'same-origin', credentials: 'omit', signal: AbortSignal.timeout(OPTIONS_WAIT_MS) });
    if (!r.ok) return null;
    const said = await r.json() as { signIn?: unknown; register?: unknown } | null;
    const signIn = ways(said?.signIn), register = ways(said?.register);
    return signIn && register ? { signIn, register } : null;
  } catch { return null; }
}
