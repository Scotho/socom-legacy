import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

/**
 * The two programs of a friends' server (docs/FRIENDS.md), run from `socomlegacy/`. An adaptation, product track; guarded: it
 * decides which value of who may sign up the server reads, and where Caddy sends the word.
 *
 *   node --import tsx tools/friends-start.ts                                 the game server
 *   node --import tsx tools/friends-start.ts caddy domain|tunnel [program]   Caddy, with the setting file of that way
 *
 * Node's `--env-file` and Caddy's `--envfile` both let a value already in the terminal win over the file, without a word: an
 * "open" left over there opened a server whose file says closed, and an old PORT there sends every request, with the word,
 * to another program of this computer. So nothing starts while the two disagree, in either direction: a setting of the
 * file with another value in the terminal, or a setting of ours in the terminal the file has no line for. Four lines must be
 * there with a value, spelt exactly so: Caddy sends requests and the word by three of them, and without a folder for
 * accounts the server would have none and not say so. What is printed names the
 * setting and the places, never a value, since one of them is the word the two programs know each other by.
 */
const FILE = 'friends/friends.env';
const NEEDED = ['S2U_NAME', 'PORT', 'S2U_PAGE_SERVER_WORD', 'DATA_DIR'];
/** The example's other lines without S2U_ in front, and a limit of the server's: one missing from the file is not filled from the terminal either. */
const OURS = ['ALLOWED_ORIGINS', 'SOCOM_DISC', 'HOST', 'TRUST_PROXY', 'SOCKETS_PER_ADDRESS'];

/** What keeps the server from starting: one line a setting. Names are compared in any case, as Windows does. */
function conflicts(text: string, terminal: Readonly<Record<string, string | undefined>>): string[] {
  const read = parseEnv(text), missing = NEEDED.filter((name) => !read[name]?.trim());
  const file = new Map(Object.entries(read).map(([name, value]) => [name.toUpperCase(), value]));
  const lines = [...text.matchAll(/^\s*(?:export\s+)?(\w+)\s*=/gm)].map((m) => m[1]!.toUpperCase());
  const twice = [...new Set(lines.filter((name, i) => lines.indexOf(name) !== i))];
  // The word the setup guide's own start gives the server for a page's server beside it, which no friends' server has.
  const unknown = file.get('S2U_SIGN_UP') === 'this-computer';
  const clear = 'Nothing was started. Take it out of the terminal, or open a new window, and start again (docs/FRIENDS.md).';
  return [
    ...missing.map((name) => `${name} needs a line with a value in ${FILE}, spelt exactly so. Nothing was started. Write it and start again (docs/FRIENDS.md).`),
    ...(unknown ? [`S2U_SIGN_UP takes open or closed in ${FILE}, and has neither. Nothing was started. Write one of the two and start again (docs/FRIENDS.md).`] : []),
    ...twice.map((name) => `${name} has more than one line in ${FILE}. Nothing was started. Keep one and start again.`),
    ...Object.entries(terminal).flatMap(([name, value]) => {
      const key = name.toUpperCase();
      if (value === undefined || missing.includes(key) || (file.has(key) ? file.get(key) === value : !key.startsWith('S2U_') && !OURS.includes(key))) return [];
      return [file.has(key) ? `${name} has one value in this terminal and another in ${FILE}. ${clear}` : `${name} is set in this terminal and has no line in ${FILE}. ${clear}`];
    }),
  ];
}

let text: string | undefined;
try { text = readFileSync(FILE, 'utf8'); } catch (e) {
  console.error((e as NodeJS.ErrnoException).code === 'ENOENT'
    ? `There is no ${FILE} here. In the redotcom folder, copy friends/friends.env.example to it and fill it in (docs/FRIENDS.md).`
    : `${FILE} does not open. Nothing was started.`);
}
const wrong = text === undefined ? [] : conflicts(text, process.env);
for (const line of wrong) console.error(line);
if (text === undefined || wrong.length > 0) process.exitCode = 1;
else {
  Object.assign(process.env, parseEnv(text));
  const [what, way, program = 'caddy', ...more] = process.argv.slice(2);
  if (what !== 'caddy') await import('../packages/central/src/publicMain');
  else if ((way !== 'domain' && way !== 'tunnel') || more.length > 0) {
    console.error('Caddy starts with "caddy domain" or "caddy tunnel", and its full path in quotes behind that if it is not found (docs/FRIENDS.md).');
    process.exitCode = 1;
  } else {
    const caddy = spawn(program, ['run', '--config', `friends/Caddyfile.${way}`, '--adapter', 'caddyfile', '--envfile', FILE], { stdio: 'inherit' });
    // In a terminal Ctrl+C reaches Caddy by itself, and a second one passed on as well would end it at once. This waits for its end.
    process.on('SIGINT', () => { if (!process.stdin.isTTY) caddy.kill('SIGINT'); });
    process.on('SIGTERM', () => { caddy.kill('SIGTERM'); });
    caddy.once('error', () => { console.error('Caddy was not found. Install it, or write its full path in quotes at the end of the command (docs/FRIENDS.md).'); process.exitCode = 1; });
    caddy.once('exit', (code) => { process.exitCode = code ?? 1; });
  }
}
