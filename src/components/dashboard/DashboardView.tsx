import {
  AlertCircle,
  CheckCircle2,
  FolderGit2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { HealthResponse, RepositorySummary } from '../../types/repository';
import {
  formatBytes,
  formatRelativeDate,
  formatTopLanguages,
} from '../../utils/format';
import { EmptyState } from '../common/EmptyState';
import { SectionHeader } from '../common/SectionHeader';

interface DashboardViewProps {
  repositories: RepositorySummary[];
  loadingRepos: boolean;
  repoError: string | null;
  health: HealthResponse | null;
  healthError: string | null;
  checkingHealth: boolean;
  onRefreshHealth: () => void;
  onOpenRepository: (repoId: string) => void;
  onDeleteRepository: (repoId: string) => Promise<void>;
  onNavigateImport: () => void;
}

export function DashboardView({
  repositories,
  loadingRepos,
  repoError,
  health,
  healthError,
  checkingHealth,
  onRefreshHealth,
  onOpenRepository,
  onDeleteRepository,
  onNavigateImport,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredRepositories = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return repositories;
    return repositories.filter(
      (repo) =>
        repo.name.toLowerCase().includes(query) ||
        (repo.originalFilename?.toLowerCase().includes(query) ?? false)
    );
  }, [repositories, searchQuery]);

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await onDeleteRepository(id);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <SectionHeader
        title="Repository Dashboard"
        description="Manage imported codebases, inspect source trees, and verify backend connectivity."
        actions={
          <button
            type="button"
            onClick={onNavigateImport}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <Upload className="w-4 h-4" />
            <span>Upload ZIP Archive</span>
          </button>
        }
      />

      {/* Backend Health Connection Row */}
      <section
        aria-label="Backend Connection"
        className="border border-slate-800 bg-[#11192C] rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
      >
        <div className="space-y-1">
          <div className="text-xs font-medium text-slate-400">Backend API Connection</div>
          <div className="flex items-center gap-2.5">
            {health ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span className="text-sm font-semibold text-slate-100">
                  Connected — {health.service}
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span className="text-sm font-semibold text-slate-100">
                  {healthError || 'Checking backend health...'}
                </span>
              </>
            )}
          </div>
          {health && (
            <div className="text-xs text-slate-400 font-mono tabular-nums">
              Endpoint: /api/health · Uptime: {health.uptimeSeconds}s · Checked:{' '}
              {formatRelativeDate(health.timestamp)}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onRefreshHealth}
          disabled={checkingHealth}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          <span>{checkingHealth ? 'Checking...' : 'Check Health'}</span>
        </button>
      </section>

      {/* Recent Repositories Section */}
      <section aria-label="Recent Repositories" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Recent Repositories</h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {repositories.length} {repositories.length === 1 ? 'repository' : 'repositories'}{' '}
              available in workspace
            </p>
          </div>

          {repositories.length > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter repositories..."
                aria-label="Filter repositories"
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#11192C] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          )}
        </div>

        {repoError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 p-4 border border-rose-900/70 bg-rose-950/30 rounded-xl text-sm text-rose-200"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{repoError}</span>
          </div>
        )}

        {loadingRepos ? (
          <div className="border border-slate-800 bg-[#11192C] rounded-xl overflow-hidden divide-y divide-slate-800">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-12 px-5 flex items-center justify-between gap-4">
                <div className="h-3.5 w-48 bg-slate-800 rounded animate-pulse" />
                <div className="h-3.5 w-32 bg-slate-800 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : repositories.length === 0 ? (
          <EmptyState
            icon={FolderGit2}
            title="No repositories imported yet"
            description="Upload a project .zip archive to browse its directory tree and inspect source files with line numbers."
            actionLabel="Import Repository"
            onAction={onNavigateImport}
          />
        ) : filteredRepositories.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching repositories"
            description={`No imported repositories matched "${searchQuery}".`}
            actionLabel="Clear Filter"
            onAction={() => setSearchQuery('')}
          />
        ) : (
          <div className="border border-slate-800 bg-[#11192C] rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 px-5">Repository</th>
                  <th className="py-3 px-4">Source</th>
                  <th className="py-3 px-4 text-right">Files</th>
                  <th className="py-3 px-4 text-right">Archive Size</th>
                  <th className="py-3 px-4">Detected Files</th>
                  <th className="py-3 px-4 text-right">Imported</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredRepositories.map((repo) => (
                  <tr
                    key={repo.id}
                    className="hover:bg-slate-800/40 transition-colors h-12"
                  >
                    <td className="py-2.5 px-5 font-medium text-slate-100">
                      <button
                        type="button"
                        onClick={() => onOpenRepository(repo.id)}
                        className="hover:text-blue-400 transition-colors text-left focus-visible:outline-none focus-visible:underline"
                      >
                        {repo.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-400 font-mono">
                      {repo.sourceType === 'zip' ? 'ZIP Archive' : 'GitHub'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {repo.fileCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {formatBytes(repo.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-400 max-w-[220px] truncate">
                      {formatTopLanguages(repo.languages)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
                      {formatRelativeDate(repo.uploadedAt)}
                    </td>
                    <td className="py-2.5 px-5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenRepository(repo.id)}
                          className="px-3 py-1.5 text-xs font-medium text-blue-300 hover:text-white bg-blue-600/15 hover:bg-blue-600 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                        >
                          Explore
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(repo.id)}
                          disabled={deletingId === repo.id}
                          aria-label={`Delete ${repo.name}`}
                          className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-md transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
