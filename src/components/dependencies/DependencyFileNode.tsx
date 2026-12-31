import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowDownLeft, ArrowUpRight, ExternalLink, FileCode2 } from 'lucide-react';
import type { DependencyNode } from '../../types/repository';
import { splitFilePath } from './graphLayout';

export interface DependencyNodeData extends Record<string, unknown> {
  dependencyNode: DependencyNode;
  highlightState: 'default' | 'selected' | 'connected' | 'dimmed';
  connectionRole?: 'incoming' | 'outgoing' | 'both' | null;
  onOpenFile: (filePath: string) => void;
}

export type DependencyFlowNode = Node<DependencyNodeData, 'dependencyFile'>;

export function DependencyFileNode({ data }: NodeProps<DependencyFlowNode>) {
  const { dependencyNode, highlightState, connectionRole, onOpenFile } = data;
  const { fileName, folderPath } = splitFilePath(dependencyNode.filePath);
  const languageLabel = dependencyNode.language === 'javascript' ? 'JavaScript' : 'Python';

  const containerClasses = (() => {
    switch (highlightState) {
      case 'selected':
        return 'border-blue-500 bg-[#142038] ring-2 ring-blue-500/35 opacity-100';
      case 'connected':
        return 'border-blue-400/70 bg-[#121D33] opacity-100';
      case 'dimmed':
        return 'border-slate-800/80 bg-[#0D1526] opacity-40';
      default:
        return 'border-slate-700/90 bg-[#11192C] hover:border-slate-600 opacity-100';
    }
  })();

  const roleText =
    connectionRole === 'both'
      ? 'Incoming & Outgoing'
      : connectionRole === 'incoming'
        ? 'Imports selected'
        : connectionRole === 'outgoing'
          ? 'Imported by selected'
          : null;

  return (
    <div
      className={`w-[264px] rounded-xl border transition-all select-none ${containerClasses}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-slate-400 !border-2 !border-[#0B1120]"
      />

      <div className="px-3.5 py-3 space-y-2">
        {/* Header: File Name + Direct Open Action */}
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFile(dependencyNode.filePath);
            }}
            title={`Open ${dependencyNode.filePath} in Code Explorer`}
            className="flex items-center gap-2 min-w-0 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
          >
            <FileCode2 className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="text-sm font-mono font-semibold text-slate-100 group-hover:text-blue-300 truncate transition-colors">
              {fileName}
            </span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFile(dependencyNode.filePath);
            }}
            aria-label={`Open ${dependencyNode.filePath} in Code Explorer`}
            title="Open in Code Explorer"
            className="p-1 text-slate-400 hover:text-blue-300 hover:bg-slate-800/80 rounded transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Relative Folder Path & Language */}
        <div className="flex items-center justify-between gap-2 text-xs font-mono">
          <span className="text-slate-400 truncate" title={folderPath}>
            {folderPath}
          </span>
          <span
            className={`shrink-0 ${
              dependencyNode.language === 'javascript' ? 'text-blue-300' : 'text-emerald-300'
            }`}
          >
            {languageLabel}
          </span>
        </div>

        {/* Footer: Incoming & Outgoing Counts */}
        <div className="pt-2 border-t border-slate-800/90 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex items-center gap-1 text-slate-300"
              title="Incoming dependencies"
            >
              <ArrowDownLeft className="w-3.5 h-3.5 text-slate-400" />
              <span>{dependencyNode.incomingCount} in</span>
            </span>
            <span
              className="inline-flex items-center gap-1 text-slate-300"
              title="Outgoing dependencies"
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-blue-400" />
              <span>{dependencyNode.outgoingCount} out</span>
            </span>
          </div>

          {roleText && (
            <span className="text-[11px] font-sans font-medium text-blue-300 truncate">
              {roleText}
            </span>
          )}
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-blue-400 !border-2 !border-[#0B1120]"
      />
    </div>
  );
}
