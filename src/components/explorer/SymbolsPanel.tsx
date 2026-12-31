import { AlertCircle, Box, Braces, FunctionSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchSymbolCallers } from '../../services/api';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  SymbolCallersResponse,
} from '../../types/repository';
import { SymbolCallersPanel } from '../symbols/SymbolCallersPanel';
import type { LineRange } from './CodeViewer';

interface SymbolsPanelProps {
  repositoryId: string | null;
  activeFilePath: string | null;
  activeLanguage?: string;
  fileAnalysis: FileAnalysisResult | null;
  loading: boolean;
  error: string | null;
  highlightedRange?: LineRange | null;
  onSelectSymbol: (symbol: ExtractedSymbol) => void;
  onJumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
}

function formatSignature(symbol: ExtractedSymbol): string {
  if (symbol.kind === 'class') return `class ${symbol.name}`;
  return `${symbol.name}(${symbol.parameters.join(', ')})`;
}

export function SymbolsPanel({
  repositoryId,
  activeFilePath,
  activeLanguage,
  fileAnalysis,
  loading,
  error,
  highlightedRange,
  onSelectSymbol,
  onJumpToLocation,
}: SymbolsPanelProps) {
  const symbols = fileAnalysis?.symbols ?? [];
  const [selectedSymbol, setSelectedSymbol] = useState<ExtractedSymbol | null>(null);
  const [callers, setCallers] = useState<SymbolCallersResponse | null>(null);
  const [loadingCallers, setLoadingCallers] = useState(false);
  const [callersError, setCallersError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Clear selection when file or repo changes
  useEffect(() => {
    setSelectedSymbol(null);
    setCallers(null);
    setCallersError(null);
  }, [repositoryId, activeFilePath]);

  useEffect(() => {
    if (!repositoryId || !selectedSymbol) return;
    let cancelled = false;
    setLoadingCallers(true);
    setCallersError(null);

    fetchSymbolCallers(repositoryId, {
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
            err instanceof Error ? err.message : 'Failed to load symbol callers.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCallers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repositoryId, selectedSymbol?.id, retryNonce]);

  return (
    <div className="flex flex-col h-full bg-[#0D1526] min-h-0">
      <div className="px-4 py-3 border-b border-slate-800 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-slate-200">Functions &amp; Classes</h2>
          {fileAnalysis && (
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {symbols.length}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500 mt-0.5 truncate font-mono">
          {activeFilePath ? `${activeFilePath} · ${activeLanguage || 'File'}` : 'No file selected'}
        </p>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-9 bg-slate-800/60 rounded-md animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="p-4 flex items-start gap-2 text-xs text-rose-300">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : !activeFilePath ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Braces className="w-5 h-5 text-slate-600 mb-2.5" />
          <p className="text-xs text-slate-400">Select a file to inspect its symbols.</p>
        </div>
      ) : !fileAnalysis ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Braces className="w-5 h-5 text-slate-600 mb-2.5" />
          <p className="text-xs font-medium text-slate-300">Unsupported file type</p>
          <p className="text-xs text-slate-500 mt-1 max-w-[220px] leading-relaxed">
            Symbol extraction currently supports JavaScript (.js, .jsx, .mjs, .cjs) and Python
            (.py) files.
          </p>
        </div>
      ) : symbols.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Braces className="w-5 h-5 text-slate-600 mb-2.5" />
          <p className="text-xs font-medium text-slate-300">No symbols found</p>
          <p className="text-xs text-slate-500 mt-1 max-w-[220px] leading-relaxed">
            No named functions, methods, or classes were detected in this file.
          </p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          <div
            className={`${
              selectedSymbol ? 'max-h-[45%] border-b border-slate-800' : 'flex-1'
            } overflow-y-auto p-2 space-y-1`}
          >
            {fileAnalysis.parseError && (
              <div className="mx-1 mb-2 px-2.5 py-2 rounded-md border border-amber-900/60 bg-amber-950/30 text-[11px] text-amber-200">
                {fileAnalysis.parseError}
              </div>
            )}

            {symbols.map((symbol) => {
              const isSelected = selectedSymbol?.id === symbol.id;
              const isHighlighted =
                highlightedRange?.startLine === symbol.startLine &&
                highlightedRange?.endLine === symbol.endLine;
              const isActive = isSelected || isHighlighted;
              const isNested = Boolean(symbol.parentName);

              return (
                <button
                  key={symbol.id}
                  type="button"
                  onClick={() => {
                    onSelectSymbol(symbol);
                    setSelectedSymbol((prev) => (prev?.id === symbol.id ? null : symbol));
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                    isActive
                      ? 'bg-blue-600/20 text-blue-200'
                      : 'hover:bg-slate-800/70 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {symbol.kind === 'class' ? (
                        <Box className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      ) : (
                        <FunctionSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="text-xs font-mono truncate">{formatSignature(symbol)}</span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                      L{symbol.startLine}–{symbol.endLine}
                    </span>
                  </div>
                  <div className="mt-0.5 pl-5 text-[11px] text-slate-500 truncate">
                    {symbol.kind === 'arrow_function'
                      ? 'Arrow function'
                      : symbol.kind.charAt(0).toUpperCase() + symbol.kind.slice(1)}
                    {isNested ? ` · in ${symbol.parentName}` : ''}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedSymbol && (
            <div className="flex-1 min-h-0 bg-[#0F172A]/70">
              <SymbolCallersPanel
                symbol={selectedSymbol}
                callers={callers}
                loading={loadingCallers}
                error={callersError}
                onJumpToLocation={onJumpToLocation}
                onClose={() => setSelectedSymbol(null)}
                onRetry={() => setRetryNonce((n) => n + 1)}
                compact
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
