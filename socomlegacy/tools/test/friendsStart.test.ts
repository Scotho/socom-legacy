import { afterAll, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The friends' game server, started for real through the settings file a newcomer copies (`friends/friends.env.example`),
 * filled in as docs/FRIENDS.md says, by the command it gives: who may sign up, and what a value left over in the terminal does. No disc and no Caddy; the headers Caddy sends stand in for it. An
 * adaptation, product track. Names and passwords invented.
 */
const redotcom = join(import.meta.dirname, '../..');
const example = readFileSync(join(redotcom, 'friends/friends.env.example'), 'utf8');
const LINE = /^S2U_SIGN_UP=.*$/m;
const WORD = randomBytes(32).toString('hex'), root = mkdtempSync(join(tmpdir(), 'friends-start-'));
const running: ChildProcess[] = [];
const stop = (child: ChildProcess): Promise<void> => new Promise((done) => { if (child.exitCode !== null || child.signalCode !== null) { done(); return; } child.once('exit', () => { done(); }); child.kill(); });
afterAll(async () => { for (const c of running) await stop(c); rmSync(root, { recursive: true, force: true }); });

/** The guide's command, run where the guide says but over a folder of its own, so a real friends.env is never read or written. */
const COMMAND = 'node --import tsx tools/friends-start.ts';
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
let n = 0;
/** A folder with `file` as its settings. */
function settle(file: string, dir = join(root, String(++n))): string {
  const data = join(dir, 'data'); mkdirSync(join(dir, 'friends'), { recursive: true });
  const fill = (text: string, name: string, value: string): string => { expect(text, name).toMatch(new RegExp(`^${name}=`, 'm')); return text.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${value}`); };
  writeFileSync(join(dir, 'friends/friends.env'), fill(fill(fill(file, 'S2U_PAGE_SERVER_WORD', WORD), 'DATA_DIR', data.replaceAll('\\', '/')), 'PORT', '0'));
  return dir;
}
/** The start in `dir`, from a terminal that carries `left`. */
function launch(dir: string, left: Record<string, string>, args: readonly string[] = []): { child: ChildProcess; said: () => string; ended: Promise<number | null> } {
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:ACCOUNT_|ALLOWED_|CLIENT_|DATA_DIR$|DISCORD_|HOST$|MP_|NODE_ENV$|OPERATOR_|PORT$|S2U_|SOCOM_|SPLIT|TRUST)/i.test(k)));
  const child = spawn(process.execPath, ['--import', TSX, join(redotcom, 'tools/friends-start.ts'), ...args], {
    cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...own, SPLIT: '1', SPLIT_LOCAL_HOST: '0', SPLIT_DEV_DOORS: '1', ...left },   // no disc here, so no game is played; the split only for its door, which says whether a guest is refused
  });
  running.push(child);
  let text = '';
  for (const s of [child.stdout, child.stderr]) s!.on('data', (b: Buffer) => { text += b.toString(); });
  return { child, said: () => text, ended: new Promise((ok) => { child.once('close', ok); }) };
}
interface Told { said: string; signedUp: boolean[]; signedIn: boolean[]; guests: number[]; forge: string[] }
/** Started in `dir`; its first lines, and what the people at `froms` are told: an account made, signed in, a room asked for without one. */
async function start(dir: string, froms = ['198.51.100.20'], left: Record<string, string> = {}, first = 0): Promise<Told> {
  const { child, said: text, ended } = launch(dir, left);
  const port = await new Promise<number>((ok, fail) => {
    const look = (): void => { const m = /"msg":"listening","port":(\d+)/.exec(text()); if (m) ok(Number(m[1])); };
    child.stdout!.on('data', look);
    void ended.then((code) => { fail(new Error(`the server ended ${code}: ${text()}`)); });
  });
  const ask = (from: string, path: string, what: object): Promise<{ http: number; text: string }> => new Promise((ok, fail) => {
    const body = JSON.stringify(what);
    const req = request({ host: '127.0.0.1', port, method: 'POST', path, headers: { host: 'play.example.com', origin: 'https://play.example.com',
      'x-s2u-page-server': WORD, 'x-forwarded-for': from, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) } },
    (res) => { let t = ''; res.on('data', (c) => { t += String(c); }); res.on('end', () => { ok({ http: res.statusCode!, text: t }); }); });
    req.on('error', fail); req.end(body);
  });
  const signedUp: boolean[] = [], signedIn: boolean[] = [], guests: number[] = [], forge: string[] = [];
  for (const [i, from] of froms.entries()) {
    const who = { name: `Player${first + i}`, password: ['pw', 'invented'].join('-') };
    const made = JSON.parse((await ask(from, '/account/create', who)).text) as { status?: number; registrationClosed?: boolean };
    signedUp.push(made.status === 0 && made.registrationClosed === undefined);
    signedIn.push(typeof (JSON.parse((await ask(from, '/account/login', who)).text) as { ticket?: string }).ticket === 'string');
    guests.push((await ask(from, '/lobby/room-pass', { name: 'Guest', room: 'MP2/classic' })).http);
    const lobby = await ask(from, '/lobby/forge/lobby', { name: 'Guest', layout: {} });
    forge.push(`${lobby.http} ${lobby.text}`);
  }
  await stop(child);
  const said = text();
  expect(said).not.toContain(WORD);
  return { said, signedUp, signedIn, guests, forge };
}

describe('who may sign up on a friends\' server, by its settings file', { timeout: 120_000 }, () => {
  it('as it ships: open, to the host at this computer and to two friends elsewhere', async () => {
    expect(example.match(new RegExp(LINE, 'gm'))).toEqual(['S2U_SIGN_UP=open']);
    const at = await start(settle(example), ['127.0.0.1', '203.0.113.7', '198.51.100.20']);
    expect(at.signedUp).toEqual([true, true, true]);
    expect(at.signedIn).toEqual([true, true, true]);
    expect(at.guests, 'asked past the rule; no room of it runs here').toEqual([404, 404, 404]);
    expect(at.forge, 'past the rule; the empty layout is what is refused').toEqual(['400 ', '400 ', '400 ']);
    expect(at.said).toContain('registration: open to everyone who can reach the page');
    expect(at.said).toContain('Everyone who can reach the page can play in the test room\'s online rooms and in the Forge without an account.');
  });
  for (const [name, line, says] of [
    ['closed', 'S2U_SIGN_UP=closed', 'registration: closed, and nobody plays without an account'],
    ['without the line', '', 'Nobody can sign up yet, and nobody plays without an account. To let people sign up, write S2U_SIGN_UP=open in the settings and start again.'],
    ['with nothing behind it', 'S2U_SIGN_UP=', 'Nobody can sign up yet, and nobody plays without an account. To let people sign up, write S2U_SIGN_UP=open in the settings and start again.'],
    ['with a typing mistake', 'S2U_SIGN_UP=opne', 'To let people sign up, write S2U_SIGN_UP=open in the settings and start again.'],
  ] as const) {
    it(`${name}: closed, and the start says what to do`, async () => {
      const at = await start(settle(example.replace(LINE, line)));
      expect([at.signedUp, at.signedIn, at.guests]).toEqual([[false], [false], [403]]);
      expect(at.forge).toEqual(['403 {"refused":"closed"}']);
      expect(at.said).toContain(says);
      expect(at.said).toContain("The test room's online rooms are off on this server; games and the Forge need an account.");
      expect(at.said).not.toMatch(/can play in the test room|this-computer/);
    });
  }

  // Codex, 2026-12-24: with node's own --env-file a value left over in the terminal won over the file, without a word.
  const OPEN = 'S2U_SIGN_UP=open', CLOSED = 'S2U_SIGN_UP=closed';
  const other = 'has one value in this terminal and another in friends/friends.env', none = 'is set in this terminal and has no line in friends/friends.env';
  for (const [name, line, left, says] of [
    ['closed in the file, open left over', CLOSED, { S2U_SIGN_UP: 'open' }, `S2U_SIGN_UP ${other}`],
    ['no line in the file, open left over', '', { S2U_SIGN_UP: 'open' }, `S2U_SIGN_UP ${none}`],
    ['open in the file, closed left over', OPEN, { S2U_SIGN_UP: 'closed' }, `S2U_SIGN_UP ${other}`],
    ['another word left over', OPEN, { S2U_PAGE_SERVER_WORD: 'x'.repeat(64) }, `S2U_PAGE_SERVER_WORD ${other}`],
    ['another address to listen on left over', OPEN, { HOST: '0.0.0.0' }, `HOST ${other}`],
    ['a setting of ours the file does not know', OPEN, { S2U_MADE_UP: '1' }, `S2U_MADE_UP ${none}`],
    ['a word there the friends\' file does not know', 'S2U_SIGN_UP=this-computer', {}, 'S2U_SIGN_UP takes open or closed in friends/friends.env'],
    ['the same, spelt otherwise', 's2u_sign_up="this-computer"', {}, 'S2U_SIGN_UP takes open or closed in friends/friends.env'],
    ['the same, left over too', 'S2U_SIGN_UP=this-computer', { S2U_SIGN_UP: 'this-computer' }, 'S2U_SIGN_UP takes open or closed in friends/friends.env'],
    ['a limit left over that the file has no line for', OPEN, { SOCKETS_PER_ADDRESS: '49152' }, `SOCKETS_PER_ADDRESS ${none}`],
    ['two lines in the file', `${CLOSED}\n${OPEN}`, {}, 'S2U_SIGN_UP has more than one line in friends/friends.env'],
  ] as const) {
    it(`${name}: nothing starts, one line says which and where`, async () => {
      const dir = settle(example.replace(LINE, line));
      const { said, ended } = launch(dir, left);
      expect(await ended, said()).toBe(1);
      expect(said().trim().split('\n')).toEqual([expect.stringContaining(says)]);
      expect(said()).toContain('Nothing was started.');
      for (const value of [WORD, 'x'.repeat(64), 'this-computer', '49152']) expect(said()).not.toContain(value);
      expect(existsSync(join(dir, 'data'))).toBe(false);
    });
  }

  for (const args of [[], ['caddy', 'domain', process.execPath]]) {
    const which = args.length ? 'Caddy' : 'the game server';
    for (const [name, left] of [['PORT', '49151'], ['DATA_DIR', '/old/data'], ['S2U_NAME', 'old.example.com'], ['S2U_PAGE_SERVER_WORD', 'z'.repeat(64)]] as const) {
      it(`${which}, ${name} taken out, emptied or spelt otherwise in the file, an old one left over or not: nothing starts`, async () => {
        for (const line of ['', `${name}=`, `${name.toLowerCase()}=1`]) for (const old of [{}, { [name]: left }] as Record<string, string>[]) {
          const dir = settle(example), file = join(dir, 'friends/friends.env');
          writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`^${name}=.*$`, 'm'), line));
          writeFileSync(join(dir, 'run'), "console.log('Caddy is up')");
          const { said, ended } = launch(dir, old, args);
          expect([await ended, said().trim().split('\n')], `"${line.split('=')[0]}" ${Object.keys(old)}`).toEqual([1, [expect.stringContaining(`${name} needs a line with a value in friends/friends.env, spelt exactly so. Nothing was started.`)]]);
          for (const value of [left, WORD]) expect(said()).not.toContain(value);
        }
      });
    }
  }
  it('another line of the example taken out, an old value left over: nothing starts', async () => {
    for (const [name, value] of [['HOST', '0.0.0.0'], ['TRUST_PROXY', '2'], ['ALLOWED_ORIGINS', 'https://old.example.com'], ['SOCOM_DISC', '/old/disc']] as const) {
      const dir = settle(example), file = join(dir, 'friends/friends.env');
      writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`^${name}=.*$`, 'm'), ''));
      const { said, ended } = launch(dir, { [name]: value });
      expect([await ended, said().trim().split('\n')], name).toEqual([1, [expect.stringContaining(`${name} ${none}`)]]);
      expect(said()).not.toContain(value);
    }
  });

  it('the same value in both is no conflict', async () => {
    expect((await start(settle(example), undefined, { S2U_SIGN_UP: 'open' })).signedUp).toEqual([true]);
  });

  it('without the file: one line says to make it', async () => {
    const dir = join(root, String(++n)); mkdirSync(dir);
    const { said, ended } = launch(dir, {});
    expect(await ended).toBe(1);
    expect(said().trim().split('\n')).toEqual([expect.stringContaining('friends/friends.env.example')]);
  });

  it('the guide\'s steps to close sign-up: closed after them, never open by a leftover, and an old account still signs in', async () => {
    const guide = readFileSync(join(redotcom, 'docs/FRIENDS.md'), 'utf8');
    expect(guide.split('\n').filter((l) => /^\s*node (?!-e )/.test(l)).map((l) => l.trim())).toEqual([COMMAND, `${COMMAND} caddy domain`]);
    expect(guide).not.toMatch(/--env-?file|caddy run/);
    const dir = settle(example);
    expect((await start(dir)).signedIn).toEqual([true]);
    settle(example.replace(LINE, CLOSED), dir);
    const leftover = launch(dir, { S2U_SIGN_UP: 'open' });
    expect(await leftover.ended).toBe(1);
    const again = await start(dir);
    expect(again.said).toContain('registration: closed, and nobody plays without an account');
    expect([again.signedUp, again.signedIn, again.guests]).toEqual([[false], [true], [403]]);
    expect((await start(dir, undefined, {}, 1))).toMatchObject({ signedUp: [false], signedIn: [false] });
  });
});

// Codex, 2026-12-24, from Caddy's source (2.8.4, 2.11.8): its --envfile keeps what the terminal has. The stand-in is node itself,
// running a file called `run`: it says what Caddy would have been given. A real Caddy with these files: friendsCaddy.test.ts.
describe('Caddy\'s start for a friends\' server', { timeout: 60_000 }, () => {
  const TOLD = "console.log(JSON.stringify({ args: process.argv.slice(2), name: process.env.S2U_NAME, port: process.env.PORT, word: process.env.S2U_PAGE_SERVER_WORD?.length })); process.exitCode = 7;";
  const caddy = async (left: Record<string, string>, args = ['caddy', 'domain', process.execPath]): Promise<{ code: number | null; said: string }> => {
    const dir = settle(example);
    writeFileSync(join(dir, 'run'), TOLD);
    const { said, ended } = launch(dir, left, args);
    return { code: await ended, said: said().trim() };
  };
  for (const way of ['domain', 'tunnel']) {
    it(`${way}: its file, the settings of friends.env, and Caddy's own end`, async () => {
      const { code, said } = await caddy({}, ['caddy', way, process.execPath]);
      expect(JSON.parse(said)).toEqual({ args: ['--config', `friends/Caddyfile.${way}`, '--adapter', 'caddyfile', '--envfile', 'friends/friends.env'], name: 'play.example.com', port: '0', word: 64 });
      expect(code).toBe(7);
    });
  }
  for (const [name, value] of [['S2U_NAME', 'old.example.com'], ['PORT', '49151'], ['S2U_PAGE_SERVER_WORD', 'y'.repeat(64)]] as const) {
    it(`an old ${name} left in the terminal: Caddy is not started, one line names it and no value`, async () => {
      const { code, said } = await caddy({ [name]: value });
      expect([code, said.split('\n')]).toEqual([1, [expect.stringContaining(`${name} has one value in this terminal and another in friends/friends.env. Nothing was started.`)]]);
      for (const v of [value, WORD]) expect(said).not.toContain(v);
    });
  }
  it.skipIf(process.platform === 'win32').each(['SIGINT', 'SIGTERM'] as const)('%s to the start reaches the program, and its end is waited for', async (signal) => {
    const dir = settle(example);
    writeFileSync(join(dir, 'run'), `process.on('${signal}', () => { console.log('asked to stop'); setTimeout(() => process.exit(3), 300); }); setInterval(() => {}, 1000); console.log('up');`);
    const { child, said, ended } = launch(dir, {}, ['caddy', 'domain', process.execPath]);
    await vi.waitFor(() => { expect(said()).toContain('up'); }, { timeout: 20_000 });
    child.kill(signal);
    expect([await ended, said()]).toEqual([3, expect.stringContaining('asked to stop')]);
  });
  it('further lines in the file go on to the programs, and an empty SOCOM_DISC is for the game server to speak of', async () => {
    const at = await start(settle(`${example}\nMAPS=\nSPLIT=1\nSPLIT_LOCAL_HOST=0\n`));
    expect(at.signedUp).toEqual([true]);
  });
  it('no way named, or no such program: one line, nothing started', async () => {
    for (const args of [['caddy'], ['caddy', 'both', process.execPath]]) {
      const { code, said } = await caddy({}, args);
      expect([code, said.split('\n')]).toEqual([1, [expect.stringContaining('"caddy domain" or "caddy tunnel"')]]);
    }
    const none = await caddy({}, ['caddy', 'tunnel', join(root, 'no-such-program')]);
    expect([none.code, none.said.split('\n')]).toEqual([1, [expect.stringContaining('Caddy was not found')]]);
  });
});
