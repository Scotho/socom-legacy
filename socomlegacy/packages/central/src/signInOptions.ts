import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RegistrationRule } from './edition';
import { accountHeaders, originAllowed } from './onlineHandoff';

/**
 * PSYNC-2 (product track, an adaptation; accounts have no original): `GET /account/options`, which ways to sign in and
 * to register this central has open, so a page need not ask a sign-in provider that may not be there (LATER 3237 (2)).
 *
 * The answer is four booleans and nothing else -- no provider's name, no count, no reason:
 * `{ signIn: { password, provider }, register: { password, provider } }`. Each is false unless the mount says otherwise.
 * `register.password` is what `POST /account/create` would do for this same visitor: both ask the edition's one rule.
 * It is a hint for the page's words. Every route still decides for itself.
 *
 * 200 with the body, kept by the browser for `MAX_AGE_S`; 403 for a page of another origin; 405 for another method.
 * A request with no Origin is answered: a page of this central's own over plain HTTP sends none, and no fetch metadata.
 */
export const SIGN_IN_OPTIONS_PATH = '/account/options';
const MAX_AGE_S = 5;

export interface SignInOptions {
  signIn: { password: boolean; provider: boolean };
  register: { password: boolean; provider: boolean };
}

export interface SignInOptionsSettings {
  /** The page origins allowed to read the answer from another origin, as the account routes'. */
  allowedOrigins: readonly string[];
  /** Whether a profile's own name and password sign it in here. */
  passwords?: boolean;
  /** The edition's one rule, as the create has it; it says too whether a sign-in provider is there, which registers profiles. */
  registration: RegistrationRule;
}

export function signInOptionsHandler(settings: SignInOptionsSettings): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(settings.allowedOrigins);
  const password = settings.passwords === true;
  const { registration } = settings, provider = registration.provider;
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== SIGN_IN_OPTIONS_PATH) return false;
    accountHeaders(res);
    res.setHeader('vary', 'Origin');
    req.resume();
    const refuse = (status: number): true => { res.writeHead(status); res.end(); return true; };
    if (req.headers.origin !== undefined && !originAllowed(req, res, allowed)) return refuse(403);
    if (req.method !== 'GET') return refuse(405);
    const answer: SignInOptions = { signIn: { password, provider }, register: { password: password && registration.allows(req, 'options'), provider } };
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': `private, max-age=${MAX_AGE_S}` });
    res.end(JSON.stringify(answer));
    return true;
  };
}
