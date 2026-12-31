import { FolderGit2 } from 'lucide-react';
import { useMemo } from 'react';
import type {
  ExtractedSymbol,
  FileContentResponse,
  RepositoryAnalysis,
  RepositoryDetail,
  RepositorySummary,
} from '../../types/repository';
import { EmptyState } from '../common/EmptyState';
import { CodeViewer, type LineRange } from './CodeViewer';
import { FileTree } from './FileTree';
import { SymbolsPanel } from './SymbolsPanel';

interface ExplorerViewProps {
  repositories: RepositorySummary[];
  activeRepository: RepositoryDetail | null;
  loadingRepo: boolean;
  selectedFilePath: string | null;
  fileContent: FileContentResponse | null;
  loadingFile: boolean;
  fileError: string | null;
  analysis: RepositoryAnalysis | null;
  loadingAnalysis: boolean;
  analysisError: string | null;
  highlightedRange: LineRange | null;
  onSelectRepository: (repoId: string) => void;
  onSelectFile: (filePath: string) => void;
  onSelectSymbolInFile: (symbol: ExtractedSymbol) => void;
  onJumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  onNavigateImport: () => void;
}

export function ExplorerView({
  repositories,
  activeRepository,
  loadingRepo,
  selectedFilePath,
  fileContent,
  loadingFile,
  fileError,
  analysis,
  loadingAnalysis,
  analysisError,
  highlightedRange,
  onSelectRepository,
  onSelectFile,
  onSelectSymbolInFile,
  onJumpToLocation,
  onNavigateImport,
}: ExplorerViewProps) {
  const activeFileAnalysis = useMemo(() => {
    if (!analysis || !selectedFilePath) return null;
    return analysis.files.find((item) => item.filePath === selectedFilePath) ?? null;
  }, [analysis, selectedFilePath]);

  if (!activeRepository && !loadingRepo) {
    return (
      <div className="max-w-4xl mx-auto pt-4">
        <EmptyState
          icon={FolderGit2}
          title={
            repositories.length === 0
              ? 'No repository available to explore'
              : 'Select a repository to explore'
          }
          description={
            repositories.length === 0
              ? 'Import a project .zip archive first to browse its directory tree and inspect source code.'
              : 'Choose one of your imported repositories from the Dashboard or import a new archive.'
          }
          actionLabel="Import Repository"
          onAction={onNavigateImport}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-5.5rem)] border border-slate-800 rounded-xl overflow-hidden bg-[#11192C]">
      {/* Workspace Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-[#0D1526] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <label htmlFor="explorer-repo-select" className="text-xs font-medium text-slate-400">
            Repository
          </label>
          <select
            id="explorer-repo-select"
            value={activeRepository?.id || ''}
            onChange={(e) => onSelectRepository(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-[#0B1120] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-blue-500"
          >
            {repositories.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.name}
              </option>
            ))}
          </select>
        </div>

        {activeRepository && (
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {activeRepository.fileCount} files · {activeRepository.directoryCount} folders
          </div>
        )}
      </div>

      {/* 3-Pane Explorer Layout */}
      {loadingRepo || !activeRepository ? (
        <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
          Loading repository structure...
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* File & Folder Tree */}
          <div className="w-64 xl:w-72 border-r border-slate-800 bg-[#0D1526] shrink-0 min-h-0">
            <FileTree
              nodes={activeRepository.tree}
              selectedPath={selectedFilePath}
              onSelectFile={onSelectFile}
            />
          </div>

          {/* Source Code Viewer */}
          <div className="flex-1 flex min-w-0 min-h-0">
            <CodeViewer
              file={fileContent}
              loading={loadingFile}
              error={fileError}
              highlightedRange={highlightedRange}
            />
          </div>

          {/* Functions & Classes Outline */}
          <div className="hidden xl:block w-80 border-l border-slate-800 shrink-0 min-h-0">
            <SymbolsPanel
              repositoryId={activeRepository.id}
              activeFilePath={selectedFilePath}
              activeLanguage={fileContent?.language}
              fileAnalysis={activeFileAnalysis}
              loading={loadingAnalysis}
              error={analysisError}
              highlightedRange={highlightedRange}
              onSelectSymbol={onSelectSymbolInFile}
              onJumpToLocation={onJumpToLocation}
            />
          </div>
        </div>
      )}
    </div>
  );
}
