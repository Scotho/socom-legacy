/**
 * XBOX-PERF piece 3 (a test instrument, product track; no original): every place in three's source where `.elements`
 * stands inside a call's argument list, read from TypeScript's syntax tree over `node_modules/three/src/**\/*.js`.
 * A row is `<path under src>:<line> <callee>(<the argument, whitespace collapsed>)`. Limit: an alias of `.elements` (a
 * local `const e = m.elements` later passed on) is not seen; only the expression `<x>.elements` in the argument is.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

export function threeSrc(): string {
  // the package as Node resolves it from the viewer (the workspace hoists it to the root's node_modules)
  return resolve(dirname(createRequire(import.meta.url).resolve('three')), '..', 'src');
}

const hasElements = (n: ts.Node): boolean => {
  if (ts.isPropertyAccessExpression(n) && n.name.text === 'elements') return true;
  return ts.forEachChild(n, (c) => (hasElements(c) ? true : undefined)) ?? false;
};

export interface ElementsArg { row: string; callee: string; endsWithElements: boolean }

export function scanElementsArguments(): ElementsArg[] {
  const root = threeSrc();
  const out: ElementsArg[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!name.endsWith('.js')) continue;
      const text = readFileSync(p, 'utf8');
      if (!text.includes('.elements')) continue;
      const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
          for (const a of n.arguments ?? []) {
            if (!hasElements(a)) continue;
            const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText(sf).replace(/\s+/g, ' ');
            const line = sf.getLineAndCharacterOfPosition(a.getStart(sf)).line + 1;
            out.push({
              row: `${relative(root, p).replace(/\\/g, '/')}:${line} ${callee}(${a.getText(sf).replace(/\s+/g, ' ')})`,
              callee,
              endsWithElements: ts.isPropertyAccessExpression(a) && a.name.text === 'elements',
            });
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
  };
  walk(root);
  return out;
}
