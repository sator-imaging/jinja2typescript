import React, { useState } from 'react';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';

interface OutputPreviewProps {
  rendered: string;
  error: string | null;
}

const SPECIAL_TOKEN_RE =
  /(<\|im_start\|>|<\|im_end\|>|<\|begin_of_text\|>|<\|end_of_text\|>|<\|start_header_id\|>|<\|end_header_id\|>|<\|eot_id\|>|<start_of_turn>|<end_of_turn>|<tool_call>|<\/tool_call>|<tool_response>|<\/tool_response>|<tools>|<\/tools>|<think>|<\/think>)/g;

export const OutputPreview: React.FC<OutputPreviewProps> = ({ rendered, error }) => {
  const [visualizeTokens, setVisualizeTokens] = useState(true);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rendered);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const lines = rendered ? rendered.split('\n') : [];

  const renderLineWithTokens = (line: string) => {
    const parts = line.split(SPECIAL_TOKEN_RE);
    return parts.map((part, idx) => {
      if (!part) return null;
      if (SPECIAL_TOKEN_RE.test(part)) {
        SPECIAL_TOKEN_RE.lastIndex = 0;
        return (
          <span
            key={idx}
            className="bg-indigo-100/90 dark:bg-indigo-950/80 text-indigo-800 dark:text-indigo-300 font-semibold px-1 rounded-xs"
          >
            {part}
          </span>
        );
      }
      SPECIAL_TOKEN_RE.lastIndex = 0;
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            生成されたプロンプト結果
          </h2>
          <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums">
            · {rendered.length}文字 · {lines.length}行
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setVisualizeTokens((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              visualizeTokens
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {visualizeTokens ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            トークン可視化
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!rendered}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'コピー済' : 'コピー'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 bg-slate-50/60 dark:bg-slate-950">
        {error ? (
          <div className="p-3 text-xs font-mono text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md whitespace-pre-wrap">
            実行エラー: {error}
          </div>
        ) : !rendered ? (
          <div className="text-xs text-slate-400 dark:text-slate-500">
            出力は空です。引数またはテンプレートを編集するとここに結果が表示されます。
          </div>
        ) : visualizeTokens ? (
          <div className="font-mono text-xs leading-[1.7] text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
            {lines.map((line, i) => (
              <div key={i} className="hover:bg-slate-200/40 dark:hover:bg-slate-800/40 px-1 rounded-xs">
                {renderLineWithTokens(line)}
                {i < lines.length - 1 && (
                  <span className="text-slate-300 dark:text-slate-600 select-none ml-0.5">↵</span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <pre className="font-mono text-xs leading-[1.7] text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
            {rendered}
          </pre>
        )}
      </div>
    </div>
  );
};
