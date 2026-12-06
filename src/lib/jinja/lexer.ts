import { JinjaSyntaxError } from './types';

export type TemplateChunk =
  | { kind: 'text'; value: string; line: number; col: number }
  | {
      kind: 'expr';
      raw: string;
      trimLeft: boolean;
      trimRight: boolean;
      line: number;
      col: number;
    }
  | {
      kind: 'stmt';
      raw: string;
      trimLeft: boolean;
      trimRight: boolean;
      line: number;
      col: number;
    }
  | {
      kind: 'comment';
      trimLeft: boolean;
      trimRight: boolean;
      line: number;
      col: number;
    };

export type ExprTokenType =
  | 'IDENT'
  | 'STRING'
  | 'NUMBER'
  | 'OP'
  | 'PUNCT'
  | 'EOF';

export interface ExprToken {
  type: ExprTokenType;
  value: string;
  line: number;
  col: number;
}

function advancePos(str: string, start: number, end: number, state: { line: number; col: number }) {
  for (let i = start; i < end; i++) {
    if (str[i] === '\n') {
      state.line++;
      state.col = 1;
    } else {
      state.col++;
    }
  }
}

/**
 * Finds the closing delimiter ('}}' or '%}' or '#}') while properly ignoring
 * delimiters that appear inside quoted string literals.
 */
function findTagEnd(src: string, from: number, closeChars: string, line: number, col: number): number {
  let i = from;
  let quote: string | null = null;
  while (i < src.length) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      i++;
      continue;
    }
    if (src.startsWith(closeChars, i)) {
      return i;
    }
    i++;
  }
  throw new JinjaSyntaxError(`閉じタグ "${closeChars}" が見つかりません`, line, col);
}

export function lexTemplate(source: string): TemplateChunk[] {
  const chunks: TemplateChunk[] = [];
  const pos = { line: 1, col: 1 };
  let i = 0;

  while (i < source.length) {
    // Search for next '{{', '{%', or '{#'
    let nextTag = -1;
    let tagType: '{{' | '{%' | '{#' | null = null;

    for (let k = i; k < source.length - 1; k++) {
      if (source[k] === '{') {
        const next = source[k + 1];
        if (next === '{' || next === '%' || next === '#') {
          nextTag = k;
          tagType = (source[k] + next) as '{{' | '{%' | '{#';
          break;
        }
      }
    }

    if (nextTag === -1 || !tagType) {
      if (i < source.length) {
        chunks.push({
          kind: 'text',
          value: source.slice(i),
          line: pos.line,
          col: pos.col,
        });
      }
      break;
    }

    if (nextTag > i) {
      chunks.push({
        kind: 'text',
        value: source.slice(i, nextTag),
        line: pos.line,
        col: pos.col,
      });
      advancePos(source, i, nextTag, pos);
    }

    const tagStartLine = pos.line;
    const tagStartCol = pos.col;
    const closeDelimiter = tagType === '{{' ? '}}' : tagType === '{%' ? '%}' : '#}';
    const bodyStart = nextTag + 2;

    let trimLeft = false;
    let innerStart = bodyStart;
    if (source[innerStart] === '-' || source[innerStart] === '+') {
      trimLeft = source[innerStart] === '-';
      innerStart++;
    }

    const endIdx =
      tagType === '{#'
        ? source.indexOf('#}', innerStart)
        : findTagEnd(source, innerStart, closeDelimiter, tagStartLine, tagStartCol);

    if (endIdx === -1) {
      throw new JinjaSyntaxError(`閉じタグ "${closeDelimiter}" が見つかりません`, tagStartLine, tagStartCol);
    }

    let trimRight = false;
    let innerEnd = endIdx;
    if (innerEnd > innerStart && (source[innerEnd - 1] === '-' || source[innerEnd - 1] === '+')) {
      trimRight = source[innerEnd - 1] === '-';
      innerEnd--;
    }

    const rawBody = source.slice(innerStart, innerEnd).trim();
    const afterTag = endIdx + 2;
    advancePos(source, nextTag, afterTag, pos);
    i = afterTag;

    if (tagType === '{{') {
      chunks.push({
        kind: 'expr',
        raw: rawBody,
        trimLeft,
        trimRight,
        line: tagStartLine,
        col: tagStartCol,
      });
    } else if (tagType === '{%') {
      chunks.push({
        kind: 'stmt',
        raw: rawBody,
        trimLeft,
        trimRight,
        line: tagStartLine,
        col: tagStartCol,
      });
    } else {
      chunks.push({
        kind: 'comment',
        trimLeft,
        trimRight,
        line: tagStartLine,
        col: tagStartCol,
      });
    }
  }

  // Apply Jinja 2 whitespace trimming rules across adjacent text chunks
  for (let idx = 0; idx < chunks.length; idx++) {
    const c = chunks[idx];
    if (c.kind !== 'text') {
      if (c.trimLeft && idx > 0 && chunks[idx - 1].kind === 'text') {
        const prev = chunks[idx - 1] as Extract<TemplateChunk, { kind: 'text' }>;
        prev.value = prev.value.replace(/[ \t\r\n]+$/, '');
      }
      if (c.trimRight && idx + 1 < chunks.length && chunks[idx + 1].kind === 'text') {
        const next = chunks[idx + 1] as Extract<TemplateChunk, { kind: 'text' }>;
        next.value = next.value.replace(/^[ \t\r\n]+/, '');
      }
    }
  }

  return chunks.filter((c) => {
    if (c.kind === 'comment') return false;
    if (c.kind === 'text' && c.value === '') return false;
    return true;
  });
}

const TWO_CHAR_OPS = new Set(['==', '!=', '<=', '>=', '//', '**']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '=', '~', '|']);
const PUNCT_CHARS = new Set(['(', ')', '[', ']', '{', '}', '.', ',', ':']);

function decodeEscape(ch: string): string {
  switch (ch) {
    case 'n':
      return '\n';
    case 'r':
      return '\r';
    case 't':
      return '\t';
    case 'b':
      return '\b';
    case 'f':
      return '\f';
    case '\\':
      return '\\';
    case '\'':
      return '\'';
    case '"':
      return '"';
    default:
      return ch;
  }
}

export function lexExpression(input: string, baseLine = 1, baseCol = 1): ExprToken[] {
  const tokens: ExprToken[] = [];
  let i = 0;
  let line = baseLine;
  let col = baseCol;

  const step = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (input[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      step();
      continue;
    }

    const tokLine = line;
    const tokCol = col;

    // String literal (including optional r/b/u prefix)
    if (
      (ch === '\'' || ch === '"') ||
      ((ch === 'r' || ch === 'R') && (input[i + 1] === '\'' || input[i + 1] === '"'))
    ) {
      const isRaw = ch === 'r' || ch === 'R';
      if (isRaw) step();
      const quote = input[i];
      step();
      let strVal = '';
      let closed = false;
      while (i < input.length) {
        const cur = input[i];
        if (!isRaw && cur === '\\' && i + 1 < input.length) {
          step();
          const esc = input[i];
          if (esc === 'x' && i + 2 < input.length) {
            const hex = input.slice(i + 1, i + 3);
            if (/^[0-9a-fA-F]{2}$/.test(hex)) {
              strVal += String.fromCharCode(parseInt(hex, 16));
              step(3);
              continue;
            }
          }
          strVal += decodeEscape(esc);
          step();
          continue;
        }
        if (cur === quote) {
          step();
          closed = true;
          break;
        }
        strVal += cur;
        step();
      }
      if (!closed) {
        throw new JinjaSyntaxError('文字列リテラルが閉じられていません', tokLine, tokCol);
      }
      tokens.push({ type: 'STRING', value: strVal, line: tokLine, col: tokCol });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      let numStr = '';
      while (i < input.length && /[0-9._]/.test(input[i])) {
        if (input[i] === '.' && !/[0-9]/.test(input[i + 1] ?? '')) break;
        numStr += input[i];
        step();
      }
      tokens.push({ type: 'NUMBER', value: numStr.replace(/_/g, ''), line: tokLine, col: tokCol });
      continue;
    }

    // Identifier / Keyword
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i])) {
        ident += input[i];
        step();
      }
      tokens.push({ type: 'IDENT', value: ident, line: tokLine, col: tokCol });
      continue;
    }

    // Two-character operators
    const two = input.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: 'OP', value: two, line: tokLine, col: tokCol });
      step(2);
      continue;
    }

    // Single-character operators
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: 'OP', value: ch, line: tokLine, col: tokCol });
      step();
      continue;
    }

    // Punctuation
    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ type: 'PUNCT', value: ch, line: tokLine, col: tokCol });
      step();
      continue;
    }

    throw new JinjaSyntaxError(`予期しない文字 "${ch}"`, tokLine, tokCol);
  }

  tokens.push({ type: 'EOF', value: '', line, col });
  return tokens;
}
