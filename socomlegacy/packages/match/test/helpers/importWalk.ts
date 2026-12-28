import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

/**
 * PSYNC-3's import walk: every workspace file an entry reaches, by any import written in it -- static, `export ... from`,
 * `import()`, `require`, a type's, a `new URL('./x.ts', ...)` -- followed from file to file through the workspace's packages.
 * A computed one is not followed: its file is named in `blind`. So is a computed `new URL(..., import.meta.url)` or `(..., selfUrl)`;
 * no other spelling of an address beside the file is seen (`import.meta.dirname`, a path joined from `fileURLToPath`).
 */
export const PACKAGES = resolve(import.meta.dirname, '../../..');
const rel = (f: string): string => relative(PACKAGES, f).replaceAll('\\', '/');

function specifiers(file: string): { specs: string[]; blind: boolean } {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false);
  const specs: string[] = [];
  let blind = false;
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.push(n.moduleSpecifier.text);
    else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) specs.push(n.argument.literal.text);
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      const a = n.arguments[0];
      if (a && ts.isStringLiteralLike(a)) specs.push(a.text); else blind = true;
    } else if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL' && n.arguments?.[0] && ts.isStringLiteralLike(n.arguments[0]) && /^\.{1,2}\/.*\.(ts|js|mjs)$/.test(n.arguments[0].text)) specs.push(n.arguments[0].text);
    else if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL' && n.arguments?.[1] && !ts.isStringLiteralLike(n.arguments[0]!)
      && /^(import\.meta\.url|(\w+\.)?selfUrl)$/.test(sf.text.slice(n.arguments[1].pos, n.arguments[1].end).trim())) blind = true;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { specs, blind };
}

/** `spec` as `from` names it: a workspace file (even one that is not there), or null for a package of another place or a data file. */
function target(from: string, spec: string): string | null {
  const own = /^@s2u\/([^/]+)(\/.*)?$/.exec(spec);
  let base: string;
  if (own) {
    const dir = join(PACKAGES, own[1]!);
    if (!existsSync(join(dir, 'package.json'))) return null;
    const exports = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { exports?: string | Record<string, string> }).exports;
    const to = typeof exports === 'string' ? exports : exports?.[`.${own[2] ?? ''}`] ?? `src${own[2] ?? '/index'}`;
    base = resolve(dir, to);
  } else if (spec.startsWith('.')) base = resolve(dirname(from), spec.split('?')[0]!);
  else return null;
  if (existsSync(base) && statSync(base).isFile()) return /\.[mc]?tsx?$|\.m?js$/.test(base) ? base : null;
  const bare = base.replace(/\.(ts|js|mjs)$/, '');
  return [`${bare}.ts`, `${bare}.mts`, `${bare}.tsx`, join(bare, 'index.ts')].find((f) => existsSync(f)) ?? `${bare}.ts`;
}

/** Every import reached from `entry` (a path under `packages/`), as `from -> to`; the files; and those with an import no reader can follow. */
export function importWalk(entry: string): { files: Set<string>; edges: string[]; blind: string[] } {
  const files = new Set<string>(), edges: string[] = [], blind: string[] = [];
  const next = [join(PACKAGES, entry)];
  while (next.length > 0) {
    const file = next.pop()!;
    if (files.has(rel(file))) continue;
    files.add(rel(file));
    if (!existsSync(file)) continue;
    const s = specifiers(file);
    if (s.blind) blind.push(rel(file));
    for (const spec of s.specs) {
      const to = target(file, spec);
      if (to === null) continue;
      edges.push(`${rel(file)} -> ${rel(to)}`);
      next.push(to);
    }
  }
  return { files, edges, blind };
}
