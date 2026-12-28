import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * SA-12c P0 (the server split, `docs/plans/2026-10-17-server-split.md`; product track, an adaptation): a module that starts
 * itself is imported by no other source. The match server's entries (`match/src/main.ts`, `forgeProcess.ts`,
 * `standing.ts`) and the host's start when `import.meta.url` is `process.argv[1]`'s URL; inside an esbuild bundle every
 * module's `import.meta.url` is the bundle's own, so an entry a bundle takes in starts there too -- central's bundle
 * (`deploy/Dockerfile`, `deploy/nightly.sh`) would run the match process's `main()` and exit 2 for want of an IPC
 * channel, and a forge bundle would run the match process beside its own. What they share lives in `match/src/binds.ts`,
 * which holds declarations only (nothing runs at its import). Read from each file's syntax tree, one file at a time.
 */

const WEB = resolve(import.meta.dirname, '../../..');
const ROOTS = [join(WEB, 'packages'), join(WEB, 'tools')];

/** `process.argv[1]`, the script node was given. */
const isArgv1 = (n: ts.Node): boolean => ts.isElementAccessExpression(n) && ts.isNumericLiteral(n.argumentExpression) && n.argumentExpression.text === '1'
  && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'argv' && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'process';
/** `import.meta`, the module's own URL, path or name. */
const isImportMeta = (n: ts.Node): boolean => ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword;
/** Whether `n`'s subtree holds a node `test` takes. */
const holds = (n: ts.Node, test: (m: ts.Node) => boolean): boolean => test(n) || ts.forEachChild(n, (c) => (holds(c, test) ? true : undefined)) === true;
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

/**
 * Whether a module starts itself: anywhere in it, an equality between `process.argv[1]` on one side and `import.meta`
 * on the other, in whatever form it is written -- through `pathToFileURL`, `resolve`, `fileURLToPath`, a `new URL`
 * template, `.toLowerCase()` (the review's F1: the tools write five). Read from the syntax tree: a comment or a string
 * that spells it out is not code.
 */
function startsItself(text: string, fileName = 'sample.ts'): boolean {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const visit = (n: ts.Node): boolean => {
    if (ts.isBinaryExpression(n) && EQUALITY.has(n.operatorToken.kind)) {
      const [l, r] = [n.left, n.right];
      if ((holds(l, isArgv1) && holds(r, isImportMeta)) || (holds(l, isImportMeta) && holds(r, isArgv1))) return true;
    }
    return ts.forEachChild(n, (c) => (visit(c) ? true : undefined)) === true;
  };
  return visit(sf);
}

/**
 * The review's F1: the tools run unbundled (under tsx, never in an image or a bundle), so a tool importing a tool that
 * starts itself is not the bundle's hazard -- each such import is named here with why, never passed silently; and a
 * name here that is no longer an import of an entry turns the test red too (the list kept exact).
 */
const TOOLS_IMPORTING_AN_ENTRY: Record<string, string> = {
  'tools/cardPromptCommands.ts imports tools/dump-dialogs.ts': 'a dev tool run by tsx (never bundled): it reads the dialog dump\'s readers; dump-dialogs starts only as argv[1]',
  'tools/dump-online-dialogs.ts imports tools/dump-dialogs.ts': 'a dev tool run by tsx (never bundled): the online dump reuses the dialog dump\'s readers',
  'tools/menuEntryCommands.ts imports tools/dump-dialogs.ts': 'a dev tool run by tsx (never bundled): it reads the dialog dump\'s readers',
  'tools/menuEntryCommands.ts imports tools/dump-online-dialogs.ts': 'a dev tool run by tsx (never bundled): it reads the online dialog dump\'s readers',
  'tools/friends-start.ts imports packages/central/src/publicMain.ts': 'the friends\' start (docs/FRIENDS.md), run by tsx (never bundled): starting Central is what it is for, as its last step, after the settings are checked and never for Caddy; a module runs once in a process and nothing else imports publicMain, so Central starts once',
  'tools/play-all.ts imports tools/local-stack.ts': 'the quick start, run by tsx (npm run play:all, never bundled): it calls the stack\'s runStack; local-stack starts only as argv[1]',
  'tools/loadtest/loadtest.ts imports tools/loadtest/ramp.ts': 'an operator\'s load tool run by tsx (never bundled): `--ramp` hands off to the ramp\'s main; ramp starts only as argv[1]',
  'tools/loadtest/roles.ts imports tools/mp-bots.ts': 'an operator\'s load tool run by tsx (never bundled): the ramp\'s roles reuse the bots\' look step and reload lock; mp-bots starts only as argv[1]',
  'tools/perf/drivers.ts imports tools/loadtest/loadtest.ts': 'the perf runner, run by tsx (never bundled; the PRF plan): its drivers reuse the load test bots and requests as children; loadtest starts only as argv[1]',
  'tools/perf/drivers.ts imports tools/local-stack.ts': 'the perf runner, run by tsx (never bundled; the PRF plan, PRF-8): N5 spawns central and the door from the local stack\'s splitPlan entries; local-stack starts only as argv[1]',
  'tools/perf/perfRun.ts imports tools/loadtest/loadtest.ts': 'the perf runner, run by tsx (never bundled; the PRF plan): it reuses the load test ramp and requests; loadtest starts only as argv[1]',
  'tools/botSessionMatrix.ts imports tools/loadtest/loadtest.ts': 'a bot validation tool run by tsx (never bundled): it reuses the load test\'s argument parser, target check and metrics refusal, and spawns loadtest as a child; loadtest starts only as argv[1]',
  'tools/loadtest/ramp.ts imports tools/loadtest/loadtest.ts': 'an operator\'s load tool run by tsx (never bundled): the ramp reuses the load test\'s bots, pacer and requests; loadtest starts only as argv[1]',
  'tools/parity-pack/build.ts imports tools/eph/run.ts': 'the parity pack\'s builder (PK-4) takes `findOnPath` (ffmpeg on PATH) from run.ts; run.ts starts only as argv[1] and build.ts runs unbundled, so nothing starts',
  'tools/parity-pack/harness.ts imports tools/eph/run.ts': 'the parity pack\'s bundle entry (PK-5): its `run` sub-command is run.ts\'s main; run.ts\'s start check also requires `__ephEmbedded` unset, which ./prelude sets before any eph import, so the bundle never starts run.ts itself',
  'tools/eph/probe.ts imports tools/eph/run.ts': 'the EPH harness, run by tsx on the owner\'s host (never bundled): the press probe drives the run\'s argument parser, host plan, key path and PINE deps; run starts only as argv[1]',
  'tools/perf/players-view/inputs.ts imports tools/perf/players-view/compare.ts': 'the player\'s-view instrument (PV-10, off by default), run by tsx or by its browser spec in Node (never bundled): the scripted inputs\' checks reuse the compare\'s alignment and slip finders; compare starts only as argv[1]',
  'tools/perf/players-view/instrument.ts imports tools/perf/players-view/compare.ts': 'the player\'s-view instrument (PV-10, off by default), run by its browser spec in Node (never bundled): the per-leg motion checks reuse the compare\'s vector helpers and dump types; compare starts only as argv[1]',
  'tools/eph/gr1.ts imports tools/eph/run.ts': 'the EPH grenade capture (GR-1, research 326 section 7.3), run by tsx on the owner\'s host (never bundled): it drives the run\'s session; run.ts starts only as argv[1]',
  'tools/donations/check.ts imports tools/donations/routes.ts': 'the owner\'s post-deploy donations check (LATER 1207), run by tsx (never bundled): it reuses the route check and the site base; routes starts only as argv[1]',
  'tools/donations/check.ts imports tools/donations/validate.ts': 'the owner\'s post-deploy donations check (LATER 1207), run by tsx (never bundled): it reuses the config validator and the env loader; validate starts only as argv[1]',
  'tools/donations/sandbox.ts imports tools/donations/routes.ts': 'the PayPal sandbox script (LATER 1207), run by tsx (never bundled): it reuses the progress probe and the site base; routes starts only as argv[1]',
  'tools/donations/sandbox.ts imports tools/donations/validate.ts': 'the PayPal sandbox script (LATER 1207), run by tsx (never bundled): it reuses the config validator and the env loader; validate starts only as argv[1]',
  'tools/eph/place.ts imports tools/eph/run.ts':'the EPH enemy-raise placement, run by tsx on the owner\'s host (never bundled): its main takes the run\'s boot plan, host deps and key path by a dynamic import; run starts only as argv[1]',
};

/**
 * The start files, one a server: our own, which the public copy of the repository leaves out, and the public ones. Our own are
 * here all three or not at all; without them this is the public copy, and each server has its public one. The paths are put
 * together from the names: the export leaves out a test that quotes the path of a file it leaves out, and this one goes with it.
 */
const startsOf = (file: string): string[] => ['match', 'host', 'central'].map((server) => ['packages', server, 'src', file].join('/'));
const OWN_STARTS = startsOf('main.ts');
const PUBLIC_STARTS = startsOf('publicMain.ts');
const here = (f: string): boolean => existsSync(join(WEB, f));
const PUBLIC_COPY = !OWN_STARTS.some(here);

/** The entries that start with no such check (a top-level script): central's. */
const SCRIPTS = [OWN_STARTS[2]!, PUBLIC_STARTS[2]!].filter(here);

const rel = (file: string): string => relative(WEB, file).split(sep).join('/');

/** Every TypeScript source under `packages/<p>/src` and `tools/` -- tests, fixtures and installed packages left out. */
function sources(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'test' || name === 'tests' || name === 'dist' || name === 'public' || name.startsWith('.')) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(?:ts|mts|cts|tsx)$/.test(name) && !/\.d\.ts$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
    }
  };
  for (const r of ROOTS) walk(r);
  return out.filter((f) => rel(f).startsWith('tools/') || /^packages\/[^/]+\/src\//.test(rel(f)));
}

/** The module specifiers a file names: `import`/`export ... from`, a bare `import`, `import(...)` and `require(...)`. */
function specifiers(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const typeOnly = ts.isImportDeclaration(n) ? n.importClause?.isTypeOnly === true : n.isTypeOnly;
      if (!typeOnly) out.push(n.moduleSpecifier.text);
    } else if (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0]!)
      && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      out.push((n.arguments[0] as ts.StringLiteralLike).text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** A relative specifier's file (`.ts` added, or `index.ts`), else null. */
function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec.replace(/\.(?:js|mjs)$/, ''));
  for (const c of [base, `${base}.ts`, `${base}.mts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

describe('SA-12c P0: a module that starts itself is imported by no other source (a bundle would start it too)', () => {
  const all = sources();
  const entries = new Set([
    ...all.filter((f) => startsItself(readFileSync(f, 'utf8'), f)),
    ...SCRIPTS.map((s) => join(WEB, s)),
  ].map(rel));

  it('finds the forked entries and every start file among them: our own three, or none of them in the public copy', () => {
    expect(OWN_STARTS.filter(here)).toEqual(PUBLIC_COPY ? [] : OWN_STARTS);
    const starts = PUBLIC_COPY ? PUBLIC_STARTS : [...OWN_STARTS, ...PUBLIC_STARTS];
    for (const e of [...starts, 'packages/match/src/forgeProcess.ts', 'packages/match/src/standing.ts']) {
      expect(here(e), `${e} is there`).toBe(true);
      expect(entries, e).toContain(e);
    }
  });

  it('the review\'s F1: the start check is caught in each form the sources and tools write it; a mention or a comment is not', () => {
    const caught = [
      'if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();',
      'if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();',
      'if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();',
      'if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){ main(); }',
      'if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) { main(); }',
      'if (process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase()) main();',
      'if (fileURLToPath(import.meta.url) == process.argv[1]) main();',
    ];
    for (const text of caught) expect(startsItself(text), text).toBe(true);
    const not = [
      'const script = process.argv[1]; const here = import.meta.url;',
      '// if (import.meta.url === pathToFileURL(process.argv[1]).href) main();',
      'const doc = "import.meta.url === pathToFileURL(process.argv[1]).href";',
      'if (process.argv[2] === "host") run(); const u = import.meta.url;',
    ];
    for (const text of not) expect(startsItself(text), text).toBe(false);
  });

  // LATER 964: TypeScript parses every source under packages/*/src for its imports: about 3.3 to 3.6 s on a 16-vCPU box
  // running nothing else, past vitest's 5 s default on a slower host. Its own bound: about eight times the box's figure.
  it('no source under packages/*/src imports an entry (only a type-only import, which leaves nothing in a bundle)', { timeout: 30_000 }, () => {
    const breaches: string[] = [];
    for (const f of all) {
      if (!rel(f).startsWith('packages/')) continue;
      for (const spec of specifiers(f)) {
        const target = resolveSpec(f, spec);
        if (target && entries.has(rel(target))) breaches.push(`${rel(f)} imports ${rel(target)}`);
      }
    }
    expect(breaches).toEqual([]);
  });

  it('the review\'s F1: a tool importing a tool that starts itself is named, with why (the tools run unbundled); the list exact', () => {
    const found: string[] = [];
    for (const f of all) {
      if (!rel(f).startsWith('tools/')) continue;
      for (const spec of specifiers(f)) {
        const target = resolveSpec(f, spec);
        if (target && entries.has(rel(target))) found.push(`${rel(f)} imports ${rel(target)}`);
      }
    }
    // the public copy leaves some of these tools out: a name counts there only while both files are there
    const named = Object.keys(TOOLS_IMPORTING_AN_ENTRY).filter((k) => !PUBLIC_COPY || k.split(' imports ').every(here));
    expect(named.length).toBeGreaterThan(5);
    expect([...new Set(found)].sort()).toEqual(named.sort());
    for (const [k, why] of Object.entries(TOOLS_IMPORTING_AN_ENTRY)) expect(why.length, k).toBeGreaterThan(20);
  });

  it('match/src/binds.ts holds declarations only, imports nothing, and runs nothing at its import', () => {
    const file = join(WEB, 'packages/match/src/binds.ts');
    expect(existsSync(file), 'match/src/binds.ts').toBe(true);
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const ran: string[] = [];
    for (const s of sf.statements) {
      if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isFunctionDeclaration(s)) continue;
      if (ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0) {
        const runs = (n: ts.Node): boolean => ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.forEachChild(n, runs) === true;
        for (const d of s.declarationList.declarations) if (d.initializer && runs(d.initializer)) ran.push(`a call in ${d.name.getText(sf)}'s value`);
        continue;
      }
      ran.push(ts.SyntaxKind[s.kind]);
    }
    expect(ran).toEqual([]);
  });

  it('the three match entries and central take their shared constants from binds.ts', async () => {
    const binds = await import('../src/binds');
    expect(binds.BOOT_WAIT_MS).toBe(30_000);
    expect(binds.LOOPBACK_BINDS).toEqual(['127.0.0.1', '::1']);
    for (const f of ['packages/match/src/forgeProcess.ts', 'packages/match/src/standing.ts', 'packages/central/src/central.ts']) {
      const targets = specifiers(join(WEB, f)).map((s) => resolveSpec(join(WEB, f), s)).filter((t): t is string => t !== null).map(rel);
      expect(targets, f).toContain('packages/match/src/binds.ts');
    }
  });
});
