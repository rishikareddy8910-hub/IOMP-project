import {
  AlertCircle,
  ArrowRight,
  GitBranch,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { InferredStaticFlowResponse } from '../../types/repository';

interface InferredFlowPanelProps {
  flow: InferredStaticFlowResponse | null;
  loading: boolean;
  error: string | null;
  entryFile: string;
  onChangeEntryFile: (entryFile: string) => void;
  onRefresh: () => void;
  onJumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  compact?: boolean;
}

export function InferredFlowPanel({
  flow,
  loading,
  error,
  entryFile,
  onChangeEntryFile,
  onRefresh,
  onJumpToLocation,
  compact = false,
}: InferredFlowPanelProps) {
  const availableFiles = flow?.availableFiles ?? [];
  const steps = flow?.steps ?? [];

  return (
    <section
      aria-label="Inferred Static Flow"
      className="border border-slate-800 bg-[#11192C] rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-[#0D1526] flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">Inferred Static Flow</h2>
            <span className="text-[11px] font-mono text-slate-400">
              · Static analysis only
            </span>
          </div>
          <p className="text-xs text-slate-400 flex items-start gap-1.5 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
            <span>
              {flow?.disclaimer ||
                'Inferred static flow derived from AST call sites and resolved imports. Does not execute source code or trace runtime branches.'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <label
              htmlFor={compact ? 'flow-entry-compact' : 'flow-entry-select'}
              className="text-xs text-slate-400 whitespace-nowrap"
            >
              Entry file
            </label>
            <select
              id={compact ? 'flow-entry-compact' : 'flow-entry-select'}
              value={entryFile}
              onChange={(e) => onChangeEntryFile(e.target.value)}
              disabled={loading || availableFiles.length === 0}
              className="px-2.5 py-1.5 text-xs font-mono bg-[#0B1120] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-blue-500 max-w-[220px] truncate disabled:opacity-50"
            >
              <option value="">All detected entries</option>
              {availableFiles.map((file) => (
                <option key={file} value={file}>
                  {file}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className={compact ? 'p-4' : 'p-5'}>
        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
            <span>Building inferred static call flow...</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="p-3.5 rounded-lg border border-rose-900/70 bg-rose-950/30 flex items-center justify-between gap-3 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="px-2.5 py-1 bg-rose-900/60 hover:bg-rose-900 rounded whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        ) : steps.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <p className="text-xs font-medium text-slate-300">
              No static call relationships detected
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {entryFile
                ? `No calls to known repository symbols were found starting from ${entryFile}. Try selecting "All detected entries".`
                : 'No calls between extracted JavaScript or Python symbols were matched in this repository.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-400">
              <span>
                {steps.length} inferred {steps.length === 1 ? 'call step' : 'call steps'} ·{' '}
                {flow?.nodes.length ?? 0} symbols involved
              </span>
              {flow && flow.entryPoints.length > 0 && (
                <span>
                  {flow.entryPoints.length} entry{' '}
                  {flow.entryPoints.length === 1 ? 'point' : 'points'}
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-800/80 border border-slate-800/90 bg-[#0B1120] rounded-lg overflow-hidden">
              {steps.map((step, idx) => (
                <div
                  key={`${step.fromFile}:${step.fromSymbol}->${step.toFile}:${step.toSymbol}@${step.callLine}-${idx}`}
                  className="px-3.5 py-3 flex flex-col gap-1.5 hover:bg-slate-800/30 transition-colors"
                  style={{ paddingLeft: `${Math.min(step.depth, 4) * 16 + 14}px` }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs font-mono">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-slate-500 tabular-nums mr-1">
                        {idx + 1}.
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToLocation(step.fromFile, step.callLine, step.callLine)
                        }
                        className="text-slate-200 hover:text-blue-300 transition-colors truncate"
                      >
                        {step.fromSymbol}
                        <span className="text-slate-500">
                          {' '}
                          ({step.fromFile}:{step.callLine})
                        </span>
                      </button>

                      <ArrowRight className="w-3.5 h-3.5 text-blue-400 shrink-0" />

                      <button
                        type="button"
                        onClick={() =>
                          onJumpToLocation(step.toFile, step.targetLine, step.targetLine)
                        }
                        className="text-blue-300 hover:text-blue-200 transition-colors truncate"
                      >
                        {step.toSymbol}
                        <span className="text-slate-500">
                          {' '}
                          ({step.toFile}:{step.targetLine})
                        </span>
                      </button>
                    </div>

                    <div className="text-[11px] text-slate-400 shrink-0">
                      {step.crossFile ? 'Cross-file' : 'Same file'}
                      {step.matchConfidence === 'name_match' ? ' · name match' : ''}
                    </div>
                  </div>

                  {step.snippet && (
                    <pre className="text-[11px] font-mono text-slate-400 whitespace-pre-wrap break-all pl-5 leading-4">
                      {step.snippet}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
