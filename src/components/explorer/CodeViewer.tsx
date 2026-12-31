import { AlertCircle, Check, Copy, FileCode2, FileWarning } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileContentResponse } from '../../types/repository';
import { formatBytes } from '../../utils/format';

export interface LineRange {
  startLine: number;
  endLine: number;
}

interface CodeViewerProps {
  file: FileContentResponse | null;
  loading: boolean;
  error: string | null;
  highlightedRange?: LineRange | null;
}

export function CodeViewer({ file, loading, error, highlightedRange }: CodeViewerProps) {
  const [copied, setCopied] = useState(false);
  const targetRowRef = useRef<HTMLTableRowElement | null>(null);

  const lines = useMemo(() => {
    if (!file || file.isBinary || file.content === null) return [];
    return file.content.split(/\r?\n/);
  }, [file]);

  useEffect(() => {
    if (!highlightedRange || loading || !file || file.isBinary) return;
    const el = targetRowRef.current;
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [highlightedRange, file, loading]);

  async function handleCopy() {
    if (!file?.content) return;
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  if (loading) {
    return (
      <div className="flex-1 flex flex-col p-6 space-y-3 bg-[#0B1120]">
        <div className="h-4 w-56 bg-slate-800 rounded animate-pulse" />
        <div className="h-3.5 w-full bg-slate-800/70 rounded animate-pulse" />
        <div className="h-3.5 w-5/6 bg-slate-800/70 rounded animate-pulse" />
        <div className="h-3.5 w-4/6 bg-slate-800/70 rounded animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 bg-[#0B1120]">
        <div className="flex items-center gap-2.5 text-sm text-rose-300">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      </div>
    );
  }

  if (!file) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#0B1120]">
        <FileCode2 className="w-8 h-8 text-slate-600 mb-3" />
        <p className="text-sm font-medium text-slate-300">Select a file to inspect</p>
        <p className="text-xs text-slate-500 mt-1 max-w-sm">
          Choose any source file from the repository tree on the left to view its contents with line
          numbers.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#0B1120]">
      {/* File Metadata Header */}
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-800 bg-[#0F172A] shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-mono text-slate-200 truncate">{file.path}</div>
          <div className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {file.language} · {file.isBinary ? 'Binary / Large File' : `${file.lineCount} lines`} ·{' '}
            {formatBytes(file.size)}
            {highlightedRange
              ? ` · Highlighting L${highlightedRange.startLine}–L${highlightedRange.endLine}`
              : ''}
          </div>
        </div>

        {!file.isBinary && file.content !== null && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Source Lines */}
      {file.isBinary ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <FileWarning className="w-7 h-7 text-slate-500 mb-2.5" />
          <p className="text-sm font-medium text-slate-300">Binary or oversized file</p>
          <p className="text-xs text-slate-500 mt-1">
            Preview is skipped for binary assets and files larger than 2 MB.
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-auto font-mono text-[13px] leading-6">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => {
                const lineNumber = idx + 1;
                const isHighlighted =
                  highlightedRange !== null &&
                  highlightedRange !== undefined &&
                  lineNumber >= highlightedRange.startLine &&
                  lineNumber <= highlightedRange.endLine;
                const isScrollTarget =
                  highlightedRange !== null &&
                  highlightedRange !== undefined &&
                  lineNumber === highlightedRange.startLine;

                return (
                  <tr
                    key={idx}
                    ref={isScrollTarget ? targetRowRef : undefined}
                    className={
                      isHighlighted
                        ? 'bg-blue-500/15 hover:bg-blue-500/20'
                        : 'hover:bg-slate-800/30'
                    }
                  >
                    <td
                      className={`w-12 min-w-[3rem] px-3 text-right select-none tabular-nums align-top border-r border-slate-800/80 ${
                        isHighlighted ? 'text-blue-300 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {lineNumber}
                    </td>
                    <td className="pl-4 pr-6 text-slate-200 whitespace-pre align-top">
                      {line.length > 0 ? line : ' '}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
