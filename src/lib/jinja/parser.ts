import { ExprToken, TemplateChunk, lexExpression, lexTemplate } from './lexer';
import { ExprNode, JinjaSyntaxError, SetTarget, StmtNode } from './types';

class ExprParser {
  private tokens: ExprToken[];
  private pos = 0;

  constructor(tokens: ExprToken[]) {
    this.tokens = tokens;
  }

  peek(offset = 0): ExprToken {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  consume(): ExprToken {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  match(type: ExprToken['type'], value?: string): boolean {
    const tok = this.peek();
    if (tok.type !== type) return false;
    if (value !== undefined && tok.value !== value) return false;
    return true;
  }

  expect(type: ExprToken['type'], value?: string): ExprToken {
    const tok = this.peek();
    if (!this.match(type, value)) {
      throw new JinjaSyntaxError(
        `"${value ?? type}" が必要ですが "${tok.value || tok.type}" が見つかりました`,
        tok.line,
        tok.col
      );
    }
    return this.consume();
  }

  isAtEnd(): boolean {
    return this.peek().type === 'EOF';
  }

  parseExpression(): ExprNode {
    return this.parseTernary();
  }

  private parseTernary(): ExprNode {
    const expr = this.parseOr();
    if (this.match('IDENT', 'if')) {
      this.consume();
      const test = this.parseOr();
      let alternate: ExprNode = { kind: 'String', value: '' };
      if (this.match('IDENT', 'else')) {
        this.consume();
        alternate = this.parseTernary();
      }
      return { kind: 'Ternary', test, consequent: expr, alternate };
    }
    return expr;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.match('IDENT', 'or')) {
      this.consume();
      const right = this.parseAnd();
      left = { kind: 'Binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseNot();
    while (this.match('IDENT', 'and')) {
      this.consume();
      const right = this.parseNot();
      left = { kind: 'Binary', op: 'and', left, right };
    }
    return left;
  }

  private parseNot(): ExprNode {
    if (this.match('IDENT', 'not')) {
      this.consume();
      return { kind: 'Unary', op: 'not', arg: this.parseNot() };
    }
    return this.parseComparison();
  }

  private parseComparison(): ExprNode {
    let left = this.parseConcat();

    while (true) {
      if (
        this.match('OP', '==') ||
        this.match('OP', '!=') ||
        this.match('OP', '<') ||
        this.match('OP', '<=') ||
        this.match('OP', '>') ||
        this.match('OP', '>=')
      ) {
        const op = this.consume().value;
        const right = this.parseConcat();
        left = { kind: 'Binary', op, left, right };
        continue;
      }

      if (this.match('IDENT', 'in')) {
        this.consume();
        const right = this.parseConcat();
        left = { kind: 'Binary', op: 'in', left, right };
        continue;
      }

      if (this.match('IDENT', 'not') && this.peek(1).type === 'IDENT' && this.peek(1).value === 'in') {
        this.consume();
        this.consume();
        const right = this.parseConcat();
        left = { kind: 'Binary', op: 'not in', left, right };
        continue;
      }

      if (this.match('IDENT', 'is')) {
        this.consume();
        let negated = false;
        if (this.match('IDENT', 'not')) {
          this.consume();
          negated = true;
        }
        const testNameTok = this.expect('IDENT');
        let args: Array<{ name: string | null; value: ExprNode }> = [];
        if (this.match('PUNCT', '(')) {
          args = this.parseArgList();
        }
        left = { kind: 'Test', expr: left, name: testNameTok.value, negated, args };
        continue;
      }

      break;
    }

    return left;
  }

  private parseConcat(): ExprNode {
    let left = this.parseAddSub();
    while (this.match('OP', '~')) {
      this.consume();
      const right = this.parseAddSub();
      left = { kind: 'Binary', op: '~', left, right };
    }
    return left;
  }

  private parseAddSub(): ExprNode {
    let left = this.parseMulDiv();
    while (this.match('OP', '+') || this.match('OP', '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parseMulDiv(): ExprNode {
    let left = this.parseUnary();
    while (
      this.match('OP', '*') ||
      this.match('OP', '/') ||
      this.match('OP', '//') ||
      this.match('OP', '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    if (this.match('OP', '-')) {
      this.consume();
      return { kind: 'Unary', op: '-', arg: this.parseUnary() };
    }
    if (this.match('OP', '+')) {
      this.consume();
      return { kind: 'Unary', op: '+', arg: this.parseUnary() };
    }
    return this.parseFilter();
  }

  private parseFilter(): ExprNode {
    let expr = this.parsePostfix();
    while (this.match('OP', '|')) {
      this.consume();
      const nameTok = this.expect('IDENT');
      let args: Array<{ name: string | null; value: ExprNode }> = [];
      if (this.match('PUNCT', '(')) {
        args = this.parseArgList();
      }
      expr = { kind: 'Filter', expr, name: nameTok.value, args };
    }
    return expr;
  }

  private parsePostfix(): ExprNode {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match('PUNCT', '.')) {
        this.consume();
        const prop = this.expect('IDENT');
        expr = { kind: 'Member', object: expr, property: prop.value };
      } else if (this.match('PUNCT', '[')) {
        this.consume();
        // Support Python slice syntax: obj[start:end] or obj[:end] or obj[start:]
        let start: ExprNode | null = null;
        if (!this.match('PUNCT', ':')) {
          start = this.parseExpression();
        }
        if (this.match('PUNCT', ':')) {
          this.consume();
          let end: ExprNode | null = null;
          let step: ExprNode | null = null;
          if (!this.match('PUNCT', ':') && !this.match('PUNCT', ']')) {
            end = this.parseExpression();
          }
          if (this.match('PUNCT', ':')) {
            this.consume();
            if (!this.match('PUNCT', ']')) {
              step = this.parseExpression();
            }
          }
          this.expect('PUNCT', ']');
          expr = { kind: 'Slice', object: expr, start, end, step };
        } else {
          this.expect('PUNCT', ']');
          expr = { kind: 'Index', object: expr, index: start! };
        }
      } else if (this.match('PUNCT', '(')) {
        const args = this.parseArgList();
        expr = { kind: 'Call', callee: expr, args };
      } else {
        break;
      }
    }
    return expr;
  }

  private parseArgList(): Array<{ name: string | null; value: ExprNode }> {
    this.expect('PUNCT', '(');
    const args: Array<{ name: string | null; value: ExprNode }> = [];
    while (!this.match('PUNCT', ')') && !this.isAtEnd()) {
      if (
        this.peek().type === 'IDENT' &&
        this.peek(1).type === 'OP' &&
        this.peek(1).value === '='
      ) {
        const name = this.consume().value;
        this.consume(); // =
        const value = this.parseExpression();
        args.push({ name, value });
      } else {
        const value = this.parseExpression();
        args.push({ name: null, value });
      }
      if (this.match('PUNCT', ',')) {
        this.consume();
      } else {
        break;
      }
    }
    this.expect('PUNCT', ')');
    return args;
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();

    if (tok.type === 'STRING') {
      this.consume();
      // Support implicit Python string literal concatenation: 'a' 'b'
      let combined = tok.value;
      while (this.peek().type === 'STRING') {
        combined += this.consume().value;
      }
      return { kind: 'String', value: combined };
    }

    if (tok.type === 'NUMBER') {
      this.consume();
      return { kind: 'Number', value: Number(tok.value) };
    }

    if (tok.type === 'IDENT') {
      if (tok.value === 'true' || tok.value === 'True') {
        this.consume();
        return { kind: 'Boolean', value: true };
      }
      if (tok.value === 'false' || tok.value === 'False') {
        this.consume();
        return { kind: 'Boolean', value: false };
      }
      if (tok.value === 'none' || tok.value === 'None' || tok.value === 'null') {
        this.consume();
        return { kind: 'Null' };
      }
      this.consume();
      return { kind: 'Identifier', name: tok.value };
    }

    if (this.match('PUNCT', '(')) {
      this.consume();
      if (this.match('PUNCT', ')')) {
        this.consume();
        return { kind: 'Array', elements: [] };
      }
      const first = this.parseExpression();
      if (this.match('PUNCT', ',')) {
        // Tuple literal -> represented as Array
        const elements: ExprNode[] = [first];
        while (this.match('PUNCT', ',')) {
          this.consume();
          if (this.match('PUNCT', ')')) break;
          elements.push(this.parseExpression());
        }
        this.expect('PUNCT', ')');
        return { kind: 'Array', elements };
      }
      this.expect('PUNCT', ')');
      return first;
    }

    if (this.match('PUNCT', '[')) {
      this.consume();
      const elements: ExprNode[] = [];
      while (!this.match('PUNCT', ']') && !this.isAtEnd()) {
        elements.push(this.parseExpression());
        if (this.match('PUNCT', ',')) {
          this.consume();
        } else {
          break;
        }
      }
      this.expect('PUNCT', ']');
      return { kind: 'Array', elements };
    }

    if (this.match('PUNCT', '{')) {
      this.consume();
      const entries: Array<{ key: ExprNode; value: ExprNode }> = [];
      while (!this.match('PUNCT', '}') && !this.isAtEnd()) {
        const key = this.parseExpression();
        this.expect('PUNCT', ':');
        const value = this.parseExpression();
        entries.push({ key, value });
        if (this.match('PUNCT', ',')) {
          this.consume();
        } else {
          break;
        }
      }
      this.expect('PUNCT', '}');
      return { kind: 'Object', entries };
    }

    throw new JinjaSyntaxError(`式の構文エラー: "${tok.value || tok.type}"`, tok.line, tok.col);
  }
}

export function parseExpressionText(raw: string, line = 1, col = 1): ExprNode {
  const tokens = lexExpression(raw, line, col);
  const parser = new ExprParser(tokens);
  const expr = parser.parseExpression();
  if (!parser.isAtEnd()) {
    const rem = parser.peek();
    throw new JinjaSyntaxError(`予期しないトークン "${rem.value}"`, rem.line, rem.col);
  }
  return expr;
}

class TemplateParser {
  private chunks: TemplateChunk[];
  private idx = 0;

  constructor(chunks: TemplateChunk[]) {
    this.chunks = chunks;
  }

  private peek(): TemplateChunk | undefined {
    return this.chunks[this.idx];
  }

  private consume(): TemplateChunk {
    return this.chunks[this.idx++];
  }

  parseBody(stopKeywords: string[] = []): { body: StmtNode[]; stopTag: string | null; stopChunk?: Extract<TemplateChunk, { kind: 'stmt' }> } {
    const body: StmtNode[] = [];

    while (this.idx < this.chunks.length) {
      const chunk = this.peek()!;
      if (chunk.kind === 'text') {
        this.consume();
        body.push({ kind: 'Text', value: chunk.value, line: chunk.line });
        continue;
      }

      if (chunk.kind === 'expr') {
        this.consume();
        const expr = parseExpressionText(chunk.raw, chunk.line, chunk.col);
        body.push({ kind: 'Print', expr, line: chunk.line });
        continue;
      }

      if (chunk.kind === 'stmt') {
        const keyword = getStmtKeyword(chunk.raw);
        if (stopKeywords.includes(keyword)) {
          this.consume();
          return { body, stopTag: keyword, stopChunk: chunk };
        }

        if (keyword === 'if') {
          body.push(this.parseIf());
        } else if (keyword === 'for') {
          body.push(this.parseFor());
        } else if (keyword === 'set') {
          body.push(this.parseSet());
        } else if (keyword === 'macro') {
          body.push(this.parseMacro());
        } else if (keyword === 'do') {
          this.consume();
          const rest = chunk.raw.slice(2).trim();
          const expr = parseExpressionText(rest, chunk.line, chunk.col);
          body.push({ kind: 'Do', expr, line: chunk.line });
        } else {
          throw new JinjaSyntaxError(`未対応または不正なタグ "{% ${chunk.raw} %}"`, chunk.line, chunk.col);
        }
      }
    }

    if (stopKeywords.length > 0) {
      const last = this.chunks[this.chunks.length - 1];
      throw new JinjaSyntaxError(
        `閉じタグ (${stopKeywords.join(' / ')}) が見つかりません`,
        last?.line ?? 1,
        last?.col ?? 1
      );
    }

    return { body, stopTag: null };
  }

  private parseIf(): StmtNode {
    const startChunk = this.consume() as Extract<TemplateChunk, { kind: 'stmt' }>;
    const branches: Array<{ test: ExprNode | null; body: StmtNode[]; line: number }> = [];

    let currentLine = startChunk.line;
    let currentTest: ExprNode | null = parseExpressionText(
      startChunk.raw.replace(/^if\b/, '').trim(),
      startChunk.line,
      startChunk.col
    );

    while (true) {
      const res = this.parseBody(['elif', 'else', 'endif']);
      branches.push({ test: currentTest, body: res.body, line: currentLine });

      if (res.stopTag === 'elif' && res.stopChunk) {
        currentLine = res.stopChunk.line;
        currentTest = parseExpressionText(
          res.stopChunk.raw.replace(/^elif\b/, '').trim(),
          res.stopChunk.line,
          res.stopChunk.col
        );
      } else if (res.stopTag === 'else' && res.stopChunk) {
        const elseRes = this.parseBody(['endif']);
        branches.push({ test: null, body: elseRes.body, line: res.stopChunk.line });
        break;
      } else {
        break;
      }
    }

    return { kind: 'If', branches, line: startChunk.line };
  }

  private parseFor(): StmtNode {
    const startChunk = this.consume() as Extract<TemplateChunk, { kind: 'stmt' }>;
    const afterFor = startChunk.raw.replace(/^for\b/, '').trim();
    const tokens = lexExpression(afterFor, startChunk.line, startChunk.col);

    // Parse target list until 'in'
    const targets: string[] = [];
    let ti = 0;
    while (ti < tokens.length) {
      const t = tokens[ti];
      if (t.type === 'IDENT' && t.value === 'in') {
        ti++;
        break;
      }
      if (t.type === 'IDENT') {
        targets.push(t.value);
      } else if (t.type === 'PUNCT' && t.value === ',') {
        // separator
      } else {
        throw new JinjaSyntaxError(`for ループの変数指定が不正です: "${t.value}"`, t.line, t.col);
      }
      ti++;
    }

    if (targets.length === 0) {
      throw new JinjaSyntaxError('for ループの変数名が見つかりません', startChunk.line, startChunk.col);
    }

    // Parse iterable (and optional inline `if` filter)
    const restTokens = tokens.slice(ti);
    const exprParser = new ExprParser(restTokens);
    // Note: ExprParser handles ternary `x if cond else y`, so for `for x in items if cond`,
    // we split top-level `if` outside brackets if there is no matching `else`.
    const splitIdx = findTopLevelForFilterIf(restTokens);
    let iter: ExprNode;
    let filter: ExprNode | null = null;

    if (splitIdx !== -1) {
      const iterTokens = [...restTokens.slice(0, splitIdx), restTokens[restTokens.length - 1]];
      const filterTokens = restTokens.slice(splitIdx + 1);
      iter = new ExprParser(iterTokens).parseExpression();
      filter = new ExprParser(filterTokens).parseExpression();
    } else {
      iter = exprParser.parseExpression();
      if (!exprParser.isAtEnd()) {
        const rem = exprParser.peek();
        throw new JinjaSyntaxError(`for 式に予期しないトークン "${rem.value}"`, rem.line, rem.col);
      }
    }

    const res = this.parseBody(['else', 'endfor']);
    let elseBody: StmtNode[] = [];
    if (res.stopTag === 'else') {
      const elseRes = this.parseBody(['endfor']);
      elseBody = elseRes.body;
    }

    return {
      kind: 'For',
      targets,
      iter,
      filter,
      body: res.body,
      elseBody,
      line: startChunk.line,
    };
  }

  private parseSet(): StmtNode {
    const startChunk = this.consume() as Extract<TemplateChunk, { kind: 'stmt' }>;
    const afterSet = startChunk.raw.replace(/^set\b/, '').trim();
    const tokens = lexExpression(afterSet, startChunk.line, startChunk.col);

    // Check if block set: {% set x %}...{% endset %} (no '=' at top level)
    const eqIdx = tokens.findIndex((t) => t.type === 'OP' && t.value === '=');
    if (eqIdx === -1) {
      const nameTok = tokens[0];
      if (!nameTok || nameTok.type !== 'IDENT') {
        throw new JinjaSyntaxError('set タグの変数名が不正です', startChunk.line, startChunk.col);
      }
      const res = this.parseBody(['endset']);
      return { kind: 'SetBlock', target: nameTok.value, body: res.body, line: startChunk.line };
    }

    const lhsTokens = tokens.slice(0, eqIdx);
    const rhsTokens = tokens.slice(eqIdx + 1);

    let target: SetTarget;
    if (lhsTokens.length === 1 && lhsTokens[0].type === 'IDENT') {
      target = { kind: 'Var', name: lhsTokens[0].value };
    } else if (
      lhsTokens.length === 3 &&
      lhsTokens[0].type === 'IDENT' &&
      lhsTokens[1].type === 'PUNCT' &&
      lhsTokens[1].value === '.' &&
      lhsTokens[2].type === 'IDENT'
    ) {
      target = { kind: 'Member', object: lhsTokens[0].value, property: lhsTokens[2].value };
    } else {
      throw new JinjaSyntaxError('set の代入先が不正です', startChunk.line, startChunk.col);
    }

    const rhsParser = new ExprParser(rhsTokens);
    const value = rhsParser.parseExpression();
    if (!rhsParser.isAtEnd()) {
      const rem = rhsParser.peek();
      throw new JinjaSyntaxError(`set 式に予期しないトークン "${rem.value}"`, rem.line, rem.col);
    }

    return { kind: 'Set', target, value, line: startChunk.line };
  }

  private parseMacro(): StmtNode {
    const startChunk = this.consume() as Extract<TemplateChunk, { kind: 'stmt' }>;
    const afterMacro = startChunk.raw.replace(/^macro\b/, '').trim();
    const tokens = lexExpression(afterMacro, startChunk.line, startChunk.col);

    const nameTok = tokens[0];
    if (!nameTok || nameTok.type !== 'IDENT') {
      throw new JinjaSyntaxError('macro 名が不正です', startChunk.line, startChunk.col);
    }

    const params: Array<{ name: string; defaultValue: ExprNode | null }> = [];
    if (tokens[1]?.type === 'PUNCT' && tokens[1].value === '(') {
      let i = 2;
      while (i < tokens.length && !(tokens[i].type === 'PUNCT' && tokens[i].value === ')')) {
        const paramTok = tokens[i];
        if (paramTok.type !== 'IDENT') break;
        i++;
        let defaultValue: ExprNode | null = null;
        if (tokens[i]?.type === 'OP' && tokens[i].value === '=') {
          i++;
          const exprTokens: ExprToken[] = [];
          let depth = 0;
          while (i < tokens.length) {
            const cur = tokens[i];
            if (cur.type === 'PUNCT' && (cur.value === '(' || cur.value === '[' || cur.value === '{')) depth++;
            if (cur.type === 'PUNCT' && (cur.value === ')' || cur.value === ']' || cur.value === '}')) {
              if (depth === 0) break;
              depth--;
            }
            if (depth === 0 && cur.type === 'PUNCT' && cur.value === ',') break;
            exprTokens.push(cur);
            i++;
          }
          exprTokens.push({ type: 'EOF', value: '', line: paramTok.line, col: paramTok.col });
          defaultValue = new ExprParser(exprTokens).parseExpression();
        }
        params.push({ name: paramTok.value, defaultValue });
        if (tokens[i]?.type === 'PUNCT' && tokens[i].value === ',') i++;
      }
    }

    const res = this.parseBody(['endmacro']);
    return {
      kind: 'Macro',
      name: nameTok.value,
      params,
      body: res.body,
      line: startChunk.line,
    };
  }
}

function getStmtKeyword(raw: string): string {
  const m = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)/);
  return m ? m[1] : '';
}

function findTopLevelForFilterIf(tokens: ExprToken[]): number {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'PUNCT' && (t.value === '(' || t.value === '[' || t.value === '{')) {
      depth++;
    } else if (t.type === 'PUNCT' && (t.value === ')' || t.value === ']' || t.value === '}')) {
      depth--;
    } else if (depth === 0 && t.type === 'IDENT' && t.value === 'if') {
      // Check if there is a matching top-level 'else' later (which means ternary, not for-filter)
      let hasElse = false;
      let d2 = 0;
      for (let j = i + 1; j < tokens.length; j++) {
        const u = tokens[j];
        if (u.type === 'PUNCT' && (u.value === '(' || u.value === '[' || u.value === '{')) d2++;
        else if (u.type === 'PUNCT' && (u.value === ')' || u.value === ']' || u.value === '}')) d2--;
        else if (d2 === 0 && u.type === 'IDENT' && u.value === 'else') {
          hasElse = true;
          break;
        }
      }
      if (!hasElse) return i;
    }
  }
  return -1;
}

export function parseTemplate(source: string): StmtNode[] {
  const chunks = lexTemplate(source);
  const parser = new TemplateParser(chunks);
  return parser.parseBody().body;
}
