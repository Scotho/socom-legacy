/**
 * XBOX-PERF piece 3 (a browser adaptation, product track; no original): the page's entries and their import closures,
 * for `threeMeetingPlacesEntries.test.ts`. An ENTRY is a module the browser starts on its own: an HTML page's module
 * script (`<script type="module" src>`), a Worker (`new Worker(new URL('<file>', import.meta.url))`) or a module that
 * Vite bundles as a worker URL (`import('<file>?worker&url')`, the voice capture worklet). A module's imports are read
 * from TypeScript's own syntax tree (static imports, re-exports and `import()` calls with a literal; a comment or a
 * string is not an import; a type-only import is erased and loads nothing). The closure follows relative imports, the viewer's `/src/` absolute ones and the
 * workspace's own packages (`@s2u/<name>`, through each package.json's `exports` or `main`); any `three` or `three/...`
 * specifier marks the closure as reaching three. Another bare specifier (an npm package that is not three) is not
 * followed: none the page imports depends on three (the viewer's package.json lists three as its only 3D dependency).
 * The service worker is an entry too, built apart from Vite's graph: `pwaFiles.ts` bundles it with esbuild, and the walk
 * reads its file from that build file's own `entryPoints` (`serviceWorkerEntries`), never from a path written here.
 * The walk's two known limits: a COMPUTED import specifier (an `import()` whose argument is not a literal, a Worker
 * started from a URL held in a variable) is not followed, and neither is `import.meta.glob` (its matches are not read).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const VIEWER = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const PACKAGES = resolve(VIEWER, '..');

/** The viewer's HTML pages (every `index.html` under the package but `node_modules`, `dist`, the e2e trees). */
export function htmlPages(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name === 'test' || name === 'e2e' || name === 'pwa-e2e' || name === 'src' || name.startsWith('.')) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.html')) out.push(p);
    }
  };
  walk(VIEWER);
  return out.sort();
}

/** An HTML page's module scripts, resolved to files. */
export function htmlModuleScripts(page: string): string[] {
  const html = readFileSync(page, 'utf8');
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\btype="module"[^>]*>/g)) {
    const src = /\bsrc="([^"]+)"/.exec(m[0])?.[1];
    if (!src) throw new Error(`${relative(VIEWER, page)}: an inline module script (no src): the walk does not read inline scripts`);
    const file = src.startsWith('/') ? join(VIEWER, src) : resolve(dirname(page), src);
    out.push(file);
  }
  return out;
}

const EXTS = ['.ts', '.tsx', '.mts', '.js', '.mjs'];
function asFile(base: string): string | null {
  const noQuery = base.replace(/\?.*$/, '');
  const tries = [noQuery, ...EXTS.map((e) => noQuery + e), ...EXTS.map((e) => join(noQuery, 'index' + e))];
  if (/\.js$/.test(noQuery)) tries.push(noQuery.replace(/\.js$/, '.ts'), noQuery.replace(/\.js$/, '.tsx'));
  for (const t of tries) if (existsSync(t) && statSync(t).isFile()) return t;
  return null;
}

const pkgDirs = new Map<string, string>();
for (const d of readdirSync(PACKAGES)) {
  const pj = join(PACKAGES, d, 'package.json');
  if (existsSync(pj)) pkgDirs.set(JSON.parse(readFileSync(pj, 'utf8')).name, join(PACKAGES, d));
}
function resolveWorkspace(spec: string): string | null {
  const m = /^(@s2u\/[^/]+)(\/.*)?$/.exec(spec);
  if (!m) return null;
  const dir = pkgDirs.get(m[1]!);
  if (!dir) throw new Error(`unknown workspace package ${spec}`);
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const sub = m[2] ? '.' + m[2] : '.';
  const exp = pj.exports;
  let target: string | undefined;
  if (typeof exp === 'string' && sub === '.') target = exp;
  else if (exp && typeof exp === 'object') {
    const e = exp[sub];
    target = typeof e === 'string' ? e : e?.import ?? e?.default;
  }
  if (!target && sub === '.') target = pj.main;
  if (!target) target = sub;
  const f = asFile(join(dir, target));
  if (!f) throw new Error(`cannot resolve ${spec} (${target})`);
  return f;
}

const ASSET = /\.(css|json|svg|png|jpe?g|webp|gif|woff2?|ttf|wasm|html|txt|md|glsl|wgsl)(\?|$)|\?(raw|url|inline)$/;

export interface ModuleRead {
  imports: string[];          // resolved files
  three: string[];            // three specifiers it names
  workers: string[];          // worker entries it starts (resolved files)
}

const cache = new Map<string, ModuleRead>();
/** One module's imports, read by TypeScript's pre-processor, and the workers it starts. */
export function readModule(file: string): ModuleRead {
  const hit = cache.get(file);
  if (hit) return hit;
  const text = readFileSync(file, 'utf8');
  const out: ModuleRead = { imports: [], three: [], workers: [] };
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const take = (spec: string): void => {
    if (spec === 'three' || spec.startsWith('three/')) { out.three.push(spec); return; }
    if (/\?worker(&|$)/.test(spec)) {
      const f = asFile(resolve(dirname(file), spec));
      if (!f) throw new Error(`${relative(PACKAGES, file)}: cannot resolve worker ${spec}`);
      out.workers.push(f);
      return;
    }
    if (ASSET.test(spec)) return;
    let f: string | null = null;
    if (spec.startsWith('.')) f = asFile(resolve(dirname(file), spec));
    else if (spec.startsWith('/src/')) f = asFile(join(VIEWER, spec));
    else if (spec.startsWith('@s2u/')) f = resolveWorkspace(spec);
    else return;   // another npm package: not followed (see the header)
    if (!f) throw new Error(`${relative(PACKAGES, file)}: cannot resolve ${spec}`);
    out.imports.push(f);
  };
  // An import that only types read is erased by the compiler and loads nothing: `import type`, `export type ... from`,
  // and an import clause whose every binding is `type` (no default, no namespace). A value import is counted even if
  // only a type reads it (an over-count: it can only add an entry that reaches three, never hide one).
  const typeOnly = (c: ts.ImportClause | undefined): boolean => {
    if (!c) return false;                                     // a bare `import '...'`: a side effect
    if (c.isTypeOnly) return true;
    if (c.name) return false;
    const b = c.namedBindings;
    if (!b) return false;
    if (ts.isNamespaceImport(b)) return false;
    return b.elements.length > 0 && b.elements.every((e) => e.isTypeOnly);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) { if (!typeOnly(n.importClause)) take(n.moduleSpecifier.text); return; }
    if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const allType = n.isTypeOnly || (!!n.exportClause && ts.isNamedExports(n.exportClause) && n.exportClause.elements.length > 0 && n.exportClause.elements.every((e) => e.isTypeOnly));
      if (!allType) take(n.moduleSpecifier.text);
      return;
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const a = n.arguments[0];
      if (a && ts.isStringLiteralLike(a)) take(a.text);
    }
    // Workers: `new Worker(new URL('<lit>', import.meta.url) ...)`, found in the syntax tree (never in a comment).
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && /^(Worker|SharedWorker)$/.test(n.expression.text)) {
      const a = n.arguments?.[0];
      if (a && ts.isNewExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === 'URL') {
        const lit = a.arguments?.[0];
        if (lit && ts.isStringLiteralLike(lit)) {
          const f = asFile(resolve(dirname(file), lit.text));
          if (!f) throw new Error(`${relative(PACKAGES, file)}: cannot resolve worker ${lit.text}`);
          out.workers.push(f);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  cache.set(file, out);
  return out;
}

export interface Closure { files: Set<string>; reachesThree: boolean; via: string | null; workers: Set<string> }
/** The static and dynamic import closure of one entry. */
export function closureOf(entry: string): Closure {
  const files = new Set<string>(); const workers = new Set<string>();
  let via: string | null = null;
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (files.has(f)) continue;
    files.add(f);
    const r = readModule(f);
    if (r.three.length && via === null) via = relative(PACKAGES, f);
    for (const w of r.workers) workers.add(w);
    for (const i of r.imports) if (!files.has(i)) stack.push(i);
  }
  return { files, reachesThree: via !== null, via, workers };
}

/**
 * The entries the PWA build bundles on its own (the service worker), read from `pwaFiles.ts`: each element of the
 * `entryPoints` array its esbuild `build({ ... })` call names, resolved through the file's `const` it is held in to the
 * `new URL('<file>', import.meta.url)` literal. Throws if the build file names none (a changed build is decided, not
 * silently dropped).
 */
export function serviceWorkerEntries(): string[] {
  const file = join(VIEWER, 'pwaFiles.ts');
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const urlLiteral = (n: ts.Node): string | null => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL') {
      const lit = n.arguments?.[0];
      if (lit && ts.isStringLiteralLike(lit)) return lit.text;
    }
    return ts.forEachChild(n, (c) => urlLiteral(c) ?? undefined) ?? null;
  };
  const consts = new Map<string, string>();
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      const lit = d.initializer ? urlLiteral(d.initializer) : null;
      if (ts.isIdentifier(d.name) && lit !== null) consts.set(d.name.text, lit);
    }
  }
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'build') {
      const opts = n.arguments[0];
      if (opts && ts.isObjectLiteralExpression(opts)) {
        for (const p of opts.properties) {
          if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || p.name.text !== 'entryPoints') continue;
          if (!ts.isArrayLiteralExpression(p.initializer)) throw new Error('pwaFiles.ts: entryPoints is not an array literal');
          for (const el of p.initializer.elements) {
            const spec = ts.isIdentifier(el) ? consts.get(el.text) ?? null : ts.isStringLiteralLike(el) ? el.text : urlLiteral(el);
            if (spec === null) throw new Error('pwaFiles.ts: an entry point the walk cannot read');
            const f = asFile(resolve(dirname(file), spec));
            if (!f) throw new Error(`pwaFiles.ts: cannot resolve the entry point ${spec}`);
            out.push(f);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (out.length === 0) throw new Error('pwaFiles.ts: no esbuild entry point found (the service worker)');
  return out;
}

/**
 * Every entry: the HTML pages' module scripts and the PWA build's own entries (the service worker), then every worker
 * any closure starts, to a fixed point.
 */
export function allEntries(): { entry: string; kind: 'page' | 'worker'; from: string }[] {
  const out: { entry: string; kind: 'page' | 'worker'; from: string }[] = [];
  const seen = new Set<string>();
  const queue: { entry: string; kind: 'page' | 'worker'; from: string }[] = [];
  for (const page of htmlPages()) for (const s of htmlModuleScripts(page)) queue.push({ entry: s, kind: 'page', from: relative(VIEWER, page) });
  for (const sw of serviceWorkerEntries()) queue.push({ entry: sw, kind: 'worker', from: 'pwaFiles.ts' });
  while (queue.length) {
    const e = queue.shift()!;
    if (seen.has(e.entry)) continue;
    seen.add(e.entry); out.push(e);
    for (const w of closureOf(e.entry).workers) if (!seen.has(w)) queue.push({ entry: w, kind: 'worker', from: relative(PACKAGES, e.entry) });
  }
  return out;
}

/** The first import declaration's specifier of a module (`import '...'` or `import x from '...'`), or null. */
export function firstImport(file: string): string | null {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) return s.moduleSpecifier.text;
  }
  return null;
}

/** The first statement that is not an import declaration, as text (for an entry that calls the function itself). */
export function firstStatementAfterImports(file: string): string | null {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const s of sf.statements) if (!ts.isImportDeclaration(s)) return s.getText(sf);
  return null;
}
