/**
 * A test aid: the GLSL of a small fragment shader run as it is written, on the CPU, in f64 -- enough of the language for
 * `../src/xboxPrototype/hudTextGlsl` `CRISP_FRAGMENT` (floats and vectors, component-wise arithmetic, swizzles, `if`,
 * functions of one `return`). It lets a CPU port of a shader be held to the shader's own text, with no GPU.
 */
type Vec = number[];
type Val = number | Vec;
type Scope = Map<string, Val>;
export interface GlslHost { texture(u: number, v: number): Vec; size: [number, number]; fwidth(name: string): Vec }

const AXES = 'xyzwrgba';
const axis = (c: string): number => AXES.indexOf(c) % 4;
const zip = (a: Val, b: Val, f: (x: number, y: number) => number): Val =>
  (typeof a === 'number' ? (typeof b === 'number' ? f(a, b) : b.map((y) => f(a, y))) : a.map((x, i) => f(x, typeof b === 'number' ? b : b[i]!)));
const each = (a: Val, f: (x: number) => number): Val => (typeof a === 'number' ? f(a) : a.map(f));
const flat = (args: Val[]): Vec => args.flatMap((a) => a);
const vec = (n: number) => (...args: Val[]): Vec => { const v = flat(args); return v.length === 1 ? Array(n).fill(v[0]) as Vec : v.slice(0, n); };

/** The shader's `main`, to run as often as asked: its uniforms and inputs by name, the textures it reads, and the output `result`. */
export function glslProgram(source: string, result: string): (globals: Record<string, Val>, host: GlslHost) => Vec {
  const tokens = source.replace(/\/\/.*$/gm, '').match(/\d*\.\d+|\d+\.?|[A-Za-z_]\w*|==|[^\s]/g)!;
  const functions = new Map<string, { params: string[]; at: number }>();
  let p = 0, globals: Record<string, Val> = {}, host: GlslHost;
  const peek = (): string => tokens[p]!, next = (): string => tokens[p++]!;
  const want = (t: string): void => { const got = next(); if (got !== t) throw new Error(`glslProgram: ${got} where ${t} was expected, at ${tokens.slice(p - 6, p + 4).join(' ')}`); };
  const smooth = (a: Val, b: Val, x: Val): Val => { const t = each(zip(zip(x, a, (m, n) => m - n), zip(b, a, (m, n) => m - n), (m, n) => m / n), (v) => Math.min(1, Math.max(0, v))); return each(t, (v) => v * v * (3 - 2 * v)); };
  const built: Record<string, (...a: Val[]) => Val> = {
    vec2: vec(2), vec3: vec(3), vec4: vec(4),
    min: (a, b) => zip(a!, b!, Math.min), max: (a, b) => zip(a!, b!, Math.max),
    clamp: (x, lo, hi) => zip(zip(x!, lo!, Math.max), hi!, Math.min),
    mix: (a, b, t) => zip(zip(a!, zip(1, t!, (m, n) => m - n), (m, n) => m * n), zip(b!, t!, (m, n) => m * n), (m, n) => m + n),
    smoothstep: (a, b, x) => smooth(a!, b!, x!),
    abs: (a) => each(a!, Math.abs), floor: (a) => each(a!, Math.floor), fract: (a) => each(a!, (v) => v - Math.floor(v)),
    length: (a) => Math.hypot(...(a as Vec)), dot: (a, b) => (a as Vec).reduce((n, v, i) => n + v * (b as Vec)[i]!, 0),
  };
  const primary = (scope: Scope): Val => {
    const t = next();
    let v: Val;
    if (t === '(') { v = expr(scope); want(')'); }
    else if (t === '-') return each(postfix(scope), (x) => -x);
    else if (/^[\d.]/.test(t)) v = Number(t);
    else if (peek() === '(') {
      next();
      const args: Val[] = [], first = peek();
      if (t === 'textureSize' || t === 'texture') { next(); want(','); }        // the one sampler, not a value
      while (peek() !== ')') { args.push(expr(scope)); if (peek() === ',') next(); }
      next();
      if (t === 'texture') { const [x, y] = args[0] as Vec; v = host.texture(x!, y!); }
      else if (t === 'textureSize') v = [...host.size];
      else if (t === 'fwidth') v = host.fwidth(first);
      else if (functions.has(t)) v = call(t, args);
      else if (built[t]) v = built[t](...args);
      else throw new Error(`glslProgram: no function ${t}`);
    } else { if (!scope.has(t)) throw new Error(`glslProgram: no name ${t}`); v = scope.get(t)!; }
    return v;
  };
  const postfix = (scope: Scope): Val => {
    let v = primary(scope);
    while (peek() === '.') { next(); const s = next(); v = s.length === 1 ? (v as Vec)[axis(s)]! : [...s].map((c) => (v as Vec)[axis(c)]!); }
    return v;
  };
  const product = (scope: Scope): Val => { let v = postfix(scope); while (peek() === '*' || peek() === '/') { const o = next(), w = postfix(scope); v = zip(v, w, o === '*' ? (a, b) => a * b : (a, b) => a / b); } return v; };
  const sum = (scope: Scope): Val => { let v = product(scope); while (peek() === '+' || peek() === '-') { const o = next(), w = product(scope); v = zip(v, w, o === '+' ? (a, b) => a + b : (a, b) => a - b); } return v; };
  const expr = (scope: Scope): Val => { const v = sum(scope); if (peek() !== '==') return v; next(); return Number(v === sum(scope)); };
  /** Statements to the block's `}`; true with the function's value once it returned. */
  const block = (scope: Scope): { value: Val | null } | null => {
    while (peek() !== '}') {
      const t = next();
      if (t === 'return') { const value = peek() === ';' ? null : expr(scope); return { value }; }
      if (t === 'if') {
        want('('); const on = expr(scope); want(')'); want('{');
        if (on) { const r = block(scope); if (r) return r; next(); } else { for (let depth = 1; depth;) { const s = next(); depth += s === '{' ? 1 : s === '}' ? -1 : 0; } }
        continue;
      }
      let name = t;
      if (/^(float|vec[234])$/.test(t) && peek() !== '(') name = next();
      for (;;) {
        let part = '';
        if (peek() === '.') { next(); part = next(); }
        want('=');
        const v = expr(scope);
        if (part) { const to = [...scope.get(name) as Vec]; [...part].forEach((c, i) => { to[axis(c)] = typeof v === 'number' ? v : v[i]!; }); scope.set(name, to); } else scope.set(name, v);
        if (peek() !== ',') break;
        next(); name = next();
      }
      want(';');
    }
    return null;
  };
  const call = (name: string, args: Val[]): Val => {
    const f = functions.get(name)!, back = p, scope: Scope = new Map(Object.entries(globals));
    f.params.forEach((n, i) => scope.set(n, args[i]!));
    p = f.at;
    const got = block(scope);
    p = back;
    if (got?.value == null) throw new Error(`glslProgram: ${name} returned nothing`);
    return got.value;
  };
  while (p < tokens.length) {
    if (next() === 'uniform') { while (next() !== ';'); continue; }
    const name = next(), params: string[] = [];
    want('(');
    while (peek() !== ')') { next(); params.push(next()); if (peek() === ',') next(); }
    next(); want('{');
    functions.set(name, { params, at: p });
    for (let depth = 1; depth;) { const s = next(); depth += s === '{' ? 1 : s === '}' ? -1 : 0; }
  }
  return (inputs, on) => {
    const scope: Scope = new Map(Object.entries(inputs));
    globals = inputs; host = on; p = functions.get('main')!.at;
    block(scope);
    return scope.get(result) as Vec;
  };
}
