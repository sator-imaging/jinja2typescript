import { ExprNode, StmtNode } from './types';

function isPythonTruthy(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'number') return val !== 0 && !Number.isNaN(val);
  if (typeof val === 'string') return val.length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val).length > 0;
  return Boolean(val);
}

function toJinjaString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

type Scope = Record<string, unknown>;

interface RuntimeContext {
  scopes: Scope[];
  macros: Map<
    string,
    {
      params: Array<{ name: string; defaultValue: ExprNode | null }>;
      body: StmtNode[];
    }
  >;
}

function lookupVar(name: string, ctx: RuntimeContext): unknown {
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    if (Object.prototype.hasOwnProperty.call(ctx.scopes[i], name)) {
      return ctx.scopes[i][name];
    }
  }
  return undefined;
}

function setVar(name: string, val: unknown, ctx: RuntimeContext) {
  // Update existing scope if present, otherwise current local scope
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    if (Object.prototype.hasOwnProperty.call(ctx.scopes[i], name)) {
      ctx.scopes[i][name] = val;
      return;
    }
  }
  ctx.scopes[ctx.scopes.length - 1][name] = val;
}

function evalFilter(
  name: string,
  val: unknown,
  args: Array<{ name: string | null; value: unknown }>
): unknown {
  switch (name) {
    case 'tojson': {
      const indentArg = args.find((a) => a.name === 'indent')?.value ?? args[0]?.value;
      const indent = typeof indentArg === 'number' ? indentArg : undefined;
      return JSON.stringify(val, null, indent);
    }
    case 'trim':
      return String(val ?? '').trim();
    case 'lower':
      return String(val ?? '').toLowerCase();
    case 'upper':
      return String(val ?? '').toUpperCase();
    case 'length':
      if (Array.isArray(val) || typeof val === 'string') return val.length;
      if (val && typeof val === 'object') return Object.keys(val).length;
      return 0;
    case 'string':
      return toJinjaString(val);
    case 'int':
      return Number.parseInt(String(val ?? 0), 10) || 0;
    case 'float':
      return Number.parseFloat(String(val ?? 0)) || 0;
    case 'first':
      return Array.isArray(val) ? val[0] : typeof val === 'string' ? val[0] : undefined;
    case 'last':
      return Array.isArray(val)
        ? val[val.length - 1]
        : typeof val === 'string'
          ? val[val.length - 1]
          : undefined;
    case 'default':
    case 'd': {
      const def = args[0]?.value ?? '';
      const checkBool = Boolean(args[1]?.value);
      if (checkBool) return isPythonTruthy(val) ? val : def;
      return val === undefined ? def : val;
    }
    case 'join': {
      const sep = String(args[0]?.value ?? '');
      return Array.isArray(val) ? val.map((v) => toJinjaString(v)).join(sep) : '';
    }
    case 'replace': {
      const oldS = String(args[0]?.value ?? '');
      const newS = String(args[1]?.value ?? '');
      return String(val ?? '').split(oldS).join(newS);
    }
    case 'list':
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') return val.split('');
      if (val && typeof val === 'object') return Object.keys(val);
      return [];
    default:
      return val;
  }
}

function evalTest(name: string, val: unknown, negated: boolean): boolean {
  let result = false;
  switch (name) {
    case 'defined':
      result = val !== undefined;
      break;
    case 'undefined':
      result = val === undefined;
      break;
    case 'none':
      result = val === null;
      break;
    case 'string':
      result = typeof val === 'string';
      break;
    case 'number':
      result = typeof val === 'number';
      break;
    case 'mapping':
      result = typeof val === 'object' && val !== null && !Array.isArray(val);
      break;
    case 'sequence':
    case 'iterable':
      result = Array.isArray(val) || typeof val === 'string';
      break;
    case 'true':
      result = val === true;
      break;
    case 'false':
      result = val === false;
      break;
    case 'odd':
      result = typeof val === 'number' && val % 2 !== 0;
      break;
    case 'even':
      result = typeof val === 'number' && val % 2 === 0;
      break;
    default:
      result = Boolean(val);
  }
  return negated ? !result : result;
}

function evalExpr(expr: ExprNode, ctx: RuntimeContext): unknown {
  switch (expr.kind) {
    case 'String':
      return expr.value;
    case 'Number':
      return expr.value;
    case 'Boolean':
      return expr.value;
    case 'Null':
      return null;
    case 'Identifier':
      return lookupVar(expr.name, ctx);
    case 'Array':
      return expr.elements.map((e) => evalExpr(e, ctx));
    case 'Object': {
      const obj: Record<string, unknown> = {};
      for (const ent of expr.entries) {
        const k = String(evalExpr(ent.key, ctx));
        obj[k] = evalExpr(ent.value, ctx);
      }
      return obj;
    }
    case 'Member': {
      const obj = evalExpr(expr.object, ctx);
      if (obj === null || obj === undefined) return undefined;
      return (obj as Record<string, unknown>)[expr.property];
    }
    case 'Index': {
      const obj = evalExpr(expr.object, ctx);
      const idx = evalExpr(expr.index, ctx);
      if (obj === null || obj === undefined) return undefined;
      if (Array.isArray(obj) && typeof idx === 'number') {
        const norm = idx < 0 ? obj.length + idx : idx;
        return obj[norm];
      }
      if (typeof obj === 'string' && typeof idx === 'number') {
        const norm = idx < 0 ? obj.length + idx : idx;
        return obj[norm];
      }
      return (obj as Record<string, unknown>)[String(idx)];
    }
    case 'Slice': {
      const obj = evalExpr(expr.object, ctx);
      if (!Array.isArray(obj) && typeof obj !== 'string') return [];
      const len = obj.length;
      let start = expr.start ? Number(evalExpr(expr.start, ctx)) : 0;
      let end = expr.end ? Number(evalExpr(expr.end, ctx)) : len;
      if (start < 0) start = Math.max(0, len + start);
      if (end < 0) end = Math.max(0, len + end);
      return obj.slice(start, end);
    }
    case 'Unary': {
      const v = evalExpr(expr.arg, ctx);
      if (expr.op === 'not') return !isPythonTruthy(v);
      if (expr.op === '-') return -Number(v);
      return +Number(v);
    }
    case 'Binary': {
      if (expr.op === 'or') {
        const l = evalExpr(expr.left, ctx);
        return isPythonTruthy(l) ? l : evalExpr(expr.right, ctx);
      }
      if (expr.op === 'and') {
        const l = evalExpr(expr.left, ctx);
        return isPythonTruthy(l) ? evalExpr(expr.right, ctx) : l;
      }
      const l = evalExpr(expr.left, ctx);
      const r = evalExpr(expr.right, ctx);
      switch (expr.op) {
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        case '<':
          return (l as number) < (r as number);
        case '<=':
          return (l as number) <= (r as number);
        case '>':
          return (l as number) > (r as number);
        case '>=':
          return (l as number) >= (r as number);
        case '~':
          return toJinjaString(l) + toJinjaString(r);
        case '+':
          if (typeof l === 'number' && typeof r === 'number') return l + r;
          if (Array.isArray(l) && Array.isArray(r)) return [...l, ...r];
          return toJinjaString(l) + toJinjaString(r);
        case '-':
          return Number(l) - Number(r);
        case '*':
          if (typeof l === 'string' && typeof r === 'number') return l.repeat(Math.max(0, r));
          return Number(l) * Number(r);
        case '/':
          return Number(l) / Number(r);
        case '//':
          return Math.floor(Number(l) / Number(r));
        case '%':
          return Number(l) % Number(r);
        case 'in':
          if (Array.isArray(r)) return r.includes(l);
          if (typeof r === 'string') return r.includes(String(l));
          if (r && typeof r === 'object') return Object.prototype.hasOwnProperty.call(r, String(l));
          return false;
        case 'not in':
          if (Array.isArray(r)) return !r.includes(l);
          if (typeof r === 'string') return !r.includes(String(l));
          if (r && typeof r === 'object') return !Object.prototype.hasOwnProperty.call(r, String(l));
          return true;
        default:
          return undefined;
      }
    }
    case 'Ternary': {
      return isPythonTruthy(evalExpr(expr.test, ctx))
        ? evalExpr(expr.consequent, ctx)
        : evalExpr(expr.alternate, ctx);
    }
    case 'Filter': {
      const val = evalExpr(expr.expr, ctx);
      const args = expr.args.map((a) => ({ name: a.name, value: evalExpr(a.value, ctx) }));
      return evalFilter(expr.name, val, args);
    }
    case 'Test': {
      const val = evalExpr(expr.expr, ctx);
      return evalTest(expr.name, val, expr.negated);
    }
    case 'Call': {
      const args = expr.args.map((a) => ({ name: a.name, value: evalExpr(a.value, ctx) }));

      if (expr.callee.kind === 'Identifier') {
        const fnName = expr.callee.name;
        if (fnName === 'namespace') {
          const ns: Record<string, unknown> = {};
          for (const a of args) {
            if (a.name) ns[a.name] = a.value;
          }
          return ns;
        }
        if (fnName === 'raise_exception') {
          throw new Error(String(args[0]?.value ?? 'Template raised an exception'));
        }
        if (fnName === 'range') {
          const nums = args.map((a) => Number(a.value));
          const start = nums.length >= 2 ? nums[0] : 0;
          const stop = nums.length >= 2 ? nums[1] : nums[0] ?? 0;
          const step = nums.length >= 3 ? nums[2] : 1;
          const res: number[] = [];
          if (step > 0) for (let k = start; k < stop; k += step) res.push(k);
          else if (step < 0) for (let k = start; k > stop; k += step) res.push(k);
          return res;
        }
        if (fnName === 'strftime_now') {
          const now = new Date();
          return now.toISOString().slice(0, 10);
        }
        if (fnName === 'len') {
          const v = args[0]?.value;
          if (Array.isArray(v) || typeof v === 'string') return v.length;
          if (v && typeof v === 'object') return Object.keys(v).length;
          return 0;
        }
        const macro = ctx.macros.get(fnName);
        if (macro) {
          const localScope: Scope = {};
          macro.params.forEach((p, idx) => {
            const kw = args.find((a) => a.name === p.name);
            const pos = args[idx]?.name === null ? args[idx] : undefined;
            if (kw) localScope[p.name] = kw.value;
            else if (pos) localScope[p.name] = pos.value;
            else if (p.defaultValue) localScope[p.name] = evalExpr(p.defaultValue, ctx);
            else localScope[p.name] = undefined;
          });
          ctx.scopes.push(localScope);
          const rendered = evalStmts(macro.body, ctx);
          ctx.scopes.pop();
          return rendered;
        }
      }

      if (expr.callee.kind === 'Member') {
        const target = evalExpr(expr.callee.object, ctx);
        const method = expr.callee.property;
        if (typeof target === 'string') {
          if (method === 'strip') return target.trim();
          if (method === 'lstrip') return target.trimStart();
          if (method === 'rstrip') return target.trimEnd();
          if (method === 'startswith') return target.startsWith(String(args[0]?.value ?? ''));
          if (method === 'endswith') return target.endsWith(String(args[0]?.value ?? ''));
          if (method === 'lower') return target.toLowerCase();
          if (method === 'upper') return target.toUpperCase();
          if (method === 'replace')
            return target.split(String(args[0]?.value ?? '')).join(String(args[1]?.value ?? ''));
          if (method === 'split')
            return args[0] ? target.split(String(args[0].value)) : target.trim().split(/\s+/);
        }
        if (target && typeof target === 'object' && !Array.isArray(target)) {
          const dict = target as Record<string, unknown>;
          if (method === 'items') return Object.entries(dict);
          if (method === 'keys') return Object.keys(dict);
          if (method === 'values') return Object.values(dict);
          if (method === 'get') {
            const k = String(args[0]?.value ?? '');
            return Object.prototype.hasOwnProperty.call(dict, k) ? dict[k] : args[1]?.value;
          }
        }
      }

      return undefined;
    }
  }
}

function evalStmts(stmts: StmtNode[], ctx: RuntimeContext): string {
  let out = '';

  for (const stmt of stmts) {
    switch (stmt.kind) {
      case 'Text':
        out += stmt.value;
        break;
      case 'Print':
        out += toJinjaString(evalExpr(stmt.expr, ctx));
        break;
      case 'If': {
        for (const br of stmt.branches) {
          if (br.test === null || isPythonTruthy(evalExpr(br.test, ctx))) {
            out += evalStmts(br.body, ctx);
            break;
          }
        }
        break;
      }
      case 'For': {
        const rawIter = evalExpr(stmt.iter, ctx);
        let items: unknown[] = [];
        if (Array.isArray(rawIter)) {
          items = rawIter;
        } else if (rawIter && typeof rawIter === 'object') {
          items = Object.keys(rawIter);
        } else if (typeof rawIter === 'string') {
          items = rawIter.split('');
        }

        // Apply optional inline `if` filter before computing loop metadata
        const filtered: unknown[] = [];
        if (stmt.filter) {
          for (const item of items) {
            const filterScope: Scope = {};
            if (stmt.targets.length === 1) {
              filterScope[stmt.targets[0]] = item;
            } else if (Array.isArray(item)) {
              stmt.targets.forEach((t, idx) => {
                filterScope[t] = item[idx];
              });
            }
            ctx.scopes.push(filterScope);
            const pass = isPythonTruthy(evalExpr(stmt.filter, ctx));
            ctx.scopes.pop();
            if (pass) filtered.push(item);
          }
        } else {
          filtered.push(...items);
        }

        if (filtered.length === 0) {
          out += evalStmts(stmt.elseBody, ctx);
          break;
        }

        for (let idx = 0; idx < filtered.length; idx++) {
          const item = filtered[idx];
          const loopScope: Scope = {
            loop: {
              index0: idx,
              index: idx + 1,
              first: idx === 0,
              last: idx === filtered.length - 1,
              length: filtered.length,
              revindex: filtered.length - idx,
              revindex0: filtered.length - idx - 1,
            },
          };
          if (stmt.targets.length === 1) {
            loopScope[stmt.targets[0]] = item;
          } else if (Array.isArray(item)) {
            stmt.targets.forEach((t, ti) => {
              loopScope[t] = item[ti];
            });
          }
          ctx.scopes.push(loopScope);
          out += evalStmts(stmt.body, ctx);
          ctx.scopes.pop();
        }
        break;
      }
      case 'Set': {
        const val = evalExpr(stmt.value, ctx);
        if (stmt.target.kind === 'Var') {
          setVar(stmt.target.name, val, ctx);
        } else {
          const obj = lookupVar(stmt.target.object, ctx);
          if (obj && typeof obj === 'object') {
            (obj as Record<string, unknown>)[stmt.target.property] = val;
          }
        }
        break;
      }
      case 'SetBlock': {
        ctx.scopes.push({});
        const rendered = evalStmts(stmt.body, ctx);
        ctx.scopes.pop();
        setVar(stmt.target, rendered, ctx);
        break;
      }
      case 'Macro': {
        ctx.macros.set(stmt.name, { params: stmt.params, body: stmt.body });
        break;
      }
      case 'Do': {
        evalExpr(stmt.expr, ctx);
        break;
      }
    }
  }

  return out;
}

export function evaluateTemplate(ast: StmtNode[], args: Record<string, unknown>): string {
  const ctx: RuntimeContext = {
    scopes: [{ ...args }],
    macros: new Map(),
  };
  return evalStmts(ast, ctx);
}
