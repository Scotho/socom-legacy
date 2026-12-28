/**
 * XBOX-PERF piece 3 (a test instrument, product track; no original): what could make three's dynamic dispatch through
 * `this.fromArray` differ from a direct read, found over a set of source texts. Read from TypeScript's own syntax tree
 * (the compiler API, as ./threeElementsScan does; never a text match: a comment or a string is not a finding).
 *   (1) every class (declaration or expression) that extends Vector3, Matrix3 or Matrix4 -- bare, through a namespace
 *       (`THREE.Vector3`), under a renamed import (`import { Vector3 as V } from 'three'`), or through another class
 *       of the set that does (by class name, across the files given) -- and whether it has its own `fromArray`: an
 *       instance member of that name (method, property, accessor; `['fromArray']` too) or a `this.fromArray = ...`
 *       inside its body;
 *   (2) every write of `fromArray` on one of those classes' prototypes: an assignment to `<X>.prototype.fromArray`
 *       (or `['fromArray']`), `Object.defineProperty` / `Reflect.defineProperty( <X>.prototype, 'fromArray', ... )`,
 *       and `Object.defineProperties` / `Object.assign( <X>.prototype, { fromArray ... } )`.
 * Limits: a class reached through a local alias (`const V = Vector3; class A extends V`), a mixin call in the extends
 * clause, a prototype held in a variable, a computed member name that is not a literal, and a write through
 * `Object.setPrototypeOf` are not seen. A class is matched by NAME: an unrelated class that shares a name with one of
 * the set is over-counted (it can add a finding, never hide one).
 * A further limit (2026-12-13): a direct override on an INSTANCE is not seen (`v.fromArray = ...`, or a
 * `defineProperty` on an instance of Vector3, Matrix3 or Matrix4). three's own column readers would call such an
 * override, and the replacements in src/threeMeetingPlaces.ts read the array directly, so they would bypass it; a
 * reader's search of the page's source on 2026-12-13 found none.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export const DISPATCH_BASES = ['Vector3', 'Matrix3', 'Matrix4'] as const;

export interface DispatchSource { file: string; text: string }
export interface DispatchSubclass { file: string; line: number; name: string; base: string; ownFromArray: boolean }
export interface PrototypeWrite { file: string; line: number; target: string; how: 'assignment' | 'defineProperty' | 'defineProperties' | 'assign' }
export interface DispatchScan { subclasses: DispatchSubclass[]; prototypeWrites: PrototypeWrite[] }

/** Every file under `dir` whose name ends with one of `exts` (`.d.ts` left out), sorted, as scan sources. */
export function sourcesUnder(dir: string, exts: readonly string[]): DispatchSource[] {
  const out: DispatchSource[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      if (name === 'node_modules') continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (name.endsWith('.d.ts') || !exts.some((e) => name.endsWith(e))) continue;
      out.push({ file: p.replace(/\\/g, '/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(dir);
  return out;
}

const scriptKind = (file: string): ts.ScriptKind =>
  file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.jsx') ? ts.ScriptKind.JSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;

const isFromArrayName = (n: ts.Node | undefined): boolean =>
  !!n && ((ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isPrivateIdentifier(n)) ? n.text === 'fromArray'
    : ts.isComputedPropertyName(n) ? ts.isStringLiteralLike(n.expression) && n.expression.text === 'fromArray' : false);

/** `<x>.fromArray` or `<x>['fromArray']`: the object expression, or null. */
function fromArrayAccess(n: ts.Node): ts.Expression | null {
  if (ts.isPropertyAccessExpression(n) && n.name.text === 'fromArray') return n.expression;
  if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === 'fromArray') return n.expression;
  return null;
}

const strip = (e: ts.Expression): ts.Expression => {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isTypeAssertionExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
  return x;
};

interface ParsedClass { file: string; line: number; name: string; baseName: string | null; ownFromArray: boolean }

export function scanFromArrayDispatch(sources: readonly DispatchSource[]): DispatchScan {
  // A file with neither word can hold neither finding (a class needs `extends`, a write needs `fromArray`): not parsed.
  const parsed = sources
    .filter((s) => s.text.includes('fromArray') || s.text.includes('extends'))
    .map((s) => ({ ...s, sf: ts.createSourceFile(s.file, s.text, ts.ScriptTarget.Latest, true, scriptKind(s.file)) }));

  // A renamed import of one of the three (`import { Vector3 as V }`), per file: local name -> the class it is.
  const aliasesOf = (sf: ts.SourceFile): Map<string, string> => {
    const m = new Map<string, string>();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st)) continue;
      const b = st.importClause?.namedBindings;
      if (!b || !ts.isNamedImports(b)) continue;
      for (const e of b.elements) if (e.propertyName && !ts.isStringLiteral(e.propertyName)) m.set(e.name.text, e.propertyName.text);
    }
    return m;
  };
  /** The class an expression names: an identifier (through the file's renamed imports) or a namespace's member. */
  const named = (e: ts.Expression, aliases: Map<string, string>): string | null => {
    const x = strip(e);
    if (ts.isIdentifier(x)) return aliases.get(x.text) ?? x.text;
    if (ts.isPropertyAccessExpression(x)) return x.name.text;
    return null;
  };

  // Pass 1: every class with an extends clause.
  const classes: ParsedClass[] = [];
  for (const { file, sf } of parsed) {
    const aliases = aliasesOf(sf);
    const visit = (n: ts.Node): void => {
      if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
        const ext = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
        let name = n.name?.text ?? null;
        if (!name && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) name = n.parent.name.text;
        let own = n.members.some((m) => !ts.isConstructorDeclaration(m) && !ts.isClassStaticBlockDeclaration(m)
          && !(ts.canHaveModifiers(m) && ts.getModifiers(m)?.some((d) => d.kind === ts.SyntaxKind.StaticKeyword))
          && isFromArrayName(m.name));
        const inBody = (c: ts.Node): void => {
          if (ts.isClassDeclaration(c) || ts.isClassExpression(c)) return;   // a nested class is its own row
          if (ts.isBinaryExpression(c) && c.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && c.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
            const o = fromArrayAccess(strip(c.left));
            if (o && strip(o).kind === ts.SyntaxKind.ThisKeyword) own = true;
          }
          ts.forEachChild(c, inBody);
        };
        for (const m of n.members) ts.forEachChild(m, inBody);
        classes.push({
          file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, name: name ?? '(anonymous)',
          baseName: ext ? named(ext.expression, aliases) : null, ownFromArray: own,
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  // The set, to a fixed point: the three, then every class that extends one of the set.
  const set = new Set<string>(DISPATCH_BASES);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of classes) if (c.baseName && set.has(c.baseName) && c.name !== '(anonymous)' && !set.has(c.name)) { set.add(c.name); grew = true; }
  }
  const subclasses: DispatchSubclass[] = classes
    .filter((c) => c.baseName !== null && set.has(c.baseName))
    .map((c) => ({ file: c.file, line: c.line, name: c.name, base: c.baseName!, ownFromArray: c.ownFromArray }));

  // Pass 2: writes of `fromArray` on a prototype of the set.
  const prototypeWrites: PrototypeWrite[] = [];
  for (const { file, sf } of parsed) {
    const aliases = aliasesOf(sf);
    /** `<X>.prototype` with X of the set: X's name, or null. */
    const protoOf = (e: ts.Expression | undefined): string | null => {
      if (!e) return null;
      const x = strip(e);
      const obj = ts.isPropertyAccessExpression(x) && x.name.text === 'prototype' ? x.expression
        : ts.isElementAccessExpression(x) && ts.isStringLiteralLike(x.argumentExpression) && x.argumentExpression.text === 'prototype' ? x.expression : null;
      if (!obj) return null;
      const name = named(obj, aliases);
      return name !== null && set.has(name) ? name : null;
    };
    const holdsFromArray = (e: ts.Expression | undefined): boolean =>
      !!e && ts.isObjectLiteralExpression(strip(e)) && (strip(e) as ts.ObjectLiteralExpression).properties.some((p) => isFromArrayName(p.name));
    const at = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        const o = fromArrayAccess(strip(n.left));
        const target = o ? protoOf(o) : null;
        if (target) prototypeWrites.push({ file, line: at(n), target, how: 'assignment' });
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression)) {
        const host = n.expression.expression.text, fn = n.expression.name.text;
        const target = protoOf(n.arguments[0]);
        if (target && (host === 'Object' || host === 'Reflect') && fn === 'defineProperty') {
          const key = n.arguments[1];
          if (key && ts.isStringLiteralLike(strip(key)) && (strip(key) as ts.StringLiteralLike).text === 'fromArray') prototypeWrites.push({ file, line: at(n), target, how: 'defineProperty' });
        }
        if (target && host === 'Object' && fn === 'defineProperties' && holdsFromArray(n.arguments[1])) prototypeWrites.push({ file, line: at(n), target, how: 'defineProperties' });
        if (target && host === 'Object' && fn === 'assign' && n.arguments.slice(1).some(holdsFromArray)) prototypeWrites.push({ file, line: at(n), target, how: 'assign' });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { subclasses, prototypeWrites };
}
