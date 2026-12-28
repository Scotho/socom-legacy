/**
 * The whole game on one machine, from a disc image (product track, PLAY_ALL_ADAPTATION: a tool with no original).
 *
 *   npm run play:all <your disc.iso>          (from the repository root; the image is needed the first time only)
 *   npm run play:all                          (every time after)
 *   npm run play:all -- --no-open [--port 5340] [--dev-port 5342] [--door-port 5343] [--data <dir>]
 *
 * It is `local-stack --split` (central, a match host, the client) with the two steps before it done: the disc laid out
 * under `socomlegacy/.disc` and the served maps extracted (`./extractMaps`), once for an image, both git-ignored. The
 * campaign's archives are kept: central places games only on a host whose archives all match its table. The music,
 * the voices and the movies come along. A relative path counts from the repository root, where npm starts the script.
 * The client alone is `npm run play`, which needs none of this: its page asks for the image.
 * One start at a time on a machine: a second one is refused before it touches the disc (`holdStart`).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import expected from '../packages/central/src/discDigests.json';
import { compareDigests, discDigests } from '../packages/host/src/discDigest';
import { REPO_ROOT, extractMaps, type ExtractMapsOptions } from './extractMaps';
import { browserCommand } from './openBrowser';
import { SERVED_MAPS_INDEX, parseLocalArgs, portFree, realDeps, runStack } from './local-stack';

export const PLAY_ALL_ADAPTATION = 'a developer tool with no original: the disc prepared once, then the local stack' as const;

export const NEED_DISC_TEXT = [
  'play:all needs your SOCOM II (USA) disc image, the first time only:',
  '',
  '  npm run play:all "path/to/your disc.iso"',
  '',
  'or put the one .iso in the project\'s main folder and run it again. To run just the client, no image needed here: npm run play',
].join('\n');

export interface PlayPaths {
  /** The clone's root, where a dropped .iso is looked for. */
  clone: string;
  /** `socomlegacy/`. */
  app: string;
  /** What a relative image path counts from: the folder npm hands on, the clone's root for the root command. */
  cwd: string;
}
export type Extract = (o: { iso?: string; disc: string }) => Promise<void>;
/** The archives of a disc tree that are not the US release's (`compareDigests` against central's table). */
export type CheckDisc = (disc: string) => Promise<string[]>;
/** The disc tree to run on, and its archives that are not the US release's. */
export interface ReadyDisc { disc: string; differs: string[] }
/** The image the prepared tree came from, with `ReadyDisc.differs`; written last, so a stopped extract leaves none. */
interface Stamp { iso: string; size: number; mtimeMs: number; differs: string[] }
/** The command line: the disc, the browser, and the local stack's own arguments. */
export interface PlayArgs { disc?: string; open: boolean; stack: string[] }

/** The disc (the first argument, when it is no flag) and `--no-open`; every other argument is the local stack's. */
export function parsePlayArgs(argv: readonly string[]): PlayArgs {
  const rest = argv.filter((x) => x !== '--no-open');
  const disc = rest[0] !== undefined && !rest[0].startsWith('--') ? rest.shift() : undefined;
  return { ...(disc === undefined ? {} : { disc }), open: rest.length === argv.length - (disc === undefined ? 0 : 1), stack: rest };
}

/** Central's result batches read `isTransaction` of `node:sqlite`: Node has it from 24.0, and from 22.16 in the 22 line. */
export function nodeTooOld(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major < 24 && !(major === 22 && minor >= 16);
}

/** A disc that is not the US one: the page and the servers start, but central places no game on this host. */
export function otherDiscText(differs: readonly string[]): string {
  return `Your disc is not the US release (${differs.length} of its files differ: ${differs.slice(0, 3).join(', ')}${differs.length > 3 ? ', ...' : ''}). `
    + 'The page and the servers start, but no online game can be made with it.';
}

/**
 * The start lock: one play:all at a time on a machine. Two would unpack the disc over each other and share one data folder,
 * whatever ports or disc the second one is given; so a start takes this port before anything else and keeps it to its exit.
 * A port and not a file: the system lets go of it by itself when the program ends, killed or not. The number lies apart
 * from the stack's ports, and below those that systems hand out by themselves (32768 and up).
 */
export const START_LOCK_PORT = 25340;
export const ALREADY_RUNNING_TEXT = `play:all: already starting or running in another window (it holds port ${START_LOCK_PORT}). Wait for it, or stop it first, then start again.`;
export interface StartLock { release(): Promise<void> }

/** Takes the start lock; null when another start has it. A port that the system refuses for another reason stops nobody. */
export function holdStart(port = START_LOCK_PORT, server: Server = createServer()): Promise<StartLock | null> {
  return new Promise((done) => {
    const lock: StartLock = { release: () => new Promise((closed) => { server.close(() => closed()); }) };
    server.on('connection', (socket) => socket.destroy());   // nobody is answered on it
    server.once('error', (e: NodeJS.ErrnoException) => done(e.code === 'EADDRINUSE' ? null : lock));
    server.listen(port, '127.0.0.1', () => { server.unref(); done(lock); });
  });
}

/** What the start says when one of its own ports is taken, whichever it is. */
export function portBusyText(port: number): string {
  return `play:all: port ${port} is in use, perhaps because play:all is already running in another window. Stop that program first, then start again.`;
}

/** The start's flags and ports, looked at before the disc is prepared; null when all is well, else what to do instead. */
export async function portsProblem(args: PlayArgs, app: string, free: (port: number) => Promise<boolean>): Promise<string | null> {
  if (args.disc !== undefined && /^\d+$/.test(args.disc)) {   // `npm run play:all --port 5350`: npm keeps the flag and hands on the number
    return `play:all: "${args.disc}" is no disc. A flag goes after "--", for example: npm run play:all -- --port ${args.disc}`;
  }
  const a = parseLocalArgs(['--split', ...args.stack], app);
  if ('error' in a) return `play:all: ${a.error}`;
  const doors = a.hosts === 2 ? [a.doorPort, a.doorPort + 1] : [a.doorPort];
  for (const port of [a.serverPort, ...doors, ...(a.noDev ? [] : [a.devPort])]) {
    // No other port is advised: one play:all at a time (`holdStart`); two beside each other are LATER 3919.
    if (!(await free(port))) return portBusyText(port);
  }
  return null;
}

/** The disc to use: the argument, `SOCOM_DISC`, `SOCOM_ISO`, or the only .iso at the clone's root. Null: none named. */
export function findDisc(arg: string | undefined, env: NodeJS.ProcessEnv, p: PlayPaths): string | null {
  if (arg !== undefined) return resolve(p.cwd, arg);
  const named = env['SOCOM_DISC'] || env['SOCOM_ISO'];
  if (named) return resolve(p.cwd, named);
  const dropped = readdirSync(p.clone).filter((n) => /\.iso$/i.test(n));
  return dropped.length === 1 ? join(p.clone, dropped[0]!) : null;
}

function readStamp(file: string): Stamp | null {
  try {
    const stamp = JSON.parse(readFileSync(file, 'utf8')) as Stamp;
    return Array.isArray(stamp.differs) ? stamp : null;
  } catch { return null; }
}

/** The disc tree the host reads, with the served maps beside the client: an image is laid out once, a folder read in place. */
export async function prepareDisc(source: string | null, p: PlayPaths, extract: Extract, check: CheckDisc): Promise<ReadyDisc> {
  const index = join(p.app, SERVED_MAPS_INDEX);
  const tree = join(p.app, '.disc');
  const stampFile = join(p.app, '.local', 'play-disc.json');
  const stamp = existsSync(index) && existsSync(join(tree, 'RUN')) ? readStamp(stampFile) : null;
  if (source === null) {
    if (stamp) return { disc: tree, differs: stamp.differs };
    throw new Error(NEED_DISC_TEXT);
  }
  if (!existsSync(source)) throw new Error(`play:all: no file or folder at ${source}`);
  const st = statSync(source);
  if (st.isDirectory()) {
    if (!existsSync(join(source, 'RUN'))) throw new Error(`play:all: ${source} has no RUN folder: give the .iso, or the folder that contains RUN`);
    if (!existsSync(index)) await extract({ disc: source });
    return { disc: source, differs: await check(source) };
  }
  if (stamp && stamp.iso === source && stamp.size === st.size && stamp.mtimeMs === st.mtimeMs) return { disc: tree, differs: stamp.differs };
  rmSync(stampFile, { force: true });
  rmSync(join(dirname(index), '.iso-stamp'), { force: true });   // an older preparation's mark: these maps are no longer its image's
  await extract({ iso: source, disc: tree });
  const differs = await check(tree);
  mkdirSync(dirname(stampFile), { recursive: true });
  writeFileSync(stampFile, JSON.stringify({ iso: source, size: st.size, mtimeMs: st.mtimeMs, differs } satisfies Stamp));
  return { disc: tree, differs };
}

/** What the extract is asked for: the served maps with the music, the voices and the movies; never the test fixtures. */
export function extractOptions(app: string, o: { iso?: string; disc: string }): ExtractMapsOptions {
  return { ...(o.iso === undefined ? {} : { iso: o.iso }), disc: o.disc, maps: join(app, 'public', 'maps'), streams: true };
}

function realExtract(app: string): Extract {
  return async (o) => {
    console.log(`Preparing your disc: ${o.iso ?? o.disc}\nOnly the first start does this. It takes a while.`);
    let shown = '';
    await extractMaps({
      ...extractOptions(app, o),
      warn: (line) => console.warn(line),
      onProgress: ({ phase, done, total }) => {
        const line = `  ${phase === 'materialize' ? 'reading the image' : phase === 'copy' ? 'copying the files' : 'naming the maps'} ${Math.floor((done / Math.max(total, 1)) * 10) * 10}%`;
        if (line !== shown) console.log(shown = line);
      },
    });
  };
}

const realCheck: CheckDisc = async (disc) => compareDigests(expected.files, await discDigests(disc)).map((d) => d.file);

export async function main(argv: readonly string[] = process.argv.slice(2), lockPort = START_LOCK_PORT): Promise<void> {
  if (nodeTooOld(process.versions.node)) throw new Error(`play:all needs Node 24 (this is ${process.versions.node}): https://nodejs.org`);
  if (await holdStart(lockPort) === null) throw new Error(ALREADY_RUNNING_TEXT);   // before the disc is looked at; kept to the exit
  const args = parsePlayArgs(argv);
  const app = join(REPO_ROOT, 'socomlegacy');
  const paths: PlayPaths = { clone: REPO_ROOT, app, cwd: process.env['INIT_CWD'] ?? process.cwd() };   // npm runs this in the workspace; INIT_CWD is the root it was handed on from
  const problem = await portsProblem(args, app, portFree);
  if (problem !== null) throw new Error(problem);
  const { disc, differs } = await prepareDisc(findDisc(args.disc, process.env, paths), paths, realExtract(app), realCheck);
  const deps = realDeps();
  const stack = await runStack(['--split', ...args.stack], { ...deps, env: { ...deps.env, SOCOM_DISC: disc } });
  if (typeof stack === 'number') process.exit(stack);
  if (differs.length > 0) console.warn(otherDiscText(differs));   // after the start's own lines, where it is read
  if (args.open) {
    const [cmd, argv] = browserCommand(process.platform, stack.plan.link);
    spawn(cmd, argv, { stdio: 'ignore', detached: true }).on('error', () => { /* no browser to open: the link is printed */ }).unref();
  }
  console.error(await stack.ended);
  await stack.stop();
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
