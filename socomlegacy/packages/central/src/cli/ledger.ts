/**
 * SA-11c P3 (RESULTS-IN-THE-STORE; the server split, `docs/plans/2026-10-17-server-split.md`; product track): the
 * results' lines back as the plain files they were, from the command line over the data directory. A server tool with no
 * original; nothing of it on a page.
 *
 *   node ledger.mjs export --data DIR [--file results.audit] [--out PATH]
 *
 * `--data` defaults to `DATA_DIR`; `--file` is one of the five (`RESULTS_LINE_FILES`: `results.audit`, the ledger, by
 * default; `results.journal`, `.dead`, `.flags`, `.hosts`). The lines go to stdout, or with `--out` to a new file (owner
 * only, synced; one there already is refused, never overwritten), each line and its newline, in the store's order: the
 * file's text byte for byte (a torn last line an older build left gains its newline). Streamed a chunk at a time
 * (`LEDGER_EXPORT_CHUNK_BYTES`), never one string -- a ledger can pass V8's string limit (near 512 MB). It opens no
 * store and writes nothing to the database (a reading connection only), so it may run beside the live server: the
 * lines are those committed when it starts reading. On a store not yet at schema 7 it reads the file itself. Exit 0
 * done; 1 the output file there already, or not written, or nothing to export (no results table and no file: said); 2 a
 * usage error or no store in `--data`. Built beside the
 * server's bundle (deploy/README.md, "The ledger's export").
 */
import { closeSync, existsSync, fsyncSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA_FILE_MODE, forEachResultsLineIn, RESULTS_LINE_FILES, SERVICE_DB_FILE, type ResultsLineFile } from '../serviceStore';

/** `out` takes raw text (each chunk's lines with their newlines), not a line; `err` a line. */
export interface LedgerCliIo { out: (chunk: string) => void; err: (line: string) => void }

/** The size a chunk of the export reaches before it is written (characters; a line is never split). */
export const LEDGER_EXPORT_CHUNK_BYTES = 1024 * 1024;

const USAGE = `usage: ledger export --data DIR [--file ${RESULTS_LINE_FILES.join('|')}] [--out PATH]`;

/** All of `text` written to `fd` (a pipe may take part of it, or ask again: EAGAIN). */
function writeAll(fd: number, text: string): void {
  let buf = Buffer.from(text, 'utf8');
  while (buf.length > 0) {
    try {
      const n = writeSync(fd, buf);
      buf = buf.subarray(n);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') throw e;
    }
  }
}

const stdio: LedgerCliIo = { out: (c) => writeAll(1, c), err: (l) => console.error(l) };

/** Runs the tool on `argv` (without the node and script paths); returns the exit code. */
export function ledgerCli(argv: readonly string[], io: LedgerCliIo = stdio): number {
  const [command, ...rest] = argv;
  if (command !== 'export') { io.err(`${USAGE} (the command: export)`); return 2; }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith('--') || i + 1 >= rest.length) { io.err(`${USAGE} (at ${a})`); return 2; }
    flags.set(a.slice(2), rest[++i]!);
  }
  for (const k of flags.keys()) if (k !== 'data' && k !== 'file' && k !== 'out') { io.err(`${USAGE} (--${k})`); return 2; }
  const data = flags.get('data') ?? process.env['DATA_DIR'];
  if (!data) { io.err(`${USAGE} (no data directory)`); return 2; }
  if (!existsSync(join(data, SERVICE_DB_FILE))) { io.err(`no ${SERVICE_DB_FILE} in ${data}`); return 2; }
  const file = flags.get('file') ?? 'results.audit';
  if (!(RESULTS_LINE_FILES as readonly string[]).includes(file)) { io.err(`${USAGE} (--file: one of the five)`); return 2; }

  const to = flags.get('out');
  let fd: number | null = null;
  if (to !== undefined) {
    try {
      fd = openSync(to, 'wx', DATA_FILE_MODE);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      io.err(code === 'EEXIST' ? `${to} exists: not overwritten (name a new file)` : `${to} not opened: ${String(e)}`);
      return 1;
    }
  }
  const write = fd === null ? io.out : (c: string): void => writeAll(fd!, c);
  let chunk = '';
  try {
    const from = forEachResultsLineIn(data, file as ResultsLineFile, (line) => {
      chunk += `${line}\n`;
      if (chunk.length >= LEDGER_EXPORT_CHUNK_BYTES) { write(chunk); chunk = ''; }
    });
    // the review's L2: never a silent empty answer -- no results table and no file: said, exit 1
    if (from === 'none') {
      io.err(`nothing to export: ${data}'s store has no results table (schema 7) and no ${file} beside it -- a store not yet migrated with no such file, or one migrating now (run it again)`);
      return 1;
    }
    if (chunk.length > 0) write(chunk);
    if (fd !== null) fsyncSync(fd);
  } catch (e) {
    io.err(`the export stopped: ${String(e)}`);
    return 1;
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(ledgerCli(process.argv.slice(2)));
