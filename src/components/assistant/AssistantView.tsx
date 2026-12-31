import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  FileCode2,
  FunctionSquare,
  Loader2,
  MessageSquareCode,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  askRepositoryQuestion,
  clearRepositoryQaHistory,
  fetchRepositoryQaHistory,
} from '../../services/api';
import type {
  RepositoryQaResponse,
  RepositorySummary,
} from '../../types/repository';
import { EmptyState } from '../common/EmptyState';
import { SectionHeader } from '../common/SectionHeader';

interface AssistantViewProps {
  repositories: RepositorySummary[];
  activeRepository: RepositorySummary | null;
  activeFilePath: string | null;
  onSelectRepository: (repoId: string) => void;
  onJumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  onNavigateImport: () => void;
}

const STARTER_PROMPTS = [
  'Where is formatGreeting used?',
  'How does main() work?',
  'Which files depend on each other in this repository?',
];

function renderInlineFormatting(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={match.index} className="font-semibold text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={match.index}
          className="px-1.5 py-0.5 rounded bg-slate-800/80 text-blue-200 font-mono text-[12.5px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else {
      parts.push(token);
    }
    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

function renderFormattedAnswer(text: string): ReactNode {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1.5 text-slate-200">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineFormatting(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1.5 text-slate-200">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineFormatting(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paragraphLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-slate-200 leading-relaxed">
        {renderInlineFormatting(paragraphLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-2.5 text-sm break-words">{blocks}</div>;
}

export function AssistantView({
  repositories,
  activeRepository,
  activeFilePath,
  onSelectRepository,
  onJumpToLocation,
  onNavigateImport,
}: AssistantViewProps) {
  const [prompt, setPrompt] = useState('');
  const [includeActiveFile, setIncludeActiveFile] = useState(true);
  const [history, setHistory] = useState<RepositoryQaResponse[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedContextIds, setExpandedContextIds] = useState<Record<string, boolean>>({});
  const scrollBottomRef = useRef<HTMLDivElement | null>(null);

  // Load saved Q&A history when active repository changes
  useEffect(() => {
    if (!activeRepository) {
      setHistory([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    setError(null);

    fetchRepositoryQaHistory(activeRepository.id)
      .then((items) => {
        if (!cancelled) setHistory(items);
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeRepository?.id]);

  // Keep latest message in view
  useEffect(() => {
    if (history.length > 0 || submitting) {
      scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [history.length, submitting]);

  async function submitQuestion(rawQuestion: string) {
    if (!activeRepository || submitting) return;
    const trimmed = rawQuestion.trim();
    if (!trimmed) return;

    setSubmitting(true);
    setError(null);
    setPrompt('');

    try {
      const response = await askRepositoryQuestion(activeRepository.id, {
        question: trimmed,
        activeFilePath: includeActiveFile && activeFilePath ? activeFilePath : undefined,
      });
      setHistory((prev) => [...prev, response]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to ask repository question.');
      setPrompt(trimmed);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(prompt);
  }

  async function handleClearHistory() {
    if (!activeRepository || clearing) return;
    setClearing(true);
    setError(null);
    try {
      await clearRepositoryQaHistory(activeRepository.id);
      setHistory([]);
      setExpandedContextIds({});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear Q&A history.');
    } finally {
      setClearing(false);
    }
  }

  function toggleContext(id: string) {
    setExpandedContextIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <SectionHeader
        title="AI Assistant"
        description="Ask questions grounded in extracted symbols, callers, imports, and source files with clickable Code Explorer citations."
        actions={
          activeRepository && history.length > 0 ? (
            <button
              type="button"
              onClick={() => void handleClearHistory()}
              disabled={clearing || submitting}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 hover:text-rose-300 bg-[#11192C] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{clearing ? 'Clearing...' : 'Clear History'}</span>
            </button>
          ) : undefined
        }
      />

      {repositories.length === 0 ? (
        <EmptyState
          icon={MessageSquareCode}
          title="No repository imported"
          description="Import a project .zip archive first to ask grounded questions about its files, functions, classes, and dependencies."
          actionLabel="Import Repository"
          onAction={onNavigateImport}
        />
      ) : (
        <div className="flex flex-col h-[calc(100vh-13.5rem)] min-h-[480px] border border-slate-800 rounded-xl overflow-hidden bg-[#11192C]">
          {/* Context Header Bar */}
          <div className="px-4 sm:px-5 py-3 border-b border-slate-800 bg-[#0D1526] flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0 max-w-full">
              <label
                htmlFor="assistant-repo-select"
                className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0"
              >
                Repository
              </label>
              <select
                id="assistant-repo-select"
                value={activeRepository?.id || ''}
                onChange={(e) => onSelectRepository(e.target.value)}
                disabled={submitting}
                className="w-full sm:w-auto sm:max-w-[260px] min-w-0 px-3 py-1.5 text-xs font-medium bg-[#0B1120] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-blue-500 truncate disabled:opacity-50"
              >
                {repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              {activeFilePath ? (
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    checked={includeActiveFile}
                    onChange={(e) => setIncludeActiveFile(e.target.checked)}
                    className="rounded border-slate-700 bg-[#0B1120] text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-slate-400 whitespace-nowrap">Include open file:</span>
                  <span className="font-mono text-slate-200 truncate max-w-[200px]">
                    {activeFilePath}
                  </span>
                </label>
              ) : (
                <span className="text-slate-500">
                  Answers checked against this repository
                </span>
              )}
            </div>
          </div>

          {/* Conversation Thread */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
            {loadingHistory ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                <span>Loading conversation history...</span>
              </div>
            ) : history.length === 0 && !submitting ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <div className="w-10 h-10 rounded-lg bg-slate-800/80 border border-slate-700/80 flex items-center justify-center text-blue-400 mb-3">
                  <MessageSquareCode className="w-5 h-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-100">
                  Ask about {activeRepository?.name}
                </h2>
                <p className="text-sm text-slate-400 max-w-md mt-1.5 leading-relaxed">
                  Questions retrieve matching symbols, callers, imports, and line-numbered source
                  excerpts before generating a cited response.
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-lg">
                  {STARTER_PROMPTS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void submitQuestion(suggestion)}
                      className="px-3 py-1.5 text-xs text-slate-200 bg-[#0B1120] hover:bg-slate-800 border border-slate-800 hover:border-slate-700 rounded-lg transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {history.map((entry) => {
                  const isExpanded = Boolean(expandedContextIds[entry.id]);
                  const timeLabel = new Date(entry.createdAt).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div key={entry.id} className="space-y-3">
                      {/* User Question */}
                      <div className="flex justify-end">
                        <div className="max-w-2xl rounded-xl px-4 py-2.5 bg-blue-600 text-white text-sm leading-relaxed space-y-1">
                          <p className="whitespace-pre-wrap break-words">{entry.question}</p>
                          <div className="text-[11px] text-blue-200 font-mono tabular-nums flex items-center justify-end gap-2">
                            {entry.activeFilePath && (
                              <span className="truncate max-w-[200px]">
                                Context: {entry.activeFilePath}
                              </span>
                            )}
                            <span>{timeLabel}</span>
                          </div>
                        </div>
                      </div>

                      {/* Assistant / Fallback Answer */}
                      <div className="flex justify-start">
                        <div className="w-full max-w-3xl rounded-xl border border-slate-800 bg-[#0B1120] p-4 space-y-3.5">
                          {/* Mode Header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
                            <div className="flex items-center gap-2 text-xs font-medium">
                              {entry.mode === 'ai' ? (
                                <>
                                  <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                  <span className="text-slate-100">Answer</span>
                                  <span
                                    title={entry.model ? `Generated with ${entry.model}` : 'AI-assisted answer'}
                                    className="px-1.5 py-0.5 text-[10px] font-medium tracking-wide rounded bg-blue-500/15 text-blue-300 border border-blue-500/25 cursor-help"
                                  >
                                    AI
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Search className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span className="text-amber-300">Code Search Results</span>
                                </>
                              )}
                              <span className="text-slate-600">·</span>
                              <span
                                className={
                                  entry.grounded ? 'text-emerald-300' : 'text-amber-300'
                                }
                              >
                                {entry.grounded ? 'Verified in code' : 'Not found in code'}
                              </span>
                            </div>

                            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {timeLabel}
                            </span>
                          </div>

                          {/* Fallback Notice */}
                          {entry.notice && (
                            <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-900/60 bg-amber-950/25 text-xs text-amber-200 leading-relaxed">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span>{entry.notice}</span>
                            </div>
                          )}

                          {/* Answer Body (safe React rendering of paragraphs and bullet lists) */}
                          {renderFormattedAnswer(entry.answer)}

                          {/* Clickable Source Citations */}
                          {entry.citations.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-slate-800/80">
                              <div className="text-xs font-medium text-slate-400">
                                Referenced code ({entry.citations.length})
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {entry.citations.map((citation, idx) => (
                                  <button
                                    key={`${entry.id}-cit-${citation.filePath}-${citation.startLine}-${idx}`}
                                    type="button"
                                    onClick={() =>
                                      onJumpToLocation(
                                        citation.filePath,
                                        citation.startLine,
                                        citation.endLine
                                      )
                                    }
                                    className="text-left p-2.5 rounded-lg border border-slate-800 hover:border-blue-500/60 bg-[#11192C] hover:bg-slate-800/60 transition-colors space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-xs font-mono">
                                      <span className="text-blue-300 truncate min-w-0 flex items-center gap-1.5">
                                        <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                                        <span className="truncate">
                                          {citation.filePath}:L{citation.startLine}
                                          {citation.endLine > citation.startLine
                                            ? `–${citation.endLine}`
                                            : ''}
                                        </span>
                                      </span>
                                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                    </div>
                                    <div className="text-[11px] text-slate-300 truncate">
                                      {citation.label}
                                    </div>
                                    {citation.snippet && (
                                      <div className="text-[11px] font-mono text-slate-500 truncate">
                                        {citation.snippet}
                                      </div>
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Collapsible Retrieved Context */}
                          {(entry.retrievedFiles.length > 0 ||
                            entry.retrievedSymbols.length > 0) && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => toggleContext(entry.id)}
                                aria-expanded={isExpanded}
                                className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400 hover:text-slate-200 transition-colors"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  Retrieved context: {entry.retrievedFiles.length}{' '}
                                  {entry.retrievedFiles.length === 1 ? 'file' : 'files'} ·{' '}
                                  {entry.retrievedSymbols.length}{' '}
                                  {entry.retrievedSymbols.length === 1 ? 'symbol' : 'symbols'}
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="mt-2.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                  {entry.retrievedFiles.length > 0 && (
                                    <div className="rounded-lg border border-slate-800/90 bg-[#11192C] p-3 space-y-1.5">
                                      <div className="text-[11px] font-semibold text-slate-300">
                                        Files Read
                                      </div>
                                      {entry.retrievedFiles.map((rf) => (
                                        <button
                                          key={rf.filePath}
                                          type="button"
                                          onClick={() => onJumpToLocation(rf.filePath, 1, 1)}
                                          className="w-full text-left flex flex-col gap-0.5 hover:text-blue-300 transition-colors"
                                        >
                                          <span className="font-mono text-slate-200 truncate">
                                            {rf.filePath}{' '}
                                            <span className="text-slate-500">
                                              ({rf.lineCount}L)
                                            </span>
                                          </span>
                                          <span className="text-[11px] text-slate-500 truncate">
                                            {rf.reason}
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {entry.retrievedSymbols.length > 0 && (
                                    <div className="rounded-lg border border-slate-800/90 bg-[#11192C] p-3 space-y-1.5">
                                      <div className="text-[11px] font-semibold text-slate-300">
                                        Symbols Matched
                                      </div>
                                      {entry.retrievedSymbols.map((sym) => (
                                        <button
                                          key={sym.id}
                                          type="button"
                                          onClick={() =>
                                            onJumpToLocation(
                                              sym.filePath,
                                              sym.startLine,
                                              sym.endLine
                                            )
                                          }
                                          className="w-full text-left flex items-center justify-between gap-2 font-mono hover:text-blue-300 transition-colors"
                                        >
                                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-slate-200">
                                            <FunctionSquare className="w-3 h-3 text-blue-400 shrink-0" />
                                            <span className="truncate">{sym.name}</span>
                                          </span>
                                          <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                                            L{sym.startLine} · {sym.callerCount}{' '}
                                            {sym.callerCount === 1 ? 'call' : 'calls'}
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {submitting && (
                  <div className="flex justify-start">
                    <div className="rounded-xl border border-slate-800 bg-[#0B1120] px-4 py-3 flex items-center gap-2.5 text-xs text-slate-300">
                      <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                      <span>
                        Looking through the code to answer your question...
                      </span>
                    </div>
                  </div>
                )}

                <div ref={scrollBottomRef} />
              </>
            )}
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="mx-4 mb-2 px-3.5 py-2.5 rounded-lg border border-rose-900/70 bg-rose-950/35 flex items-center gap-2 text-xs text-rose-200 shrink-0"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Prompt Input */}
          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-slate-800 bg-[#0D1526] flex items-center gap-3 shrink-0"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={submitting || !activeRepository}
              placeholder={
                activeRepository
                  ? `Ask a question about ${activeRepository.name}...`
                  : 'Select a repository to ask questions...'
              }
              aria-label="Ask AI Assistant"
              className="flex-1 px-4 py-2.5 text-sm bg-[#0B1120] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!prompt.trim() || submitting || !activeRepository}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>{submitting ? 'Thinking...' : 'Ask'}</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
