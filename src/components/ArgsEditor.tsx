import React, { useState } from 'react';
import { Plus, Trash2, Wrench, MessageSquare } from 'lucide-react';
import { AnalysisResult } from '../lib/jinja/types';
import { SAMPLE_ARG_SCENARIOS } from '../lib/presets';

interface MessageItem {
  role: string;
  content: string;
  tool_calls?: Array<{
    type?: string;
    name?: string;
    arguments?: unknown;
    function?: { name: string; arguments: unknown };
  }>;
}

interface ArgsEditorProps {
  analysis: AnalysisResult;
  args: Record<string, unknown>;
  onChange: (nextArgs: Record<string, unknown>) => void;
}

export const ArgsEditor: React.FC<ArgsEditorProps> = ({ analysis, args, onChange }) => {
  const [editMode, setEditMode] = useState<'form' | 'json'>('form');
  const [jsonDraft, setJsonDraft] = useState<string>('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  const switchMode = (next: 'form' | 'json') => {
    if (next === 'json') {
      setJsonDraft(JSON.stringify(args, null, 2));
      setJsonError(null);
    }
    setEditMode(next);
  };

  const handleJsonChange = (val: string) => {
    setJsonDraft(val);
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        setJsonError(null);
        onChange(parsed);
      } else {
        setJsonError('ルートは JSON オブジェクト ({ ... }) である必要があります');
      }
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : 'JSON パースエラー');
    }
  };

  const updateArg = (name: string, value: unknown) => {
    onChange({ ...args, [name]: value });
  };

  const messages: MessageItem[] = Array.isArray(args.messages)
    ? (args.messages as MessageItem[])
    : [];
  const tools: Array<Record<string, unknown>> = Array.isArray(args.tools)
    ? (args.tools as Array<Record<string, unknown>>)
    : [];

  const updateMessage = (index: number, patch: Partial<MessageItem>) => {
    const next = messages.map((m, i) => (i === index ? { ...m, ...patch } : m));
    updateArg('messages', next);
  };

  const addMessage = () => {
    const lastRole = messages[messages.length - 1]?.role;
    const nextRole = lastRole === 'user' ? 'assistant' : 'user';
    updateArg('messages', [...messages, { role: nextRole, content: '' }]);
  };

  const removeMessage = (index: number) => {
    updateArg(
      'messages',
      messages.filter((_, i) => i !== index)
    );
  };

  const toggleSampleToolCallOnMessage = (index: number) => {
    const msg = messages[index];
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      const rest = { ...msg };
      delete rest.tool_calls;
      const next = messages.map((m, i) => (i === index ? rest : m));
      updateArg('messages', next);
    } else {
      updateMessage(index, {
        role: 'assistant',
        tool_calls: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              arguments: { location: 'Tokyo' },
            },
          },
        ],
      });
    }
  };

  const addSampleTool = () => {
    const sample = {
      type: 'function',
      function: {
        name: `tool_${tools.length + 1}`,
        description: 'ツールの説明',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
          },
          required: ['query'],
        },
      },
    };
    updateArg('tools', [...tools, sample]);
  };

  const removeTool = (index: number) => {
    updateArg(
      'tools',
      tools.filter((_, i) => i !== index)
    );
  };

  const updateToolJson = (index: number, raw: string) => {
    try {
      const parsed = JSON.parse(raw);
      const next = tools.map((t, i) => (i === index ? parsed : t));
      updateArg('tools', next);
    } catch {
      // Ignore intermediate invalid JSON while typing; handled via uncontrolled/local or valid update
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            引数入力と期待される型
          </h2>
          <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums">
            · {analysis.args.length}引数
          </span>
        </div>

        <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md shrink-0">
          <button
            type="button"
            onClick={() => switchMode('form')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              editMode === 'form'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            フォーム
          </button>
          <button
            type="button"
            onClick={() => switchMode('json')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              editMode === 'json'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            JSON
          </button>
        </div>
      </div>

      {/* Quick scenario presets */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 overflow-x-auto">
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
          入力例:
        </span>
        {Object.entries(SAMPLE_ARG_SCENARIOS).map(([key, scenario]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              const cloned = JSON.parse(JSON.stringify(scenario.args));
              onChange({ ...args, ...cloned });
              if (editMode === 'json') {
                setJsonDraft(JSON.stringify({ ...args, ...cloned }, null, 2));
                setJsonError(null);
              }
            }}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {scenario.label}
          </button>
        ))}
      </div>

      {/* Main area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Detected signature overview */}
        {analysis.args.length > 0 && (
          <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
              テンプレートから自動検出された引数シグネチャ
            </div>
            <div className="space-y-1.5">
              {analysis.args.map((arg) => (
                <div
                  key={arg.name}
                  className="flex items-baseline justify-between gap-3 text-xs leading-relaxed"
                >
                  <div className="font-mono shrink-0">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {arg.name}
                    </span>
                    <span className="text-slate-400">: </span>
                    <span className="text-teal-700 dark:text-teal-300">{arg.tsType}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 text-right truncate">
                    {arg.required ? '必須' : '任意'} · {arg.description}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {editMode === 'json' ? (
          <div className="flex flex-col h-full min-h-[260px] space-y-2">
            {jsonError && (
              <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md">
                {jsonError}
              </div>
            )}
            <textarea
              value={jsonDraft}
              onChange={(e) => handleJsonChange(e.target.value)}
              spellCheck={false}
              aria-label="引数 JSON エディタ"
              className="w-full flex-1 min-h-[260px] p-3 font-mono text-xs leading-relaxed bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        ) : analysis.args.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            テンプレート内に外部引数の参照が見つかりませんでした。左側のテンプレートに変数を記述すると入力欄が自動生成されます。
          </div>
        ) : (
          <div className="space-y-5">
            {analysis.args.map((arg) => {
              if (arg.kind === 'boolean') {
                const checked = Boolean(args[arg.name] ?? arg.defaultValue);
                return (
                  <div
                    key={arg.name}
                    className="flex items-center justify-between gap-4 py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                  >
                    <div className="min-w-0">
                      <label
                        htmlFor={`arg-${arg.name}`}
                        className="block font-mono text-xs font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {arg.name}
                      </label>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {arg.description}
                      </span>
                    </div>
                    <button
                      id={`arg-${arg.name}`}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => updateArg(arg.name, !checked)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                        checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                          checked ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                );
              }

              if (arg.kind === 'messages') {
                return (
                  <div key={arg.name} className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {arg.name}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          · {messages.length}件
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={addMessage}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        追加
                      </button>
                    </div>

                    {messages.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500 border border-dashed border-slate-300 dark:border-slate-700 rounded-md">
                        メッセージが空です。「追加」から会話メッセージを追加できます。
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {messages.map((msg, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                                  #{idx}
                                </span>
                                <select
                                  value={msg.role}
                                  onChange={(e) => updateMessage(idx, { role: e.target.value })}
                                  aria-label={`メッセージ ${idx} の role`}
                                  className="px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                >
                                  <option value="system">system</option>
                                  <option value="user">user</option>
                                  <option value="assistant">assistant</option>
                                  <option value="tool">tool</option>
                                </select>
                              </div>
                              <div className="flex items-center gap-2">
                                {msg.role === 'assistant' && (
                                  <button
                                    type="button"
                                    onClick={() => toggleSampleToolCallOnMessage(idx)}
                                    className="text-[11px] text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 whitespace-nowrap cursor-pointer"
                                  >
                                    {msg.tool_calls?.length ? 'tool_calls 削除' : '+ tool_calls'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removeMessage(idx)}
                                  aria-label={`メッセージ ${idx} を削除`}
                                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <textarea
                              value={msg.content ?? ''}
                              onChange={(e) => updateMessage(idx, { content: e.target.value })}
                              rows={2}
                              placeholder="content を入力..."
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                            {msg.tool_calls && msg.tool_calls.length > 0 && (
                              <ToolCallsInlineEditor
                                toolCalls={msg.tool_calls}
                                onUpdate={(tc) => updateMessage(idx, { tool_calls: tc })}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (arg.kind === 'tools') {
                return (
                  <div key={arg.name} className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5 text-slate-500" />
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {arg.name}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          · {tools.length}件
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {tools.length > 0 && (
                          <button
                            type="button"
                            onClick={() => updateArg('tools', [])}
                            className="text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap cursor-pointer"
                          >
                            空にする
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={addSampleTool}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          ツール追加
                        </button>
                      </div>
                    </div>

                    {tools.length === 0 ? (
                      <div className="p-3 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md">
                        ツール未指定（else 分岐が実行されます）
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {tools.map((tool, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[11px] text-slate-500">
                                tools[{idx}]
                              </span>
                              <button
                                type="button"
                                onClick={() => removeTool(idx)}
                                aria-label={`ツール ${idx} を削除`}
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <ToolJsonInput
                              value={tool}
                              onValidChange={(raw) => updateToolJson(idx, raw)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (arg.kind === 'number') {
                const val = Number(args[arg.name] ?? arg.defaultValue ?? 0);
                return (
                  <div key={arg.name} className="space-y-1">
                    <label
                      htmlFor={`arg-${arg.name}`}
                      className="block font-mono text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      {arg.name}
                    </label>
                    <input
                      id={`arg-${arg.name}`}
                      type="number"
                      value={val}
                      onChange={(e) => updateArg(arg.name, Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                );
              }

              if (arg.kind === 'array' || arg.kind === 'object') {
                return (
                  <GenericJsonArgInput
                    key={arg.name}
                    name={arg.name}
                    description={arg.description}
                    value={args[arg.name] ?? arg.defaultValue}
                    onValidChange={(v) => updateArg(arg.name, v)}
                  />
                );
              }

              // Default: string input
              const strVal = String(args[arg.name] ?? arg.defaultValue ?? '');
              return (
                <div key={arg.name} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor={`arg-${arg.name}`}
                      className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      {arg.name}
                    </label>
                    <span className="text-[11px] text-slate-400 truncate">{arg.description}</span>
                  </div>
                  <input
                    id={`arg-${arg.name}`}
                    type="text"
                    value={strVal}
                    onChange={(e) => updateArg(arg.name, e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const ToolCallsInlineEditor: React.FC<{
  toolCalls: NonNullable<MessageItem['tool_calls']>;
  onUpdate: (next: NonNullable<MessageItem['tool_calls']>) => void;
}> = ({ toolCalls, onUpdate }) => {
  const [text, setText] = useState(() => JSON.stringify(toolCalls, null, 2));
  const [err, setErr] = useState<string | null>(null);

  const handleChange = (v: string) => {
    setText(v);
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) {
        setErr(null);
        onUpdate(parsed);
      } else {
        setErr('配列を指定してください');
      }
    } catch {
      setErr('JSON 形式が正しくありません');
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-slate-500">
        <span className="font-mono">tool_calls (JSON)</span>
        {err && <span className="text-red-500">{err}</span>}
      </div>
      <textarea
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        rows={4}
        spellCheck={false}
        className="w-full px-2.5 py-1.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
      />
    </div>
  );
};

const ToolJsonInput: React.FC<{
  value: Record<string, unknown>;
  onValidChange: (raw: string) => void;
}> = ({ value, onValidChange }) => {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [err, setErr] = useState(false);

  const handleChange = (v: string) => {
    setText(v);
    try {
      JSON.parse(v);
      setErr(false);
      onValidChange(v);
    } catch {
      setErr(true);
    }
  };

  return (
    <div className="space-y-1">
      <textarea
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        rows={4}
        spellCheck={false}
        className={`w-full px-2.5 py-1.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 border rounded focus:outline-none focus:ring-1 ${
          err
            ? 'border-red-400 focus:ring-red-500'
            : 'border-slate-200 dark:border-slate-800 focus:ring-indigo-500'
        }`}
      />
    </div>
  );
};

const GenericJsonArgInput: React.FC<{
  name: string;
  description: string;
  value: unknown;
  onValidChange: (val: unknown) => void;
}> = ({ name, description, value, onValidChange }) => {
  const [text, setText] = useState(() => JSON.stringify(value ?? {}, null, 2));
  const [err, setErr] = useState(false);

  const handleChange = (v: string) => {
    setText(v);
    try {
      const parsed = JSON.parse(v);
      setErr(false);
      onValidChange(parsed);
    } catch {
      setErr(true);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
          {name}
        </span>
        <span className="text-[11px] text-slate-400 truncate">{description}</span>
      </div>
      <textarea
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        rows={3}
        spellCheck={false}
        className={`w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border rounded-md focus:outline-none focus:ring-1 ${
          err
            ? 'border-red-400 focus:ring-red-500'
            : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500'
        }`}
      />
    </div>
  );
};
