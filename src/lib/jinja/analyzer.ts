import { AnalysisResult, ExprNode, InferredArg, InferredArgKind, StmtNode } from './types';

const JINJA_BUILTINS = new Set([
  'loop',
  'namespace',
  'range',
  'dict',
  'list',
  'int',
  'float',
  'str',
  'bool',
  'len',
  'raise_exception',
  'strftime_now',
  'cycler',
  'joiner',
  'lipsum',
  'super',
  'self',
  'varargs',
  'kwargs',
  'true',
  'false',
  'none',
]);

interface VarUsage {
  iterated: boolean;
  indexed: boolean;
  memberProps: Set<string>;
  usedAsBool: boolean;
  usedAsString: boolean;
  usedAsNumber: boolean;
  called: boolean;
  paths: Set<string>;
}

function getOrCreateUsage(map: Map<string, VarUsage>, name: string): VarUsage {
  let u = map.get(name);
  if (!u) {
    u = {
      iterated: false,
      indexed: false,
      memberProps: new Set(),
      usedAsBool: false,
      usedAsString: false,
      usedAsNumber: false,
      called: false,
      paths: new Set(),
    };
    map.set(name, u);
  }
  return u;
}

function extractRootAndPath(expr: ExprNode): { root: string; path: string } | null {
  if (expr.kind === 'Identifier') {
    return { root: expr.name, path: expr.name };
  }
  if (expr.kind === 'Member') {
    const parent = extractRootAndPath(expr.object);
    if (!parent) return null;
    return { root: parent.root, path: `${parent.path}.${expr.property}` };
  }
  if (expr.kind === 'Index') {
    const parent = extractRootAndPath(expr.object);
    if (!parent) return null;
    if (expr.index.kind === 'String') {
      return { root: parent.root, path: `${parent.path}.${expr.index.value}` };
    }
    return { root: parent.root, path: `${parent.path}[]` };
  }
  return null;
}

export function analyzeTemplate(ast: StmtNode[]): AnalysisResult {
  const usages = new Map<string, VarUsage>();
  const scopeStack: Set<string>[] = [new Set()];
  const macros = new Set<string>();
  const messageFields = new Set<string>(['role', 'content']);
  const toolCallFields = new Set<string>(['name', 'arguments']);
  let hasToolCallFunctionWrapper = false;
  let hasToolsArray = false;
  let hasSystemRoleCheck = false;
  let hasToolRoleCheck = false;
  let usesAddGenerationPrompt = false;

  // Map loop variable aliases back to semantic roles (e.g. `message` in `for message in messages`)
  const aliasMap = new Map<string, string>();

  const isBound = (name: string): boolean => {
    if (JINJA_BUILTINS.has(name) || macros.has(name)) return true;
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      if (scopeStack[i].has(name)) return true;
    }
    return false;
  };

  const bindVar = (name: string) => {
    scopeStack[scopeStack.length - 1].add(name);
  };

  const visitExpr = (expr: ExprNode, context: 'bool' | 'string' | 'number' | 'any' = 'any') => {
    switch (expr.kind) {
      case 'Identifier': {
        if (expr.name === 'add_generation_prompt') usesAddGenerationPrompt = true;
        if (expr.name === 'tools') hasToolsArray = true;
        if (!isBound(expr.name)) {
          const u = getOrCreateUsage(usages, expr.name);
          if (context === 'bool') u.usedAsBool = true;
          if (context === 'string') u.usedAsString = true;
          if (context === 'number') u.usedAsNumber = true;
          u.paths.add(expr.name);
        }
        break;
      }
      case 'Member': {
        const rp = extractRootAndPath(expr);
        if (rp) {
          const resolvedRoot = aliasMap.get(rp.root) ?? rp.root;
          if (resolvedRoot === 'messages_item' || rp.root === 'messages') {
            if (expr.object.kind === 'Identifier' || expr.object.kind === 'Index') {
              messageFields.add(expr.property);
            }
          }
          if (resolvedRoot === 'tool_calls_item') {
            if (expr.property === 'function') {
              hasToolCallFunctionWrapper = true;
            } else {
              toolCallFields.add(expr.property);
            }
          }
          if (!isBound(rp.root)) {
            const u = getOrCreateUsage(usages, rp.root);
            if (expr.object.kind === 'Identifier') {
              u.memberProps.add(expr.property);
            }
            u.paths.add(rp.path);
          }
        }
        visitExpr(expr.object, 'any');
        break;
      }
      case 'Index': {
        if (expr.object.kind === 'Identifier' && !isBound(expr.object.name)) {
          const u = getOrCreateUsage(usages, expr.object.name);
          if (expr.index.kind === 'Number' || expr.index.kind === 'Binary') {
            u.indexed = true;
          }
        }
        if (expr.object.kind === 'Index' || expr.object.kind === 'Identifier') {
          const rp = extractRootAndPath(expr);
          if (rp && !isBound(rp.root)) {
            getOrCreateUsage(usages, rp.root).paths.add(rp.path);
          }
          if (rp && (rp.root === 'messages' || aliasMap.get(rp.root) === 'messages_item')) {
            if (expr.index.kind === 'String') {
              messageFields.add(expr.index.value);
            }
          }
        }
        visitExpr(expr.object, 'any');
        visitExpr(expr.index, 'any');
        break;
      }
      case 'Slice': {
        if (expr.object.kind === 'Identifier' && !isBound(expr.object.name)) {
          getOrCreateUsage(usages, expr.object.name).indexed = true;
        }
        visitExpr(expr.object, 'any');
        if (expr.start) visitExpr(expr.start, 'number');
        if (expr.end) visitExpr(expr.end, 'number');
        if (expr.step) visitExpr(expr.step, 'number');
        break;
      }
      case 'Unary': {
        visitExpr(expr.arg, expr.op === 'not' ? 'bool' : 'number');
        break;
      }
      case 'Binary': {
        if (expr.op === '==' || expr.op === '!=') {
          if (expr.right.kind === 'String') {
            if (expr.right.value === 'system') hasSystemRoleCheck = true;
            if (expr.right.value === 'tool') hasToolRoleCheck = true;
          }
          if (expr.left.kind === 'String') {
            if (expr.left.value === 'system') hasSystemRoleCheck = true;
            if (expr.left.value === 'tool') hasToolRoleCheck = true;
          }
        }
        const childCtx =
          expr.op === 'and' || expr.op === 'or'
            ? 'bool'
            : expr.op === '~'
              ? 'string'
              : expr.op === '-' || expr.op === '*' || expr.op === '/' || expr.op === '%'
                ? 'number'
                : 'any';
        visitExpr(expr.left, childCtx);
        visitExpr(expr.right, childCtx);
        break;
      }
      case 'Ternary': {
        visitExpr(expr.test, 'bool');
        visitExpr(expr.consequent, context);
        visitExpr(expr.alternate, context);
        break;
      }
      case 'Call': {
        if (expr.callee.kind === 'Identifier' && !isBound(expr.callee.name)) {
          getOrCreateUsage(usages, expr.callee.name).called = true;
        }
        visitExpr(expr.callee, 'any');
        for (const a of expr.args) visitExpr(a.value, 'any');
        break;
      }
      case 'Filter': {
        visitExpr(expr.expr, 'any');
        for (const a of expr.args) visitExpr(a.value, 'any');
        break;
      }
      case 'Test': {
        visitExpr(expr.expr, 'any');
        for (const a of expr.args) visitExpr(a.value, 'any');
        break;
      }
      case 'Array': {
        for (const el of expr.elements) visitExpr(el, 'any');
        break;
      }
      case 'Object': {
        for (const ent of expr.entries) {
          visitExpr(ent.key, 'any');
          visitExpr(ent.value, 'any');
        }
        break;
      }
    }
  };

  const visitStmts = (stmts: StmtNode[]) => {
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case 'Text':
          break;
        case 'Print':
          visitExpr(stmt.expr, 'string');
          break;
        case 'If':
          for (const br of stmt.branches) {
            if (br.test) visitExpr(br.test, 'bool');
            visitStmts(br.body);
          }
          break;
        case 'For': {
          visitExpr(stmt.iter, 'any');
          if (stmt.iter.kind === 'Identifier' && !isBound(stmt.iter.name)) {
            getOrCreateUsage(usages, stmt.iter.name).iterated = true;
          }
          if (stmt.iter.kind === 'Identifier' && stmt.iter.name === 'tools') {
            hasToolsArray = true;
          }

          scopeStack.push(new Set());
          const prevAliases = new Map<string, string>();
          for (const t of stmt.targets) {
            if (aliasMap.has(t)) prevAliases.set(t, aliasMap.get(t)!);
            bindVar(t);
          }

          if (stmt.targets.length === 1) {
            const target = stmt.targets[0];
            if (stmt.iter.kind === 'Identifier' && stmt.iter.name === 'messages') {
              aliasMap.set(target, 'messages_item');
            } else if (
              stmt.iter.kind === 'Member' &&
              stmt.iter.property === 'tool_calls'
            ) {
              aliasMap.set(target, 'tool_calls_item');
            }
          }

          if (stmt.filter) visitExpr(stmt.filter, 'bool');
          visitStmts(stmt.body);
          scopeStack.pop();

          for (const t of stmt.targets) {
            if (prevAliases.has(t)) aliasMap.set(t, prevAliases.get(t)!);
            else aliasMap.delete(t);
          }

          if (stmt.elseBody.length > 0) {
            scopeStack.push(new Set());
            visitStmts(stmt.elseBody);
            scopeStack.pop();
          }
          break;
        }
        case 'Set': {
          visitExpr(stmt.value, 'any');
          if (stmt.target.kind === 'Var') {
            // Preserve alias if e.g. `set tool_call = tool_call.function`
            if (
              stmt.value.kind === 'Member' &&
              stmt.value.object.kind === 'Identifier' &&
              aliasMap.get(stmt.value.object.name) === 'tool_calls_item' &&
              stmt.value.property === 'function'
            ) {
              hasToolCallFunctionWrapper = true;
            }
            bindVar(stmt.target.name);
          }
          break;
        }
        case 'SetBlock': {
          scopeStack.push(new Set());
          visitStmts(stmt.body);
          scopeStack.pop();
          bindVar(stmt.target);
          break;
        }
        case 'Macro': {
          macros.add(stmt.name);
          scopeStack.push(new Set());
          for (const p of stmt.params) {
            if (p.defaultValue) visitExpr(p.defaultValue, 'any');
            bindVar(p.name);
          }
          visitStmts(stmt.body);
          scopeStack.pop();
          break;
        }
        case 'Do': {
          visitExpr(stmt.expr, 'any');
          break;
        }
      }
    }
  };

  visitStmts(ast);

  // Build InferredArg entries
  const args: InferredArg[] = [];

  // Sort preferred order: messages, tools, add_generation_prompt, then alphabetical
  const priority: Record<string, number> = {
    messages: 0,
    tools: 1,
    add_generation_prompt: 2,
    bos_token: 3,
    eos_token: 4,
  };

  const sortedNames = Array.from(usages.keys()).sort((a, b) => {
    const pa = priority[a] ?? 100;
    const pb = priority[b] ?? 100;
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });

  for (const name of sortedNames) {
    const u = usages.get(name)!;
    if (u.called) continue; // skip unknown helper calls

    let kind: InferredArgKind = 'unknown';
    let tsType = 'unknown';
    let required = false;
    let defaultValue: unknown = '';
    let description = 'テンプレート内で参照される変数';

    if (name === 'messages') {
      kind = 'messages';
      tsType = 'ChatMessage[]';
      required = true;
      defaultValue = [];
      description = '会話履歴のメッセージ配列（role / content / tool_calls など）';
    } else if (name === 'tools') {
      kind = 'tools';
      tsType = 'ToolDefinition[]';
      required = false;
      defaultValue = [];
      description = 'モデルに渡す関数・ツール定義の配列（省略または空配列で通常会話）';
    } else if (name === 'add_generation_prompt') {
      kind = 'boolean';
      tsType = 'boolean';
      required = false;
      defaultValue = true;
      description = '末尾にアシスタントの発話開始タグを付与するかどうか';
    } else if (name === 'bos_token') {
      kind = 'string';
      tsType = 'string';
      required = false;
      defaultValue = '<|begin_of_text|>';
      description = '文頭トークン (BOS)';
    } else if (name === 'eos_token') {
      kind = 'string';
      tsType = 'string';
      required = false;
      defaultValue = '<|end_of_text|>';
      description = '文末トークン (EOS)';
    } else if (name === 'enable_thinking') {
      kind = 'boolean';
      tsType = 'boolean';
      required = false;
      defaultValue = true;
      description = '推論（Thinking）モードを有効にするか';
    } else if (u.iterated || u.indexed) {
      kind = 'array';
      tsType = 'unknown[]';
      required = false;
      defaultValue = [];
      description = 'ループまたはインデックスで参照される配列';
    } else if (u.memberProps.size > 0) {
      kind = 'object';
      const props = Array.from(u.memberProps)
        .map((p) => `${p}?: unknown`)
        .join('; ');
      tsType = `{ ${props} }`;
      required = false;
      defaultValue = {};
      description = `プロパティ (${Array.from(u.memberProps).join(', ')}) を持つオブジェクト`;
    } else if (u.usedAsBool && !u.usedAsString && !u.usedAsNumber) {
      kind = 'boolean';
      tsType = 'boolean';
      required = false;
      defaultValue = false;
      description = '真偽値フラグ';
    } else if (u.usedAsNumber && !u.usedAsString) {
      kind = 'number';
      tsType = 'number';
      required = false;
      defaultValue = 0;
      description = '数値パラメータ';
    } else {
      kind = 'string';
      tsType = 'string';
      required = false;
      defaultValue = '';
      description = '文字列パラメータ';
    }

    args.push({
      name,
      tsType,
      kind,
      required,
      defaultValue,
      description,
      usedPaths: Array.from(u.paths),
    });
  }

  return {
    args,
    messageFields: Array.from(messageFields),
    toolCallFields: Array.from(toolCallFields),
    hasToolCallFunctionWrapper,
    hasToolsArray,
    hasSystemRoleCheck,
    hasToolRoleCheck,
    usesAddGenerationPrompt,
  };
}
