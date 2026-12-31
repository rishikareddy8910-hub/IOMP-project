import {
  AlertCircle,
  Box,
  Braces,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FunctionSquare,
  GitBranch,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchInferredFlow, fetchSymbolCallers } from '../../services/api';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  InferredStaticFlowResponse,
  RepositoryAnalysis,
  RepositorySummary,
  SymbolCallersResponse,
} from '../../types/repository';
import { formatRelativeDate } from '../../utils/format';
import { EmptyState } from '../common/EmptyState';
import { SectionHeader } from '../common/SectionHeader';
import { InferredFlowPanel } from './InferredFlowPanel';
import { SymbolCallersPanel } from './SymbolCallersPanel';

type LanguageFilter = 'all' | 'javascript' | 'python';
type KindFilter = 'all' | 'functions' | 'classes';
type SymbolsTab = 'symbols' | 'flow';

interface SymbolsViewProps {
  repositories: RepositorySummary[];
  activeRepository: RepositorySummary | null;
  analysis: RepositoryAnalysis | null;
  loading: boolean;
  reanalyzing: boolean;
  error: string | null;
  onSelectRepository: (repoId: string) => void;
  onReanalyze: () => void;
  onNavigateToSymbol: (symbol: ExtractedSymbol) => void;
  onNavigateToFile: (filePath: string) => void;
  onNavigateToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  onNavigateExplorer: () => void;
  onNavigateImport: () => void;
}

function formatParams(params: string[]): string {
  return `(${params.join(', ')})`;
}

function formatKindLabel(symbol: ExtractedSymbol): string {
  switch (symbol.kind) {
    case 'class':
      return 'Class';
    case 'method':
      return symbol.isAsync ? 'Async method' : 'Method';
    case 'arrow_function':
      return symbol.isAsync ? 'Async arrow' : 'Arrow fn';
    default:
      return symbol.isAsync ? 'Async fn' : 'Function';
  }
}

interface ClassGroup {
  classSymbol: ExtractedSymbol;
  methods: ExtractedSymbol[];
}

function groupFileSymbols(symbols: ExtractedSymbol[]): {
  classGroups: ClassGroup[];
  standaloneSymbols: ExtractedSymbol[];
} {
  const classes = symbols.filter((s) => s.kind === 'class');
  const classNames = new Set(classes.map((c) => c.name));
  const methodsByClass = new Map<string, ExtractedSymbol[]>();

  for (const cls of classes) {
    methodsByClass.set(cls.name, []);
  }

  const standaloneSymbols: ExtractedSymbol[] = [];

  for (const sym of symbols) {
    if (sym.kind === 'class') continue;
    if (sym.kind === 'method' && sym.parentName && classNames.has(sym.parentName)) {
      methodsByClass.get(sym.parentName)?.push(sym);
    } else {
      standaloneSymbols.push(sym);
    }
  }

  const classGroups: ClassGroup[] = classes.map((cls) => ({
    classSymbol: cls,
    methods: methodsByClass.get(cls.name) ?? [],
  }));

  return { classGroups, standaloneSymbols };
}

export function SymbolsView({
  repositories,
  activeRepository,
  analysis,
  loading,
  reanalyzing,
  error,
  onSelectRepository,
  onReanalyze,
  onNavigateToSymbol,
  onNavigateToFile,
  onNavigateToLocation,
  onNavigateExplorer,
  onNavigateImport,
}: SymbolsViewProps) {
  const [activeTab, setActiveTab] = useState<SymbolsTab>('symbols');
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState<LanguageFilter>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');

  const [selectedSymbol, setSelectedSymbol] = useState<ExtractedSymbol | null>(null);
  const [callers, setCallers] = useState<SymbolCallersResponse | null>(null);
  const [loadingCallers, setLoadingCallers] = useState(false);
  const [callersError, setCallersError] = useState<string | null>(null);
  const [callersRetryNonce, setCallersRetryNonce] = useState(0);

  const [flow, setFlow] = useState<InferredStaticFlowResponse | null>(null);
  const [flowEntryFile, setFlowEntryFile] = useState('');
  const [loadingFlow, setLoadingFlow] = useState(false);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [flowRefreshNonce, setFlowRefreshNonce] = useState(0);

  // Reset selected symbol and flow entry filter when repository changes
  useEffect(() => {
    setSelectedSymbol(null);
    setCallers(null);
    setCallersError(null);
    setFlow(null);
    setFlowEntryFile('');
    setFlowError(null);
  }, [activeRepository?.id]);

  // Fetch callers/usages for selected symbol
  useEffect(() => {
    if (!activeRepository || !selectedSymbol) return;
    let cancelled = false;
    setLoadingCallers(true);
    setCallersError(null);

    fetchSymbolCallers(activeRepository.id, {
      symbolId: selectedSymbol.id,
      symbolName: selectedSymbol.name,
      filePath: selectedSymbol.filePath,
    })
      .then((result) => {
        if (!cancelled) setCallers(result);
      })
      .catch((err) => {
        if (!cancelled) {
          setCallers(null);
          setCallersError(
            err instanceof Error ? err.message : 'Failed to load symbol callers and usages.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCallers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeRepository?.id, selectedSymbol?.id, callersRetryNonce, analysis?.analyzedAt]);

  // Fetch inferred static flow when viewing flow tab
  useEffect(() => {
    if (!activeRepository || activeTab !== 'flow') return;
    let cancelled = false;
    setLoadingFlow(true);
    setFlowError(null);

    fetchInferredFlow(activeRepository.id, flowEntryFile || undefined)
      .then((result) => {
        if (!cancelled) setFlow(result);
      })
      .catch((err) => {
        if (!cancelled) {
          setFlow(null);
          setFlowError(
            err instanceof Error ? err.message : 'Failed to build inferred static flow.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingFlow(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeRepository?.id, activeTab, flowEntryFile, flowRefreshNonce, analysis?.analyzedAt]);

  const handleSelectSymbol = useCallback((symbol: ExtractedSymbol) => {
    setSelectedSymbol((prev) => (prev?.id === symbol.id ? null : symbol));
  }, []);

  const filteredFiles = useMemo<FileAnalysisResult[]>(() => {
    if (!analysis) return [];
    const query = searchQuery.trim().toLowerCase();

    return analysis.files
      .filter((file) => languageFilter === 'all' || file.language === languageFilter)
      .map((file) => {
        const filteredSymbols = file.symbols.filter((sym) => {
          if (kindFilter === 'functions') {
            if (sym.kind === 'class') return false;
          } else if (kindFilter === 'classes') {
            if (sym.kind !== 'class' && sym.kind !== 'method') return false;
          }

          if (!query) return true;
          const haystack = [
            sym.name,
            sym.filePath,
            sym.parentName || '',
            sym.parameters.join(' '),
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(query);
        });

        return {
          ...file,
          symbols: filteredSymbols,
        };
      })
      .filter((file) => file.symbols.length > 0 || (Boolean(file.parseError) && !query));
  }, [analysis, searchQuery, languageFilter, kindFilter]);

  const visibleSymbolCount = useMemo(
    () => filteredFiles.reduce((acc, file) => acc + file.symbols.length, 0),
    [filteredFiles]
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 || languageFilter !== 'all' || kindFilter !== 'all';

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <SectionHeader
        title="Functions & Classes"
        description="Syntax-aware Tree-sitter extraction for JavaScript and Python. Select any symbol to inspect callers and usages, or open the inferred static flow."
        actions={
          activeRepository ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onReanalyze}
                disabled={loading || reanalyzing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
                <span>{reanalyzing ? 'Analyzing...' : 'Re-analyze'}</span>
              </button>
              <button
                type="button"
                onClick={onNavigateExplorer}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                Open Code Explorer
              </button>
            </div>
          ) : undefined
        }
      />

      {repositories.length === 0 ? (
        <EmptyState
          icon={Braces}
          title="No repository imported"
          description="Import a project .zip archive containing JavaScript or Python files to extract functions, classes, and methods."
          actionLabel="Import Repository"
          onAction={onNavigateImport}
        />
      ) : (
        <>
          {/* Repository Switcher & Summary Stats */}
          <div className="border border-slate-800 bg-[#11192C] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <label
                htmlFor="symbols-repo-select"
                className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0"
              >
                Repository
              </label>
              <select
                id="symbols-repo-select"
                value={activeRepository?.id || ''}
                onChange={(e) => onSelectRepository(e.target.value)}
                className="px-3 py-1.5 text-sm font-medium bg-[#0B1120] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500 max-w-xs truncate"
              >
                {repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
              </select>
            </div>

            {analysis && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 font-mono tabular-nums">
                <span>
                  <strong className="text-slate-100 font-semibold">
                    {analysis.functionCount}
                  </strong>{' '}
                  functions
                </span>
                <span aria-hidden="true" className="text-slate-700">
                  ·
                </span>
                <span>
                  <strong className="text-slate-100 font-semibold">
                    {analysis.classCount}
                  </strong>{' '}
                  classes
                </span>
                <span aria-hidden="true" className="text-slate-700">
                  ·
                </span>
                <span>
                  <strong className="text-slate-100 font-semibold">
                    {analysis.methodCount}
                  </strong>{' '}
                  methods
                </span>
                <span aria-hidden="true" className="text-slate-700">
                  ·
                </span>
                <span>
                  {analysis.supportedFilesCount} parsed / {analysis.skippedFilesCount} skipped
                </span>
                <span aria-hidden="true" className="text-slate-700 hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline">
                  Analyzed {formatRelativeDate(analysis.analyzedAt)}
                </span>
              </div>
            )}
          </div>

          {/* View Switcher: Symbols & Callers vs Inferred Static Flow */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Symbols view mode"
              className="inline-flex items-center p-1 bg-[#11192C] border border-slate-800 rounded-lg self-start"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'symbols'}
                onClick={() => setActiveTab('symbols')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'symbols'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Braces className="w-3.5 h-3.5" />
                <span>Symbols &amp; Callers</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'flow'}
                onClick={() => setActiveTab('flow')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'flow'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Inferred Static Flow</span>
              </button>
            </div>

            {activeTab === 'symbols' && (
              <div className="text-xs text-slate-400">
                Click a symbol to inspect callers · Click{' '}
                <span className="text-slate-300 font-medium">Open</span> to jump to its definition
              </div>
            )}
          </div>

          {activeTab === 'flow' ? (
            <InferredFlowPanel
              flow={flow}
              loading={loadingFlow || loading}
              error={flowError}
              entryFile={flowEntryFile}
              onChangeEntryFile={setFlowEntryFile}
              onRefresh={() => setFlowRefreshNonce((n) => n + 1)}
              onJumpToLocation={onNavigateToLocation}
            />
          ) : (
            <>
              {/* Search & Filter Controls */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search functions, classes, parameters, or files..."
                    aria-label="Search functions and classes"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-[#11192C] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Filter by language"
                    className="inline-flex items-center p-1 bg-[#11192C] border border-slate-800 rounded-lg"
                  >
                    {(
                      [
                        { id: 'all', label: 'All Languages' },
                        { id: 'javascript', label: 'JavaScript' },
                        { id: 'python', label: 'Python' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setLanguageFilter(tab.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          languageFilter === tab.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div
                    role="group"
                    aria-label="Filter by symbol kind"
                    className="inline-flex items-center p-1 bg-[#11192C] border border-slate-800 rounded-lg"
                  >
                    {(
                      [
                        { id: 'all', label: 'All Symbols' },
                        { id: 'functions', label: 'Functions' },
                        { id: 'classes', label: 'Classes & Methods' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setKindFilter(tab.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          kindFilter === tab.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Content States */}
              {error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-4 p-4 border border-rose-900/70 bg-rose-950/30 rounded-xl text-sm text-rose-200"
                >
                  <div className="flex items-center gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={onReanalyze}
                    className="px-3 py-1.5 text-xs font-medium bg-rose-900/50 hover:bg-rose-900 rounded-md whitespace-nowrap shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {loading ? (
                <div className="space-y-4">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="border border-slate-800 bg-[#11192C] rounded-xl p-5 space-y-3"
                    >
                      <div className="h-4 w-52 bg-slate-800 rounded animate-pulse" />
                      <div className="h-9 w-full bg-slate-800/60 rounded animate-pulse" />
                      <div className="h-9 w-full bg-slate-800/60 rounded animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : !analysis || analysis.supportedFilesCount === 0 ? (
                <EmptyState
                  icon={Braces}
                  title="No supported JavaScript or Python files"
                  description="Tree-sitter symbol extraction supports .js, .jsx, .mjs, .cjs, and .py source files. No supported files were found in this repository."
                  actionLabel="Open Code Explorer"
                  onAction={onNavigateExplorer}
                />
              ) : analysis.symbols.length === 0 ? (
                <EmptyState
                  icon={Braces}
                  title="No functions or classes detected"
                  description={`Parsed ${analysis.supportedFilesCount} supported source file(s), but no named functions, methods, or classes were found.`}
                  actionLabel="Open Code Explorer"
                  onAction={onNavigateExplorer}
                />
              ) : filteredFiles.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No matching functions or classes"
                  description="Try adjusting your search query or language and symbol kind filters."
                  actionLabel={hasActiveFilters ? 'Clear Filters' : undefined}
                  onAction={
                    hasActiveFilters
                      ? () => {
                          setSearchQuery('');
                          setLanguageFilter('all');
                          setKindFilter('all');
                        }
                      : undefined
                  }
                />
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                  <div
                    className={`${
                      selectedSymbol ? 'xl:col-span-7' : 'xl:col-span-12'
                    } space-y-4 min-w-0`}
                  >
                    <div className="text-xs text-slate-400 font-mono tabular-nums">
                      Showing {visibleSymbolCount} symbols across {filteredFiles.length}{' '}
                      {filteredFiles.length === 1 ? 'file' : 'files'}
                    </div>

                    {filteredFiles.map((file) => {
                      const { classGroups, standaloneSymbols } = groupFileSymbols(file.symbols);

                      return (
                        <section
                          key={file.filePath}
                          className="border border-slate-800 bg-[#11192C] rounded-xl overflow-hidden"
                        >
                          {/* File Group Header */}
                          <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-800 bg-[#0D1526]">
                            <button
                              type="button"
                              onClick={() => onNavigateToFile(file.filePath)}
                              className="flex items-center gap-2.5 min-w-0 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                            >
                              <FileCode2 className="w-4 h-4 text-blue-400 shrink-0" />
                              <span className="text-xs sm:text-sm font-mono font-medium text-slate-100 group-hover:text-blue-300 truncate transition-colors">
                                {file.filePath}
                              </span>
                            </button>

                            <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums shrink-0">
                              <span>{file.language === 'javascript' ? 'JavaScript' : 'Python'}</span>
                              <span aria-hidden="true" className="text-slate-700">
                                ·
                              </span>
                              <span>
                                {file.symbols.length}{' '}
                                {file.symbols.length === 1 ? 'symbol' : 'symbols'}
                              </span>
                            </div>
                          </div>

                          {file.parseError && (
                            <div className="px-5 py-2.5 border-b border-slate-800 bg-amber-950/20 text-xs text-amber-200">
                              {file.parseError}
                            </div>
                          )}

                          {/* Classes & Their Methods */}
                          <div className="divide-y divide-slate-800/80">
                            {classGroups.map(({ classSymbol, methods }) => {
                              const isSelected = selectedSymbol?.id === classSymbol.id;
                              return (
                                <div key={classSymbol.id}>
                                  <div
                                    className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                                      isSelected ? 'bg-blue-600/15' : 'hover:bg-slate-800/40'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handleSelectSymbol(classSymbol)}
                                      className="flex-1 flex items-center justify-between gap-4 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        <Box className="w-4 h-4 text-blue-400 shrink-0" />
                                        <span className="text-sm font-mono font-semibold text-slate-100 truncate">
                                          class {classSymbol.name}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums shrink-0">
                                        <span className="hidden sm:inline">
                                          {methods.length}{' '}
                                          {methods.length === 1 ? 'method' : 'methods'}
                                        </span>
                                        <span>
                                          L{classSymbol.startLine}–L{classSymbol.endLine}
                                        </span>
                                      </div>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onNavigateToSymbol(classSymbol)}
                                      aria-label={`Open ${classSymbol.name} in Code Explorer`}
                                      title="Open definition in Code Explorer"
                                      className="p-1.5 text-slate-400 hover:text-blue-300 hover:bg-slate-800 rounded transition-colors shrink-0"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  {methods.length > 0 && (
                                    <div className="divide-y divide-slate-800/50 bg-[#0D1526]/40 border-t border-slate-800/70">
                                      {methods.map((method) => {
                                        const isMethodSelected = selectedSymbol?.id === method.id;
                                        return (
                                          <div
                                            key={method.id}
                                            className={`pl-11 pr-5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                                              isMethodSelected
                                                ? 'bg-blue-600/15'
                                                : 'hover:bg-slate-800/40'
                                            }`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => handleSelectSymbol(method)}
                                              className="flex-1 flex items-center justify-between gap-4 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                                            >
                                              <div className="flex items-center gap-2.5 min-w-0">
                                                <FunctionSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                                <span className="text-xs sm:text-sm font-mono text-slate-200 truncate">
                                                  {method.name}
                                                  <span className="text-slate-400">
                                                    {formatParams(method.parameters)}
                                                  </span>
                                                </span>
                                              </div>

                                              <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums shrink-0">
                                                <span className="hidden sm:inline text-slate-500">
                                                  {formatKindLabel(method)}
                                                </span>
                                                <span>
                                                  L{method.startLine}–L{method.endLine}
                                                </span>
                                              </div>
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() => onNavigateToSymbol(method)}
                                              aria-label={`Open ${method.name} in Code Explorer`}
                                              title="Open definition in Code Explorer"
                                              className="p-1.5 text-slate-400 hover:text-blue-300 hover:bg-slate-800 rounded transition-colors shrink-0"
                                            >
                                              <ExternalLink className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            {/* Standalone & Nested Functions */}
                            {standaloneSymbols.map((symbol) => {
                              const isSelected = selectedSymbol?.id === symbol.id;
                              return (
                                <div
                                  key={symbol.id}
                                  className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                                    isSelected ? 'bg-blue-600/15' : 'hover:bg-slate-800/40'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleSelectSymbol(symbol)}
                                    className="flex-1 flex items-center justify-between gap-4 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <FunctionSquare className="w-4 h-4 text-blue-400 shrink-0" />
                                      <div className="min-w-0">
                                        <div className="text-xs sm:text-sm font-mono text-slate-100 truncate">
                                          {symbol.name}
                                          <span className="text-slate-400">
                                            {formatParams(symbol.parameters)}
                                          </span>
                                        </div>
                                        {symbol.parentName && (
                                          <div className="text-xs text-slate-500 font-mono mt-0.5 truncate">
                                            nested in {symbol.parentName}
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums shrink-0">
                                      <span className="hidden sm:inline text-slate-500">
                                        {formatKindLabel(symbol)}
                                      </span>
                                      <span>
                                        L{symbol.startLine}–L{symbol.endLine}
                                      </span>
                                      <ChevronRight
                                        className={`w-4 h-4 ${
                                          isSelected ? 'text-blue-400' : 'text-slate-600'
                                        }`}
                                      />
                                    </div>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => onNavigateToSymbol(symbol)}
                                    aria-label={`Open ${symbol.name} in Code Explorer`}
                                    title="Open definition in Code Explorer"
                                    className="p-1.5 text-slate-400 hover:text-blue-300 hover:bg-slate-800 rounded transition-colors shrink-0"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>

                  {/* Used In / Callers Inspector */}
                  {selectedSymbol && (
                    <aside
                      aria-label="Symbol Callers and Usages"
                      className="xl:col-span-5 border border-slate-800 bg-[#11192C] rounded-xl p-4 sm:p-5 xl:sticky xl:top-6 max-h-[calc(100vh-8rem)] overflow-y-auto"
                    >
                      <SymbolCallersPanel
                        symbol={selectedSymbol}
                        callers={callers}
                        loading={loadingCallers}
                        error={callersError}
                        onJumpToLocation={onNavigateToLocation}
                        onClose={() => setSelectedSymbol(null)}
                        onRetry={() => setCallersRetryNonce((n) => n + 1)}
                      />
                    </aside>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
