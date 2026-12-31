import {
  AlertCircle,
  ArrowUpRight,
  Box,
  CornerDownRight,
  FileCode2,
  FunctionSquare,
  Loader2,
  MapPin,
  X,
} from 'lucide-react';
import type {
  ExtractedSymbol,
  SymbolCallersResponse,
  SymbolReferenceKind,
} from '../../types/repository';

interface SymbolCallersPanelProps {
  symbol: ExtractedSymbol | null;
  callers: SymbolCallersResponse | null;
  loading: boolean;
  error: string | null;
  onJumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  onClose?: () => void;
  onRetry?: () => void;
  compact?: boolean;
}

function formatUsageKind(kind: SymbolReferenceKind): string {
  switch (kind) {
    case 'call':
      return 'Call';
    case 'new_call':
      return 'Constructor';
    case 'import':
      return 'Import';
    case 'export':
      return 'Export';
    case 'text_match':
      return 'Text match';
    default:
      return 'Reference';
  }
}

function usageKindTextClass(kind: SymbolReferenceKind): string {
  switch (kind) {
    case 'call':
    case 'new_call':
      return 'text-blue-300';
    case 'import':
      return 'text-sky-300';
    case 'export':
      return 'text-emerald-300';
    case 'text_match':
      return 'text-amber-300';
    default:
      return 'text-slate-400';
  }
}

export function SymbolCallersPanel({
  symbol,
  callers,
  loading,
  error,
  onJumpToLocation,
  onClose,
  onRetry,
  compact = false,
}: SymbolCallersPanelProps) {
  if (!symbol) {
    return (
      <div className="p-5 text-center space-y-2">
        <CornerDownRight className="w-5 h-5 text-slate-600 mx-auto" />
        <p className="text-xs font-medium text-slate-300">Select a symbol to inspect usages</p>
        <p className="text-xs text-slate-500 leading-relaxed">
          View its definition location separately from all callers, imports, and references.
        </p>
      </div>
    );
  }

  const definition = callers?.definition ?? symbol;
  const usages = callers?.usages ?? [];

  return (
    <div className={`flex flex-col ${compact ? 'h-full min-h-0' : 'space-y-4'}`}>
      {/* Selected Symbol Header */}
      <div
        className={`flex items-start justify-between gap-2 ${
          compact ? 'px-3 py-2.5 border-b border-slate-800 shrink-0' : ''
        }`}
      >
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-blue-400 uppercase tracking-wider">
            Used In / Callers
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
            {symbol.kind === 'class' ? (
              <Box className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            ) : (
              <FunctionSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <h3
              className={`${
                compact ? 'text-xs' : 'text-sm'
              } font-mono font-semibold text-slate-100 truncate`}
            >
              {symbol.kind === 'class'
                ? `class ${symbol.name}`
                : `${symbol.name}(${symbol.parameters.join(', ')})`}
            </h3>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close callers panel"
            className="p-1 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className={compact ? 'flex-1 overflow-y-auto p-3 space-y-3' : 'space-y-4'}>
        {/* Definition Location (clearly separated from callers) */}
        <div className="rounded-lg border border-slate-800 bg-[#0B1120] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
              <MapPin className="w-3 h-3 shrink-0" />
              <span>Definition</span>
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              L{definition.startLine}–L{definition.endLine}
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              onJumpToLocation(definition.filePath, definition.startLine, definition.endLine)
            }
            className="w-full flex items-center justify-between gap-2 text-left text-xs font-mono text-slate-200 hover:text-blue-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
          >
            <span className="truncate flex items-center gap-1.5 min-w-0">
              <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{definition.filePath}</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          </button>
        </div>

        {/* Summary Line */}
        {callers && !loading && !error && (
          <div className="text-[11px] font-mono tabular-nums text-slate-400">
            {callers.callCount} {callers.callCount === 1 ? 'call' : 'calls'} ·{' '}
            {callers.referenceCount}{' '}
            {callers.referenceCount === 1 ? 'other ref' : 'other refs'} ·{' '}
            {callers.filesSearched} files scanned
          </div>
        )}

        {/* Loading / Error / Empty / Results */}
        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
            <span>Scanning AST references...</span>
          </div>
        ) : error ? (
          <div className="rounded-lg border border-rose-900/70 bg-rose-950/30 p-3 space-y-2 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-2.5 py-1 text-[11px] font-medium bg-rose-900/60 hover:bg-rose-900 rounded"
              >
                Retry
              </button>
            )}
          </div>
        ) : usages.length === 0 ? (
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1120] p-3.5 text-xs text-slate-400 leading-relaxed">
            No callers, imports, or other references found for{' '}
            <span className="font-mono text-slate-200">{symbol.name}</span> outside its definition.
          </div>
        ) : (
          <div className="space-y-2">
            {callers && callers.usedFallbackFiles > 0 && (
              <p className="text-[11px] text-amber-300/90 leading-relaxed">
                Text fallback used in {callers.usedFallbackFiles} file(s) with syntax errors.
              </p>
            )}

            <div className="divide-y divide-slate-800/80 border border-slate-800/90 rounded-lg bg-[#0B1120] overflow-hidden">
              {usages.map((usage) => (
                <button
                  key={usage.id}
                  type="button"
                  onClick={() => onJumpToLocation(usage.filePath, usage.line, usage.line)}
                  className="w-full text-left px-3 py-2.5 hover:bg-slate-800/50 transition-colors space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-slate-200 truncate min-w-0">
                      {usage.filePath}
                      <span className="text-slate-500">:{usage.line}</span>
                    </span>
                    <span className={`shrink-0 ${usageKindTextClass(usage.kind)}`}>
                      {formatUsageKind(usage.kind)}
                    </span>
                  </div>

                  {usage.snippet && (
                    <pre className="text-[11px] font-mono text-slate-400 whitespace-pre-wrap break-all leading-4">
                      {usage.snippet}
                    </pre>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 font-mono">
                    <span className="truncate">
                      {usage.callerName
                        ? `in ${usage.callerName}()`
                        : 'module top-level'}
                      {usage.isDefinitionFile ? ' · same file' : ''}
                    </span>
                    <span className="shrink-0">
                      {usage.matchMethod === 'text_fallback' ? 'text' : 'AST'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
