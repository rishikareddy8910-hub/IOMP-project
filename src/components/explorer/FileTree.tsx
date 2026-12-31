import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FileTreeNode } from '../../types/repository';

interface FileTreeProps {
  nodes: FileTreeNode[];
  selectedPath: string | null;
  onSelectFile: (filePath: string) => void;
}

function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query) return nodes;
  const lower = query.toLowerCase();

  const result: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.name.toLowerCase().includes(lower) || node.path.toLowerCase().includes(lower)) {
        result.push(node);
      }
    } else if (node.children) {
      const filteredChildren = filterTreeNodes(node.children, query);
      if (filteredChildren.length > 0 || node.name.toLowerCase().includes(lower)) {
        result.push({
          ...node,
          children: filteredChildren,
        });
      }
    }
  }
  return result;
}

interface TreeRowProps {
  node: FileTreeNode;
  depth: number;
  selectedPath: string | null;
  expandedDirs: Set<string>;
  forceExpand: boolean;
  onToggleDir: (dirPath: string) => void;
  onSelectFile: (filePath: string) => void;
}

function TreeRow({
  node,
  depth,
  selectedPath,
  expandedDirs,
  forceExpand,
  onToggleDir,
  onSelectFile,
}: TreeRowProps) {
  const isDirectory = node.type === 'directory';
  const isExpanded = forceExpand || expandedDirs.has(node.path);
  const isSelected = !isDirectory && selectedPath === node.path;

  return (
    <div>
      <button
        type="button"
        onClick={() => (isDirectory ? onToggleDir(node.path) : onSelectFile(node.path))}
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
        className={`w-full flex items-center gap-2 pr-3 py-1.5 text-left text-xs rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
          isSelected
            ? 'bg-blue-600/20 text-blue-300 font-medium'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100'
        }`}
      >
        {isDirectory ? (
          <>
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </>
        ) : (
          <>
            <span className="w-3.5 shrink-0" aria-hidden="true" />
            <FileCode2
              className={`w-3.5 h-3.5 shrink-0 ${
                isSelected ? 'text-blue-400' : 'text-slate-500'
              }`}
            />
          </>
        )}
        <span className="truncate font-mono">{node.name}</span>
      </button>

      {isDirectory && isExpanded && node.children && node.children.length > 0 && (
        <div>
          {node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expandedDirs={expandedDirs}
              forceExpand={forceExpand}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FileTree({ nodes, selectedPath, onSelectFile }: FileTreeProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const node of nodes) {
      if (node.type === 'directory') {
        initial.add(node.path);
      }
    }
    return initial;
  });

  const filteredNodes = useMemo(
    () => filterTreeNodes(nodes, filterQuery.trim()),
    [nodes, filterQuery]
  );

  function handleToggleDir(dirPath: string) {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-slate-800">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter files in repository"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0B1120] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredNodes.length === 0 ? (
          <div className="px-3 py-6 text-xs text-slate-500 text-center">
            No files matched your filter.
          </div>
        ) : (
          filteredNodes.map((node) => (
            <TreeRow
              key={node.path}
              node={node}
              depth={0}
              selectedPath={selectedPath}
              expandedDirs={expandedDirs}
              forceExpand={filterQuery.trim().length > 0}
              onToggleDir={handleToggleDir}
              onSelectFile={onSelectFile}
            />
          ))
        )}
      </div>
    </div>
  );
}
