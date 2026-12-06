import { AnalysisResult, ExprNode, StmtNode, TsGenOptions } from './types';

interface GenContext {
  options: TsGenOptions;
  analysis: AnalysisResult;
  lines: string[];
  indent: number;
  loopDepth: number;
  loopVarsStack: Array<{
    itemVar: string;
    indexVar: string;
    isFirstVar: string;
    isLastVar: string;
    lengthExpr: string;
  }>;
  mutableVars: Set<string>;
  arrayExprHints: Set<string>;
}

const VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function escapeTsString(str: string): string {
  // Prefer double-quoted strings unless single quotes avoid many escapes
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

function collectReassignedVars(stmts: StmtNode[], out: Set<string>) {
  for (const s of stmts) {
    if (s.kind === 'Set' && s.target.kind === 'Var') {
      out.add(s.target.name);
    } else if (s.kind === 'SetBlock') {
      out.add(s.target);
    } else if (s.kind === 'If') {
      for (const br of s.branches) collectReassignedVars(br.body, out);
    } else if (s.kind === 'For') {
      collectReassignedVars(s.body, out);
      collectReassignedVars(s.elseBody, out);
    }
  }
}

function scanLoopUsage(stmts: StmtNode[]): {
  usesIndex0: boolean;
  usesIndex: boolean;
  usesFirst: boolean;
  usesLast: boolean;
  usesLength: boolean;
} {
  const res = {
    usesIndex0: false,
    usesIndex: false,
    usesFirst: false,
    usesLast: false,
    usesLength: false,
  };

  const walkExpr = (e: ExprNode) => {
    if (e.kind === 'Member' && e.object.kind === 'Identifier' && e.object.name === 'loop') {
      if (e.property === 'index0') res.usesIndex0 = true;
      if (e.property === 'index') res.usesIndex = true;
      if (e.property === 'first') res.usesFirst = true;
      if (e.property === 'last') res.usesLast = true;
      if (e.property === 'length') res.usesLength = true;
      return;
    }
    switch (e.kind) {
      case 'Member':
        walkExpr(e.object);
        break;
      case 'Index':
        walkExpr(e.object);
        walkExpr(e.index);
        break;
      case 'Slice':
        walkExpr(e.object);
        if (e.start) walkExpr(e.start);
        if (e.end) walkExpr(e.end);
        if (e.step) walkExpr(e.step);
        break;
      case 'Unary':
        walkExpr(e.arg);
        break;
      case 'Binary':
        walkExpr(e.left);
        walkExpr(e.right);
        break;
      case 'Ternary':
        walkExpr(e.test);
        walkExpr(e.consequent);
        walkExpr(e.alternate);
        break;
      case 'Call':
        walkExpr(e.callee);
        e.args.forEach((a) => walkExpr(a.value));
        break;
      case 'Filter':
        walkExpr(e.expr);
        e.args.forEach((a) => walkExpr(a.value));
        break;
      case 'Test':
        walkExpr(e.expr);
        e.args.forEach((a) => walkExpr(a.value));
        break;
      case 'Array':
        e.elements.forEach(walkExpr);
        break;
      case 'Object':
        e.entries.forEach((ent) => {
          walkExpr(ent.key);
          walkExpr(ent.value);
        });
        break;
    }
  };

  // Stop at nested For loops since inner `loop` shadows outer `loop`
  const walkStmts = (list: StmtNode[]) => {
    for (const s of list) {
      if (s.kind === 'Print') walkExpr(s.expr);
      else if (s.kind === 'If') {
        for (const br of s.branches) {
          if (br.test) walkExpr(br.test);
          walkStmts(br.body);
        }
      } else if (s.kind === 'Set') {
        walkExpr(s.value);
      } else if (s.kind === 'SetBlock') {
        walkStmts(s.body);
      } else if (s.kind === 'Do') {
        walkExpr(s.expr);
      } else if (s.kind === 'For') {
        walkExpr(s.iter);
      }
    }
  };

  walkStmts(stmts);
  return res;
}

function getExprPrec(expr: ExprNode): number {
  switch (expr.kind) {
    case 'Ternary':
      return 1;
    case 'Binary': {
      if (expr.op === 'or') return 2;
      if (expr.op === 'and') return 3;
      if (['==', '!=', '<', '<=', '>', '>=', 'in', 'not in'].includes(expr.op)) return 5;
      if (expr.op === '+' || expr.op === '-' || expr.op === '~') return 6;
      if (['*', '/', '//', '%'].includes(expr.op)) return 7;
      return 6;
    }
    case 'Test':
      return 5;
    case 'Unary':
      return 8;
    default:
      return 10;
  }
}

function isKnownArrayExpr(expr: ExprNode, ctx: GenContext): boolean {
  if (expr.kind === 'Identifier') {
    if (ctx.arrayExprHints.has(expr.name)) return true;
    const arg = ctx.analysis.args.find((a) => a.name === expr.name);
    return arg?.kind === 'messages' || arg?.kind === 'tools' || arg?.kind === 'array';
  }
  if (expr.kind === 'Member' && expr.property === 'tool_calls') return true;
  if (expr.kind === 'Array') return true;
  return false;
}

function emitExpr(expr: ExprNode, ctx: GenContext, minPrec = 0): string {
  const wrap = (code: string, prec: number) => (prec < minPrec ? `(${code})` : code);

  switch (expr.kind) {
    case 'String':
      return escapeTsString(expr.value);
    case 'Number':
      return String(expr.value);
    case 'Boolean':
      return expr.value ? 'true' : 'false';
    case 'Null':
      return 'null';
    case 'Identifier':
      return expr.name;
    case 'Array':
      return `[${expr.elements.map((e) => emitExpr(e, ctx)).join(', ')}]`;
    case 'Object':
      return `{ ${expr.entries
        .map((ent) => `${emitExpr(ent.key, ctx)}: ${emitExpr(ent.value, ctx)}`)
        .join(', ')} }`;

    case 'Member': {
      if (expr.object.kind === 'Identifier' && expr.object.name === 'loop') {
        const top = ctx.loopVarsStack[ctx.loopVarsStack.length - 1];
        if (top) {
          if (expr.property === 'index0') return top.indexVar;
          if (expr.property === 'index') return wrap(`${top.indexVar} + 1`, 6);
          if (expr.property === 'first') return top.isFirstVar;
          if (expr.property === 'last') return top.isLastVar;
          if (expr.property === 'length') return top.lengthExpr;
        }
      }
      const obj = emitExpr(expr.object, ctx, 10);
      const sep = ctx.options.safeAccess && expr.object.kind === 'Index' ? '?.' : '.';
      return `${obj}${sep}${expr.property}`;
    }

    case 'Index': {
      const obj = emitExpr(expr.object, ctx, 10);
      if (expr.index.kind === 'String' && VALID_IDENT.test(expr.index.value)) {
        const sep = ctx.options.safeAccess && expr.object.kind === 'Index' ? '?.' : '.';
        return `${obj}${sep}${expr.index.value}`;
      }
      const idx = emitExpr(expr.index, ctx, 0);
      if (ctx.options.safeAccess && expr.index.kind === 'Number') {
        return `${obj}[${idx}]`;
      }
      return `${obj}[${idx}]`;
    }

    case 'Slice': {
      const obj = emitExpr(expr.object, ctx, 10);
      const start = expr.start ? emitExpr(expr.start, ctx) : '0';
      const end = expr.end ? `, ${emitExpr(expr.end, ctx)}` : '';
      return `${obj}.slice(${start}${end})`;
    }

    case 'Unary': {
      if (expr.op === 'not') {
        if (isKnownArrayExpr(expr.arg, ctx)) {
          const inner = emitExpr(expr.arg, ctx, 10);
          return wrap(`!${inner}?.length`, 8);
        }
        return wrap(`!${emitExpr(expr.arg, ctx, 8)}`, 8);
      }
      return wrap(`${expr.op}${emitExpr(expr.arg, ctx, 8)}`, 8);
    }

    case 'Binary': {
      const prec = getExprPrec(expr);
      if (expr.op === 'or') {
        const leftStr =
          expr.left.kind === 'Binary' && expr.left.op === 'and'
            ? `(${emitExpr(expr.left, ctx, 2)})`
            : emitExpr(expr.left, ctx, 2);
        const rightStr =
          expr.right.kind === 'Binary' && expr.right.op === 'and'
            ? `(${emitExpr(expr.right, ctx, 2)})`
            : emitExpr(expr.right, ctx, 2);
        return wrap(`${leftStr} || ${rightStr}`, 2);
      }
      if (expr.op === 'and') {
        return wrap(`${emitExpr(expr.left, ctx, 3)} && ${emitExpr(expr.right, ctx, 3)}`, 3);
      }
      if (expr.op === '==') {
        return wrap(`${emitExpr(expr.left, ctx, 5)} === ${emitExpr(expr.right, ctx, 5)}`, 5);
      }
      if (expr.op === '!=') {
        return wrap(`${emitExpr(expr.left, ctx, 5)} !== ${emitExpr(expr.right, ctx, 5)}`, 5);
      }
      if (expr.op === '~') {
        return wrap(`String(${emitExpr(expr.left, ctx, 0)}) + String(${emitExpr(expr.right, ctx, 0)})`, 6);
      }
      if (expr.op === '//') {
        return `Math.floor(${emitExpr(expr.left, ctx, 7)} / ${emitExpr(expr.right, ctx, 7)})`;
      }
      if (expr.op === 'in' || expr.op === 'not in') {
        const needle = emitExpr(expr.left, ctx, 0);
        const hay = emitExpr(expr.right, ctx, 10);
        const call =
          expr.right.kind === 'Object'
            ? `(${needle} in ${hay})`
            : `${hay}.includes(${needle})`;
        return expr.op === 'not in' ? `!${call}` : call;
      }
      return wrap(
        `${emitExpr(expr.left, ctx, prec)} ${expr.op} ${emitExpr(expr.right, ctx, prec + 1)}`,
        prec
      );
    }

    case 'Ternary': {
      return wrap(
        `${emitBoolTest(expr.test, ctx)} ? ${emitExpr(expr.consequent, ctx, 1)} : ${emitExpr(expr.alternate, ctx, 1)}`,
        1
      );
    }

    case 'Test': {
      const target = emitExpr(expr.expr, ctx, 5);
      if (expr.name === 'defined') {
        return wrap(`${target} ${expr.negated ? '===' : '!=='} undefined`, 5);
      }
      if (expr.name === 'undefined') {
        return wrap(`${target} ${expr.negated ? '!==' : '==='} undefined`, 5);
      }
      if (expr.name === 'none') {
        return wrap(`${target} ${expr.negated ? '!==' : '==='} null`, 5);
      }
      if (expr.name === 'string') {
        return wrap(`typeof ${target} ${expr.negated ? '!==' : '==='} "string"`, 5);
      }
      if (expr.name === 'mapping') {
        return wrap(
          `${expr.negated ? '!' : ''}(typeof ${target} === "object" && ${target} !== null && !Array.isArray(${target}))`,
          5
        );
      }
      if (expr.name === 'sequence' || expr.name === 'iterable') {
        return wrap(`${expr.negated ? '!' : ''}Array.isArray(${target})`, 5);
      }
      return wrap(`${expr.negated ? '!' : ''}(/* is ${expr.name} */ Boolean(${target}))`, 5);
    }

    case 'Filter': {
      const target = emitExpr(expr.expr, ctx, 10);
      switch (expr.name) {
        case 'tojson': {
          const indentArg = expr.args.find((a) => a.name === 'indent') ?? expr.args[0];
          if (indentArg) {
            return `JSON.stringify(${target}, null, ${emitExpr(indentArg.value, ctx)})`;
          }
          return `JSON.stringify(${target})`;
        }
        case 'trim':
          return `${target}.trim()`;
        case 'lower':
          return `${target}.toLowerCase()`;
        case 'upper':
          return `${target}.toUpperCase()`;
        case 'length':
          return `${target}.length`;
        case 'string':
          return `String(${target})`;
        case 'int':
          return `Number.parseInt(String(${target}), 10)`;
        case 'float':
          return `Number.parseFloat(String(${target}))`;
        case 'first':
          return `${target}[0]`;
        case 'last':
          return `${target}[${target}.length - 1]`;
        case 'default':
        case 'd': {
          const defVal = expr.args[0] ? emitExpr(expr.args[0].value, ctx) : '""';
          return wrap(`${target} ?? ${defVal}`, 1);
        }
        case 'join': {
          const sep = expr.args[0] ? emitExpr(expr.args[0].value, ctx) : '""';
          return `${target}.join(${sep})`;
        }
        case 'replace': {
          const a = expr.args[0] ? emitExpr(expr.args[0].value, ctx) : '""';
          const b = expr.args[1] ? emitExpr(expr.args[1].value, ctx) : '""';
          return `${target}.replaceAll(${a}, ${b})`;
        }
        default:
          return `${expr.name}(${[target, ...expr.args.map((a) => emitExpr(a.value, ctx))].join(', ')})`;
      }
    }

    case 'Call': {
      if (expr.callee.kind === 'Identifier') {
        if (expr.callee.name === 'namespace') {
          const props = expr.args
            .filter((a) => a.name)
            .map((a) => `${a.name}: ${emitExpr(a.value, ctx)}`);
          return `{ ${props.join(', ')} }`;
        }
        if (expr.callee.name === 'raise_exception') {
          const msg = expr.args[0] ? emitExpr(expr.args[0].value, ctx) : '"Template error"';
          return `(() => { throw new Error(${msg}); })()`;
        }
        if (expr.callee.name === 'range') {
          const argStr = expr.args.map((a) => emitExpr(a.value, ctx)).join(', ');
          if (expr.args.length === 1) {
            return `Array.from({ length: ${argStr} }, (_, idx) => idx)`;
          }
          return `range(${argStr})`;
        }
      }

      if (expr.callee.kind === 'Member') {
        const obj = emitExpr(expr.callee.object, ctx, 10);
        const method = expr.callee.property;
        const argsStr = expr.args.map((a) => emitExpr(a.value, ctx)).join(', ');
        if (method === 'strip') return `${obj}.trim()`;
        if (method === 'lstrip') return `${obj}.trimStart()`;
        if (method === 'rstrip') return `${obj}.trimEnd()`;
        if (method === 'startswith') return `${obj}.startsWith(${argsStr})`;
        if (method === 'endswith') return `${obj}.endsWith(${argsStr})`;
        if (method === 'lower') return `${obj}.toLowerCase()`;
        if (method === 'upper') return `${obj}.toUpperCase()`;
        if (method === 'replace') return `${obj}.replaceAll(${argsStr})`;
        if (method === 'split') return `${obj}.split(${argsStr})`;
        if (method === 'items') return `Object.entries(${obj})`;
        if (method === 'keys') return `Object.keys(${obj})`;
        if (method === 'values') return `Object.values(${obj})`;
        if (method === 'get') {
          const key = expr.args[0] ? emitExpr(expr.args[0].value, ctx) : '""';
          const def = expr.args[1] ? emitExpr(expr.args[1].value, ctx) : 'undefined';
          return `(${obj}?.[${key}] ?? ${def})`;
        }
        return `${obj}.${method}(${argsStr})`;
      }

      const callee = emitExpr(expr.callee, ctx, 10);
      return `${callee}(${expr.args.map((a) => emitExpr(a.value, ctx)).join(', ')})`;
    }
  }
}

function emitBoolTest(expr: ExprNode, ctx: GenContext): string {
  if (isKnownArrayExpr(expr, ctx)) {
    const target = emitExpr(expr, ctx, 10);
    return `${target} && ${target}.length > 0`;
  }
  return emitExpr(expr, ctx, 0);
}

function emitPrintExpr(expr: ExprNode, ctx: GenContext): string {
  // Flatten nested string `+` chains cleanly and guard optional index access
  const code = emitExpr(expr, ctx, 0);
  if (
    ctx.options.safeAccess &&
    (expr.kind === 'Index' ||
      (expr.kind === 'Member' && expr.object.kind === 'Index'))
  ) {
    return `${code} ?? ""`;
  }
  return code;
}

function pushLine(ctx: GenContext, line: string) {
  const pad = '  '.repeat(ctx.indent);
  ctx.lines.push(line ? `${pad}${line}` : '');
}

function emitAppend(ctx: GenContext, valueCode: string) {
  if (ctx.options.concatStyle === 'array') {
    pushLine(ctx, `out.push(${valueCode});`);
  } else {
    pushLine(ctx, `output += ${valueCode};`);
  }
}

function detectHelpfulComment(stmt: StmtNode, ctx: GenContext): string | null {
  if (!ctx.options.includeComments) return null;

  if (stmt.kind === 'If') {
    const firstTest = stmt.branches[0]?.test;
    if (firstTest?.kind === 'Identifier' && firstTest.name === 'tools') {
      return '// ツール定義がある場合は system メッセージに <tools> 仕様を追記する';
    }
    if (firstTest?.kind === 'Identifier' && firstTest.name === 'add_generation_prompt') {
      return '// 推論開始用プロンプト（assistant ヘッダ）を末尾に付与';
    }
    if (
      firstTest?.kind === 'Binary' &&
      firstTest.op === '==' &&
      firstTest.right.kind === 'String' &&
      firstTest.right.value === 'system'
    ) {
      return '// 先頭メッセージが system の場合はその内容を優先し、なければ既定文を使う';
    }
    if (
      firstTest?.kind === 'Test' &&
      firstTest.name === 'defined' &&
      !firstTest.negated &&
      firstTest.expr.kind === 'Member' &&
      firstTest.expr.property === 'function'
    ) {
      return '// OpenAI 形式 ({ function: { name, arguments } }) なら中身を取り出す';
    }
    if (
      firstTest?.kind === 'Binary' &&
      firstTest.op === 'or' &&
      firstTest.left.kind === 'Binary' &&
      firstTest.left.left.kind === 'Member' &&
      firstTest.left.left.object.kind === 'Identifier' &&
      firstTest.left.left.object.name === 'loop' &&
      firstTest.left.left.property === 'index0'
    ) {
      return '// 連続する tool メッセージの先頭でのみ <|im_start|>user を開く';
    }
    if (
      firstTest?.kind === 'Binary' &&
      firstTest.op === 'or' &&
      firstTest.left.kind === 'Member' &&
      firstTest.left.object.kind === 'Identifier' &&
      firstTest.left.object.name === 'loop' &&
      firstTest.left.property === 'last'
    ) {
      return '// 連続する tool メッセージの末尾でのみ <|im_end|> を閉じる';
    }
  }

  if (stmt.kind === 'For') {
    if (stmt.iter.kind === 'Identifier' && stmt.iter.name === 'messages') {
      return '// 各メッセージを role / tool_calls に応じて順番に展開する';
    }
    if (stmt.iter.kind === 'Identifier' && stmt.iter.name === 'tools') {
      return '// 各ツール定義を JSON 文字列として 1 行ずつ出力';
    }
  }

  return null;
}

function emitStmts(stmts: StmtNode[], ctx: GenContext) {
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];

    // Special clean handling: if Do / Call raise_exception inside If
    if (stmt.kind === 'Print' && stmt.expr.kind === 'Call' && stmt.expr.callee.kind === 'Identifier' && stmt.expr.callee.name === 'raise_exception') {
      const msg = stmt.expr.args[0] ? emitExpr(stmt.expr.args[0].value, ctx) : '"Template error"';
      pushLine(ctx, `throw new Error(${msg});`);
      continue;
    }

    switch (stmt.kind) {
      case 'Text': {
        if (stmt.value !== '') {
          emitAppend(ctx, escapeTsString(stmt.value));
        }
        break;
      }
      case 'Print': {
        // Group consecutive Text/Print literals? Keeping each {{ ... }} as one clear statement mirrors template structure 1:1.
        emitAppend(ctx, emitPrintExpr(stmt.expr, ctx));
        break;
      }
      case 'If': {
        const comment = detectHelpfulComment(stmt, ctx);
        if (comment) pushLine(ctx, comment);

        for (let bi = 0; bi < stmt.branches.length; bi++) {
          const br = stmt.branches[bi];
          if (bi === 0) {
            pushLine(ctx, `if (${emitBoolTest(br.test!, ctx)}) {`);
          } else if (br.test !== null) {
            pushLine(ctx, `} else if (${emitBoolTest(br.test, ctx)}) {`);
          } else {
            pushLine(ctx, `} else {`);
          }
          ctx.indent++;
          emitStmts(br.body, ctx);
          ctx.indent--;
        }
        pushLine(ctx, '}');
        break;
      }
      case 'For': {
        const comment = detectHelpfulComment(stmt, ctx);
        if (comment) pushLine(ctx, comment);

        const iterRaw = emitExpr(stmt.iter, ctx, 10);
        const iterCode =
          ctx.options.safeAccess &&
          (stmt.iter.kind === 'Identifier' || stmt.iter.kind === 'Member')
            ? `(${iterRaw} ?? [])`
            : iterRaw;

        const loopUsage = scanLoopUsage(stmt.body);
        const needsIndex =
          loopUsage.usesIndex0 ||
          loopUsage.usesIndex ||
          loopUsage.usesFirst ||
          loopUsage.usesLast ||
          loopUsage.usesLength;

        const suffix = ctx.loopDepth === 0 ? '' : String(ctx.loopDepth + 1);
        const indexVar = ctx.loopDepth === 0 ? 'i' : `i${ctx.loopDepth + 1}`;
        const isFirstVar = `isFirst${suffix}`;
        const isLastVar = `isLast${suffix}`;

        const reassigned = new Set<string>();
        collectReassignedVars(stmt.body, reassigned);

        if (needsIndex && stmt.targets.length === 1) {
          const targetVar = stmt.targets[0];
          const declKind = reassigned.has(targetVar) ? 'let' : 'const';
          const listVar = ctx.options.safeAccess && iterRaw.includes('.') ? `items${suffix}` : null;

          if (listVar) {
            pushLine(ctx, `const ${listVar} = ${iterCode};`);
            pushLine(ctx, `for (let ${indexVar} = 0; ${indexVar} < ${listVar}.length; ${indexVar}++) {`);
          } else {
            pushLine(ctx, `for (let ${indexVar} = 0; ${indexVar} < ${iterRaw}.length; ${indexVar}++) {`);
          }

          ctx.indent++;
          const arrRef = listVar ?? iterRaw;
          const typeAnnotation =
            reassigned.has(targetVar) && ctx.options.includeTypes ? ': any' : '';
          pushLine(ctx, `${declKind} ${targetVar}${typeAnnotation} = ${arrRef}[${indexVar}];`);
          if (loopUsage.usesFirst) {
            pushLine(ctx, `const ${isFirstVar} = ${indexVar} === 0;`);
          }
          if (loopUsage.usesLast) {
            pushLine(ctx, `const ${isLastVar} = ${indexVar} === ${arrRef}.length - 1;`);
          }

          ctx.loopDepth++;
          ctx.loopVarsStack.push({
            itemVar: targetVar,
            indexVar,
            isFirstVar,
            isLastVar,
            lengthExpr: `${arrRef}.length`,
          });

          if (stmt.filter) {
            pushLine(ctx, `if (!(${emitBoolTest(stmt.filter, ctx)})) continue;`);
          }

          emitStmts(stmt.body, ctx);
          ctx.loopVarsStack.pop();
          ctx.loopDepth--;
          ctx.indent--;
          pushLine(ctx, '}');
        } else {
          const targetPattern =
            stmt.targets.length === 1 ? stmt.targets[0] : `[${stmt.targets.join(', ')}]`;
          const declKind = stmt.targets.some((t) => reassigned.has(t)) ? 'let' : 'const';

          if (declKind === 'let' && stmt.targets.length === 1) {
            pushLine(ctx, `for (const _item${suffix} of ${iterCode}) {`);
            ctx.indent++;
            const typeAnnotation = ctx.options.includeTypes ? ': any' : '';
            pushLine(ctx, `let ${stmt.targets[0]}${typeAnnotation} = _item${suffix};`);
          } else {
            pushLine(ctx, `for (const ${targetPattern} of ${iterCode}) {`);
            ctx.indent++;
          }

          if (stmt.filter) {
            pushLine(ctx, `if (!(${emitBoolTest(stmt.filter, ctx)})) continue;`);
          }
          emitStmts(stmt.body, ctx);
          ctx.indent--;
          pushLine(ctx, '}');
        }
        break;
      }
      case 'Set': {
        if (stmt.target.kind === 'Var') {
          // If already bound in a loop or earlier set, reassign without redeclaring
          if (ctx.mutableVars.has(stmt.target.name)) {
            pushLine(ctx, `${stmt.target.name} = ${emitExpr(stmt.value, ctx)};`);
          } else {
            ctx.mutableVars.add(stmt.target.name);
            pushLine(ctx, `let ${stmt.target.name} = ${emitExpr(stmt.value, ctx)};`);
          }
        } else {
          pushLine(
            ctx,
            `${stmt.target.object}.${stmt.target.property} = ${emitExpr(stmt.value, ctx)};`
          );
        }
        break;
      }
      case 'SetBlock': {
        const blockVar = stmt.target;
        pushLine(ctx, `let ${blockVar} = "";`);
        pushLine(ctx, '{');
        ctx.indent++;
        const savedLines = ctx.lines;
        const blockLines: string[] = [];
        ctx.lines = blockLines;
        emitStmts(stmt.body, ctx);
        ctx.lines = savedLines;
        for (const bl of blockLines) {
          ctx.lines.push(
            bl.replace(/\boutput \+=/g, `${blockVar} +=`).replace(/\bout\.push\((.*)\);/g, `${blockVar} += $1;`)
          );
        }
        ctx.indent--;
        pushLine(ctx, '}');
        break;
      }
      case 'Macro': {
        const paramsStr = stmt.params
          .map((p) =>
            p.defaultValue
              ? `${p.name}: string = ${emitExpr(p.defaultValue, ctx)}`
              : `${p.name}: any`
          )
          .join(', ');
        pushLine(ctx, `function ${stmt.name}(${paramsStr}): string {`);
        ctx.indent++;
        pushLine(ctx, ctx.options.concatStyle === 'array' ? 'const out: string[] = [];' : 'let output = "";');
        emitStmts(stmt.body, ctx);
        pushLine(ctx, ctx.options.concatStyle === 'array' ? 'return out.join("");' : 'return output;');
        ctx.indent--;
        pushLine(ctx, '}');
        break;
      }
      case 'Do': {
        pushLine(ctx, `${emitExpr(stmt.expr, ctx)};`);
        break;
      }
    }
  }
}

function buildInterfaces(analysis: AnalysisResult): string[] {
  const lines: string[] = [];
  const hasMessages = analysis.args.some((a) => a.kind === 'messages');
  const hasTools = analysis.args.some((a) => a.kind === 'tools');

  if (hasTools) {
    lines.push('export interface ToolDefinition {');
    lines.push('  type?: "function" | string;');
    lines.push('  function?: {');
    lines.push('    name: string;');
    lines.push('    description?: string;');
    lines.push('    parameters?: Record<string, unknown>;');
    lines.push('  };');
    lines.push('  [key: string]: unknown;');
    lines.push('}');
    lines.push('');
  }

  if (hasMessages) {
    const usesToolCalls = analysis.messageFields.includes('tool_calls');
    if (usesToolCalls) {
      lines.push('export interface ToolCall {');
      if (analysis.hasToolCallFunctionWrapper) {
        lines.push('  id?: string;');
        lines.push('  type?: "function" | string;');
        lines.push('  function?: {');
        lines.push('    name: string;');
        lines.push('    arguments: Record<string, unknown> | string;');
        lines.push('  };');
      }
      lines.push('  name?: string;');
      lines.push('  arguments?: Record<string, unknown> | string;');
      lines.push('}');
      lines.push('');
    }

    lines.push('export interface ChatMessage {');
    lines.push('  role: "system" | "user" | "assistant" | "tool" | string;');
    lines.push('  content: string;');
    if (usesToolCalls) {
      lines.push('  tool_calls?: ToolCall[];');
    }
    for (const f of analysis.messageFields) {
      if (f !== 'role' && f !== 'content' && f !== 'tool_calls') {
        lines.push(`  ${f}?: unknown;`);
      }
    }
    lines.push('}');
    lines.push('');
  }

  lines.push('export interface TemplateArgs {');
  for (const arg of analysis.args) {
    const opt = arg.required ? '' : '?';
    lines.push(`  ${arg.name}${opt}: ${arg.tsType};`);
  }
  if (analysis.args.length === 0) {
    lines.push('  [key: string]: unknown;');
  }
  lines.push('}');
  lines.push('');

  return lines;
}

export function generateTypeScript(
  ast: StmtNode[],
  analysis: AnalysisResult,
  options: TsGenOptions
): string {
  const ctx: GenContext = {
    options,
    analysis,
    lines: [],
    indent: 0,
    loopDepth: 0,
    loopVarsStack: [],
    mutableVars: new Set(),
    arrayExprHints: new Set(['messages', 'tools']),
  };

  // Pre-register loop variables that get reassigned via `set` so they don't redeclare `let`
  const markLoopTargetsMutable = (list: StmtNode[]) => {
    for (const s of list) {
      if (s.kind === 'For') {
        s.targets.forEach((t) => ctx.mutableVars.add(t));
        markLoopTargetsMutable(s.body);
        markLoopTargetsMutable(s.elseBody);
      } else if (s.kind === 'If') {
        s.branches.forEach((b) => markLoopTargetsMutable(b.body));
      }
    }
  };
  markLoopTargetsMutable(ast);

  if (options.includeTypes) {
    ctx.lines.push(...buildInterfaces(analysis));
  }

  const fnName = VALID_IDENT.test(options.functionName.trim())
    ? options.functionName.trim()
    : 'jinja';

  const paramSig = options.includeTypes ? 'args: TemplateArgs' : 'args';
  const returnSig = options.includeTypes ? ': string' : '';
  pushLine(ctx, `export function ${fnName}(${paramSig})${returnSig} {`);
  ctx.indent++;

  if (analysis.args.length > 0) {
    const destructured = analysis.args.map((a) => {
      if (a.name === 'add_generation_prompt' || a.kind === 'boolean') {
        return `${a.name} = ${JSON.stringify(a.defaultValue)}`;
      }
      if (a.name === 'tools' || a.kind === 'array') {
        return `${a.name} = []`;
      }
      if (a.name === 'messages') {
        return 'messages';
      }
      if (typeof a.defaultValue === 'string') {
        return `${a.name} = ${escapeTsString(a.defaultValue)}`;
      }
      return a.name;
    });
    pushLine(ctx, `const { ${destructured.join(', ')} } = args;`);
  }

  if (options.concatStyle === 'array') {
    pushLine(ctx, 'const out: string[] = [];');
  } else {
    pushLine(ctx, 'let output = "";');
  }

  // Hoist variables assigned inside `if` branches so they remain in function scope
  const topLevelSetVars = new Set<string>();
  const collectConditionalSets = (list: StmtNode[], insideIf: boolean) => {
    for (const s of list) {
      if (s.kind === 'Set' && s.target.kind === 'Var' && insideIf) {
        topLevelSetVars.add(s.target.name);
      } else if (s.kind === 'SetBlock' && insideIf) {
        topLevelSetVars.add(s.target);
      } else if (s.kind === 'If') {
        s.branches.forEach((b) => collectConditionalSets(b.body, true));
      }
    }
  };
  collectConditionalSets(ast, false);
  for (const v of topLevelSetVars) {
    if (!ctx.mutableVars.has(v)) {
      ctx.mutableVars.add(v);
      pushLine(ctx, options.includeTypes ? `let ${v}: any;` : `let ${v};`);
    }
  }
  pushLine(ctx, '');

  emitStmts(ast, ctx);

  pushLine(ctx, '');
  pushLine(ctx, options.concatStyle === 'array' ? 'return out.join("");' : 'return output;');

  ctx.indent--;
  pushLine(ctx, '}');

  return ctx.lines.join('\n');
}
