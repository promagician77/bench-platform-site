// A small, safe formula language for derived metrics and validation rules.
// No eval: text is parsed into a tree and only arithmetic, comparisons, and/or,
// abs/min/max and metric keys are allowed. Admins can write rules such as
//   trade_pct + non_trade_pct = 100
//   writeoff_usd <= total_deductions_usd
// A missing input makes the result null, so a rule is only checked once its
// inputs are filled in.

const FUNCS = { abs: 1, min: 2, max: 2 };

function tokenize(src) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([a-z_][a-z0-9_]*)|(<=|>=|!=|==|=|<|>|\+|-|\*|\/|\(|\)|,))/iy;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`unexpected "${src.slice(i).trim().slice(0, 12)}"`);
    if (m[1] !== undefined) out.push({ t: 'num', v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ t: 'id', v: m[2].toLowerCase() });
    else out.push({ t: 'op', v: m[3] === '=' ? '==' : m[3] });
    i = re.lastIndex;
  }
  return out;
}

export function parse(src) {
  if (typeof src !== 'string' || src.length > 300) throw new Error('formula too long');
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (v) => {
    const t = toks[p];
    if (!t || (v && t.v !== v)) throw new Error(v ? `expected "${v}"` : 'unexpected end');
    p++;
    return t;
  };
  const isOp = (...vs) => peek() && peek().t === 'op' && vs.includes(peek().v);

  function orExpr() {
    let l = andExpr();
    while (peek() && peek().t === 'id' && peek().v === 'or') { p++; l = { k: 'or', l, r: andExpr() }; }
    return l;
  }
  function andExpr() {
    let l = cmp();
    while (peek() && peek().t === 'id' && peek().v === 'and') { p++; l = { k: 'and', l, r: cmp() }; }
    return l;
  }
  function cmp() {
    const l = add();
    if (isOp('<', '<=', '>', '>=', '==', '!=')) { const op = eat().v; return { k: 'cmp', op, l, r: add() }; }
    return l;
  }
  function add() {
    let l = mul();
    while (isOp('+', '-')) { const op = eat().v; l = { k: 'bin', op, l, r: mul() }; }
    return l;
  }
  function mul() {
    let l = unary();
    while (isOp('*', '/')) { const op = eat().v; l = { k: 'bin', op, l, r: unary() }; }
    return l;
  }
  function unary() {
    if (isOp('-')) { eat(); return { k: 'neg', e: unary() }; }
    return atom();
  }
  function atom() {
    const t = peek();
    if (!t) throw new Error('unexpected end');
    if (t.t === 'num') { p++; return { k: 'num', v: t.v }; }
    if (t.t === 'id') {
      p++;
      if (isOp('(')) {
        if (!(t.v in FUNCS)) throw new Error(`unknown function "${t.v}"`);
        eat('(');
        const args = [orExpr()];
        while (isOp(',')) { eat(','); args.push(orExpr()); }
        eat(')');
        if (args.length !== FUNCS[t.v]) throw new Error(`${t.v} takes ${FUNCS[t.v]} value(s)`);
        return { k: 'fn', f: t.v, args };
      }
      if (t.v === 'and' || t.v === 'or') throw new Error(`unexpected "${t.v}"`);
      return { k: 'ref', v: t.v };
    }
    if (isOp('(')) { eat('('); const e = orExpr(); eat(')'); return e; }
    throw new Error(`unexpected "${t.v}"`);
  }
  const tree = orExpr();
  if (p < toks.length) throw new Error(`unexpected "${toks[p].v}"`);
  return tree;
}

export function refs(tree, out = new Set()) {
  if (!tree) return out;
  if (tree.k === 'ref') out.add(tree.v);
  for (const c of [tree.l, tree.r, tree.e, ...(tree.args || [])]) if (c) refs(c, out);
  return out;
}

// Comparisons allow a small tolerance so 33.3 + 66.7 = 100 passes.
const TOL = 0.5;
export function evaluate(tree, values) {
  switch (tree.k) {
    case 'num': return tree.v;
    case 'ref': { const v = values[tree.v]; return typeof v === 'number' && Number.isFinite(v) ? v : null; }
    case 'neg': { const v = evaluate(tree.e, values); return v === null ? null : -v; }
    case 'bin': {
      const a = evaluate(tree.l, values), b = evaluate(tree.r, values);
      if (a === null || b === null) return null;
      if (tree.op === '+') return a + b;
      if (tree.op === '-') return a - b;
      if (tree.op === '*') return a * b;
      return b === 0 ? null : a / b;
    }
    case 'fn': {
      const xs = tree.args.map((x) => evaluate(x, values));
      if (xs.some((x) => x === null)) return null;
      return tree.f === 'abs' ? Math.abs(xs[0]) : tree.f === 'min' ? Math.min(...xs) : Math.max(...xs);
    }
    case 'cmp': {
      const a = evaluate(tree.l, values), b = evaluate(tree.r, values);
      if (a === null || b === null) return null;
      switch (tree.op) {
        case '<': return a < b;
        case '<=': return a <= b + 1e-9;
        case '>': return a > b;
        case '>=': return a >= b - 1e-9;
        case '==': return Math.abs(a - b) <= TOL;
        default: return Math.abs(a - b) > TOL;
      }
    }
    case 'and': { const a = evaluate(tree.l, values), b = evaluate(tree.r, values); return a === null || b === null ? null : !!(a && b); }
    case 'or': { const a = evaluate(tree.l, values), b = evaluate(tree.r, values); return a === null || b === null ? null : !!(a || b); }
    default: return null;
  }
}
