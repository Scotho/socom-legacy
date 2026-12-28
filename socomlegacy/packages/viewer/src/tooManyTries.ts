/**
 * TOO_MANY_TRIES_ADAPTATION (PSYNC-2, LATER 3237 (3); product track, a browser adaptation -- the original has no such
 * limit): an account request answered HTTP 429 is said as that, with the wait where the answer names one (Retry-After in
 * seconds), never as a wrong name or password. The same words for every 429, whoever's tries they were: central also
 * answers it where a first try met the total of all players' creates, or a full queue. They never say whether the name is
 * an account's, nor is it to be read from them: some of central's 429s come before its lookup of the name and some after.
 */
export const TOO_MANY_TRIES_ADAPTATION = 'an HTTP 429 to a sign-in or a registration is said as no more tries for now, with its wait' as const;

/** A longer wait than this is no limit of central's (its longest is minutes), so no time is named. */
const LONGEST_S = 24 * 60 * 60;

/** The answer's wait in whole seconds, or null where it names none this page can read. */
export function retryAfterS(res: Response): number | null {
  // A page on another origin (a development link) is not shown the header, and reads none.
  const text = (res.headers as Headers | undefined)?.get('retry-after') ?? '';
  const seconds = /^\d{1,6}$/.test(text) ? Number(text) : 0;
  return seconds > 0 && seconds <= LONGEST_S ? seconds : null;
}

export function tooManyTriesWords(waitS: number | null): string {
  const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const wait = waitS === null ? 'a few minutes' : waitS < 60 ? count(waitS, 'second') : count(Math.ceil(waitS / 60), 'minute');
  return `The server is not taking more tries right now. Wait ${wait}, then try again.`;
}
