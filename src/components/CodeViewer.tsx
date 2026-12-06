import React, { useMemo } from 'react';

interface TokenSpan {
  text: string;
  kind: 'plain' | 'keyword' | 'type' | 'string' | 'comment' | 'number' | 'punct';
}

const TS_KEYWORDS = new Set([
  'export',
  'interface',
  'function',
  'const',
  'let',
  'var',
  'if',
  'else',
  'for',
  'of',
  'in',
  'return',
  'throw',
  'new',
  'typeof',
  'true',
  'false',
  'null',
  'undefined',
  'continue',
  'break',
]);

const TS_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'unknown',
  'any',
  'void',
  'Record',
  'Error',
  'JSON',
  'String',
  'Number',
  'Array',
  'Object',
  'Math',
  'ChatMessage',
  'ToolCall',
  'ToolDefinition',
  'TemplateArgs',
]);

function tokenizeTsLine(line: string): TokenSpan[] {
  const spans: TokenSpan[] = [];
  let i = 0;

  while (i < line.length) {
    // Line comment
    if (line[i] === '/' && line[i + 1] === '/') {
      spans.push({ text: line.slice(i), kind: 'comment' });
      break;
    }

    // String literal
    if (line[i] === '"' || line[i] === '\'') {
      const q = line[i];
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === q) {
          j++;
          break;
        }
        j++;
      }
      spans.push({ text: line.slice(i, j), kind: 'string' });
      i = j;
      continue;
    }

    // Number
    if (/[0-9]/.test(line[i]) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i;
      while (j < line.length && /[0-9.]/.test(line[j])) j++;
      spans.push({ text: line.slice(i, j), kind: 'number' });
      i = j;
      continue;
    }

    // Identifier / keyword / type
    if (/[A-Za-z_$]/.test(line[i])) {
      let j = i;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (TS_KEYWORDS.has(word)) {
        spans.push({ text: word, kind: 'keyword' });
      } else if (TS_TYPES.has(word)) {
        spans.push({ text: word, kind: 'type' });
      } else {
        spans.push({ text: word, kind: 'plain' });
      }
      i = j;
      continue;
    }

    // Punctuation / operators
    if (/[{}()[\].,:;?+\-*/%=!<>&|]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[=!<>&|]/.test(line[j])) j++;
      spans.push({ text: line.slice(i, j), kind: 'punct' });
      i = j;
      continue;
    }

    // Whitespace or other characters
    let j = i + 1;
    while (j < line.length && !/[/"'0-9A-Za-z_${}()[\].,:;?+\-*/%=!<>&|]/.test(line[j])) {
      j++;
    }
    spans.push({ text: line.slice(i, j), kind: 'plain' });
    i = j;
  }

  return spans;
}

const SPAN_CLASSES: Record<TokenSpan['kind'], string> = {
  plain: 'text-slate-800 dark:text-slate-200',
  keyword: 'text-indigo-600 dark:text-indigo-400 font-medium',
  type: 'text-teal-700 dark:text-teal-300',
  string: 'text-amber-700 dark:text-amber-300',
  comment: 'text-slate-400 dark:text-slate-500 italic',
  number: 'text-rose-600 dark:text-rose-400',
  punct: 'text-slate-500 dark:text-slate-400',
};

interface CodeViewerProps {
  code: string;
}

export const CodeViewer: React.FC<CodeViewerProps> = ({ code }) => {
  const tokenizedLines = useMemo(() => {
    return code.split('\n').map((line) => tokenizeTsLine(line));
  }, [code]);

  return (
    <div className="font-mono text-[12.5px] leading-[1.65] select-text">
      <table className="w-full border-collapse">
        <tbody>
          {tokenizedLines.map((spans, idx) => (
            <tr
              key={idx}
              className="hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors"
            >
              <td className="w-11 select-none pr-3 pl-3 text-right text-[11px] text-slate-400 dark:text-slate-600 tabular-nums align-top">
                {idx + 1}
              </td>
              <td className="pr-4 whitespace-pre">
                {spans.length === 0 ? (
                  <span>&nbsp;</span>
                ) : (
                  spans.map((sp, sIdx) => (
                    <span key={sIdx} className={SPAN_CLASSES[sp.kind]}>
                      {sp.text}
                    </span>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
