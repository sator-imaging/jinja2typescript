import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eraser, Moon, RotateCcw, Sun } from 'lucide-react';
import { ArgsEditor } from './components/ArgsEditor';
import { CodeViewer } from './components/CodeViewer';
import { OutputPreview } from './components/OutputPreview';
import { analyzeTemplate } from './lib/jinja/analyzer';
import { evaluateTemplate } from './lib/jinja/evaluator';
import { parseTemplate } from './lib/jinja/parser';
import { generateTypeScript } from './lib/jinja/tsGenerator';
import { AnalysisResult, JinjaSyntaxError, TsGenOptions } from './lib/jinja/types';
import { QWEN_TEMPLATE, SAMPLE_ARG_SCENARIOS, TEMPLATE_PRESETS } from './lib/presets';

const EMPTY_ANALYSIS: AnalysisResult = {
  args: [],
  messageFields: ['role', 'content'],
  toolCallFields: ['name', 'arguments'],
  hasToolCallFunctionWrapper: false,
  hasToolsArray: false,
  hasSystemRoleCheck: false,
  hasToolRoleCheck: false,
  usesAddGenerationPrompt: false,
};

export default function App() {
  const [template, setTemplate] = useState<string>(QWEN_TEMPLATE);
  const [activePresetId, setActivePresetId] = useState<string | null>('qwen-tools');
  const [args, setArgs] = useState<Record<string, unknown>>(() =>
    JSON.parse(JSON.stringify(SAMPLE_ARG_SCENARIOS.toolCall.args))
  );
  const [tsOptions, setTsOptions] = useState<TsGenOptions>({
    functionName: 'jinja',
    includeTypes: true,
    concatStyle: 'plus',
    includeComments: true,
    safeAccess: true,
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const savedTheme = window.localStorage.getItem('jinja2typescript-theme');
    return savedTheme === 'dark' ||
      (savedTheme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  });
  const [copiedTs, setCopiedTs] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'jinja' | 'ts' | 'run'>('ts');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  // Live parse, analyze, transpile, and evaluate
  const compiled = useMemo(() => {
    try {
      const ast = parseTemplate(template);
      const analysis = analyzeTemplate(ast);
      const tsCode = generateTypeScript(ast, analysis, tsOptions);

      // Merge any newly discovered args with defaults without overwriting existing user values
      const mergedArgs: Record<string, unknown> = { ...args };
      for (const detected of analysis.args) {
        if (mergedArgs[detected.name] === undefined) {
          mergedArgs[detected.name] = detected.defaultValue;
        }
      }

      let rendered = '';
      let evalError: string | null = null;
      try {
        rendered = evaluateTemplate(ast, mergedArgs);
      } catch (e) {
        evalError = e instanceof Error ? e.message : String(e);
      }

      return {
        parseError: null as string | null,
        errorLine: null as number | null,
        analysis,
        tsCode,
        rendered,
        evalError,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const line = e instanceof JinjaSyntaxError ? e.line : null;
      return {
        parseError: msg,
        errorLine: line,
        analysis: EMPTY_ANALYSIS,
        tsCode: '',
        rendered: '',
        evalError: null,
      };
    }
  }, [template, tsOptions, args]);

  const handleSelectPreset = (presetId: string) => {
    const found = TEMPLATE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setTemplate(found.template);
    setActivePresetId(found.id);
  };

  const handleTemplateEdit = (val: string) => {
    setTemplate(val);
    setActivePresetId(null);
  };

  const handleClearTemplate = () => {
    setTemplate('');
    setActivePresetId(null);
    textareaRef.current?.focus();
  };

  const handleCopyTs = async () => {
    if (!compiled.tsCode) return;
    try {
      await navigator.clipboard.writeText(compiled.tsCode);
      setCopiedTs(true);
      setTimeout(() => setCopiedTs(false), 1600);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleEditorScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = template.slice(0, start) + '    ' + template.slice(end);
      handleTemplateEdit(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 4;
          textareaRef.current.selectionEnd = start + 4;
        }
      });
    }
  };

  const templateLines = useMemo(() => template.split('\n'), [template]);
  const tsLineCount = useMemo(
    () => (compiled.tsCode ? compiled.tsCode.split('\n').length : 0),
    [compiled.tsCode]
  );

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Zone 1 - 2 - 3 Top Bar */}
      <header className="flex items-center justify-between gap-8 px-5 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleSelectPreset('qwen-tools');
          }}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          Jinja 2 → TypeScript
        </a>

        <nav
          aria-label="テンプレートプリセット"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400"
        >
          {TEMPLATE_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4 decoration-2 decoration-indigo-600 dark:decoration-indigo-400'
                    : 'hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-4 shrink-0">
          <a
            href="https://github.com/sator-imaging/jinja2typescript"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub リポジトリ"
            className="text-black transition-opacity hover:opacity-80"
          >
            <img
              src={`${import.meta.env.BASE_URL}github-favicon.svg`}
              alt=""
              className="h-6 w-6 dark:brightness-0 dark:invert"
            />
          </a>
          <button
            type="button"
            onClick={handleCopyTs}
            disabled={!compiled.tsCode}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedTs ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedTs ? 'コピーしました' : 'TS コードをコピー'}
          </button>
        </div>
      </header>

      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="text-slate-500 dark:text-slate-400">
            左のテンプレートを自由に書き換えると、右側の TypeScript 変換と引数フォームが即時更新されます
          </span>
          <div className="flex md:hidden items-center gap-2">
            {TEMPLATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`px-2 py-1 text-xs rounded border whitespace-nowrap shrink-0 cursor-pointer ${
                  activePresetId === preset.id
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
            <span>関数名</span>
            <input
              type="text"
              value={tsOptions.functionName}
              onChange={(e) =>
                setTsOptions((prev) => ({ ...prev, functionName: e.target.value }))
              }
              aria-label="出力する関数名"
              className="w-24 px-2 py-1 font-mono text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </label>

          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setTsOptions((prev) => ({ ...prev, concatStyle: 'plus' }))}
              className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tsOptions.concatStyle === 'plus'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              output +=
            </button>
            <button
              type="button"
              onClick={() => setTsOptions((prev) => ({ ...prev, concatStyle: 'array' }))}
              className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tsOptions.concatStyle === 'array'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              out.push()
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={tsOptions.includeTypes}
              onChange={(e) =>
                setTsOptions((prev) => ({ ...prev, includeTypes: e.target.checked }))
              }
              className="accent-indigo-600 rounded"
            />
            型定義
          </label>

          <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={tsOptions.includeComments}
              onChange={(e) =>
                setTsOptions((prev) => ({ ...prev, includeComments: e.target.checked }))
              }
              className="accent-indigo-600 rounded"
            />
            解説コメント
          </label>

          <button
            type="button"
            onClick={() => {
              const nextDarkMode = !darkMode;
              window.localStorage.setItem('jinja2typescript-theme', nextDarkMode ? 'dark' : 'light');
              setDarkMode(nextDarkMode);
            }}
            aria-label={darkMode ? 'ライトモードに切り替え' : 'ダークモードに切り替え'}
            className="p-1.5 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Mobile View Switcher */}
      <div className="flex lg:hidden items-center gap-1 p-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => setMobileTab('jinja')}
          className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            mobileTab === 'jinja'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          1. Jinja 2 入力
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('ts')}
          className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            mobileTab === 'ts'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          2. TypeScript 変換
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('run')}
          className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            mobileTab === 'run'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          3. 引数・実行結果
        </button>
      </div>

      {/* Main 3-Pane Workbench */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Pane 1: Editable Jinja 2 Template */}
        <section
          className={`lg:col-span-4 flex flex-col min-h-[460px] lg:min-h-0 bg-white dark:bg-slate-900 ${
            mobileTab === 'jinja' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                Jinja 2 テンプレート (自由入力)
              </h1>
              <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums">
                · {templateLines.length}行
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleSelectPreset('qwen-tools')}
                title="Qwen の初期テンプレートに戻す"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Qwen 復元
              </button>
              <button
                type="button"
                onClick={handleClearTemplate}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Eraser className="w-3 h-3" />
                クリア
              </button>
            </div>
          </div>

          {compiled.parseError && (
            <div className="px-4 py-2 text-xs font-mono text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 shrink-0">
              構文エラー: {compiled.parseError}
            </div>
          )}

          <div className="relative flex-1 min-h-0 flex overflow-hidden bg-slate-50/40 dark:bg-slate-950/60">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-11 py-3 pr-2.5 pl-2 text-right font-mono text-[11px] leading-[1.65] text-slate-400 dark:text-slate-600 select-none overflow-hidden bg-slate-50 dark:bg-slate-950 border-r border-slate-200/70 dark:border-slate-800/80 tabular-nums shrink-0"
            >
              {templateLines.map((_, i) => (
                <div
                  key={i}
                  className={
                    compiled.errorLine === i + 1
                      ? 'text-red-600 dark:text-red-400 font-bold'
                      : undefined
                  }
                >
                  {i + 1}
                </div>
              ))}
            </div>
            <textarea
              ref={textareaRef}
              value={template}
              onChange={(e) => handleTemplateEdit(e.target.value)}
              onScroll={handleEditorScroll}
              onKeyDown={handleEditorKeyDown}
              spellCheck={false}
              aria-label="Jinja 2 テンプレート入力欄"
              placeholder="ここに任意の Jinja 2 チャットテンプレートを貼り付けるか入力してください..."
              className="flex-1 w-full h-full py-3 px-3.5 font-mono text-[12.5px] leading-[1.65] text-slate-800 dark:text-slate-200 bg-transparent resize-none focus:outline-none whitespace-pre overflow-auto"
            />
          </div>
        </section>

        {/* Pane 2: Transpiled TypeScript Code */}
        <section
          className={`lg:col-span-4 flex flex-col min-h-[460px] lg:min-h-0 bg-white dark:bg-slate-900 ${
            mobileTab === 'ts' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                変換された TypeScript コード
              </h2>
              <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums">
                · {tsLineCount}行
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyTs}
              disabled={!compiled.tsCode}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedTs ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedTs ? 'コピー済' : 'コピー'}
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-auto py-2 bg-white dark:bg-slate-900">
            {compiled.parseError ? (
              <div className="p-6 text-xs text-slate-500 dark:text-slate-400 space-y-2">
                <p className="font-medium text-slate-700 dark:text-slate-300">
                  Jinja 2 テンプレートに構文エラーがあるため変換を一時停止しています。
                </p>
                <p className="font-mono text-red-600 dark:text-red-400">{compiled.parseError}</p>
              </div>
            ) : !template.trim() ? (
              <div className="p-6 text-xs text-slate-400 dark:text-slate-500">
                左の欄に Jinja 2 テンプレートを入力すると、ここに TypeScript コードが生成されます。
              </div>
            ) : (
              <CodeViewer code={compiled.tsCode} />
            )}
          </div>
        </section>

        {/* Pane 3: Arguments Inspector & Live Execution Preview */}
        <section
          className={`lg:col-span-4 flex flex-col min-h-[560px] lg:min-h-0 bg-slate-50 dark:bg-slate-950 divide-y divide-slate-200 dark:divide-slate-800 ${
            mobileTab === 'run' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            <ArgsEditor
              analysis={compiled.analysis}
              args={args}
              onChange={setArgs}
            />
          </div>
          <div className="h-[44%] min-h-[220px] overflow-hidden flex flex-col">
            <OutputPreview
              rendered={compiled.rendered}
              error={compiled.parseError ? null : compiled.evalError}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
