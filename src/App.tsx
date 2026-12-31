import { useCallback, useEffect, useState } from 'react';
import { AssistantView } from './components/assistant/AssistantView';
import { DashboardView } from './components/dashboard/DashboardView';
import { DependenciesView } from './components/dependencies/DependenciesView';
import type { LineRange } from './components/explorer/CodeViewer';
import { ExplorerView } from './components/explorer/ExplorerView';
import { ImportView } from './components/import/ImportView';
import { Sidebar, type NavSection } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { SymbolsView } from './components/symbols/SymbolsView';
import {
  deleteRepository,
  fetchHealth,
  fetchRepositories,
  fetchRepositoryAnalysis,
  fetchRepositoryDependencies,
  fetchRepositoryDetail,
  fetchRepositoryFile,
  triggerDependencyAnalysis,
  triggerRepositoryAnalysis,
} from './services/api';
import type {
  ExtractedSymbol,
  FileContentResponse,
  FileTreeNode,
  HealthResponse,
  RepositoryAnalysis,
  RepositoryDependencies,
  RepositoryDetail,
  RepositorySummary,
} from './types/repository';

function findFirstFile(nodes: FileTreeNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'file') return node.path;
    if (node.type === 'directory' && node.children) {
      const nested = findFirstFile(node.children);
      if (nested) return nested;
    }
  }
  return null;
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [repositories, setRepositories] = useState<RepositorySummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [repoError, setRepoError] = useState<string | null>(null);

  const [activeRepository, setActiveRepository] = useState<RepositoryDetail | null>(null);
  const [loadingActiveRepo, setLoadingActiveRepo] = useState(false);

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<FileContentResponse | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [highlightedRange, setHighlightedRange] = useState<LineRange | null>(null);

  const [analysis, setAnalysis] = useState<RepositoryAnalysis | null>(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [dependencies, setDependencies] = useState<RepositoryDependencies | null>(null);
  const [loadingDependencies, setLoadingDependencies] = useState(false);
  const [reanalyzingDependencies, setReanalyzingDependencies] = useState(false);
  const [dependenciesError, setDependenciesError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const result = await fetchHealth();
      setHealth(result);
      setHealthError(null);
    } catch (err) {
      setHealth(null);
      setHealthError(
        err instanceof Error ? err.message : 'Unable to reach CodeCompass backend API.'
      );
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const loadRepositories = useCallback(async () => {
    setLoadingRepos(true);
    try {
      const list = await fetchRepositories();
      setRepositories(list);
      setRepoError(null);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Failed to load repositories.');
    } finally {
      setLoadingRepos(false);
    }
  }, []);

  const loadRepositoryAnalysis = useCallback(async (repoId: string) => {
    setLoadingAnalysis(true);
    setAnalysisError(null);
    try {
      const result = await fetchRepositoryAnalysis(repoId);
      setAnalysis(result);
    } catch (err) {
      setAnalysis(null);
      setAnalysisError(
        err instanceof Error ? err.message : 'Failed to analyze repository symbols.'
      );
    } finally {
      setLoadingAnalysis(false);
    }
  }, []);

  const loadRepositoryDependencies = useCallback(async (repoId: string) => {
    setLoadingDependencies(true);
    setDependenciesError(null);
    try {
      const result = await fetchRepositoryDependencies(repoId);
      setDependencies(result);
    } catch (err) {
      setDependencies(null);
      setDependenciesError(
        err instanceof Error ? err.message : 'Failed to analyze repository dependencies.'
      );
    } finally {
      setLoadingDependencies(false);
    }
  }, []);

  const handleSelectFile = useCallback(
    async (repoId: string, filePath: string, range: LineRange | null = null) => {
      setSelectedFilePath(filePath);
      setHighlightedRange(range);
      setLoadingFile(true);
      setFileError(null);
      try {
        const file = await fetchRepositoryFile(repoId, filePath);
        setFileContent(file);
      } catch (err) {
        setFileContent(null);
        setFileError(err instanceof Error ? err.message : 'Failed to read source file.');
      } finally {
        setLoadingFile(false);
      }
    },
    []
  );

  const handleOpenRepository = useCallback(
    async (repoId: string, navigateToSection?: NavSection) => {
      setLoadingActiveRepo(true);
      setSelectedFilePath(null);
      setFileContent(null);
      setFileError(null);
      setHighlightedRange(null);

      if (navigateToSection) {
        setActiveSection(navigateToSection);
      }

      try {
        const [detail] = await Promise.all([
          fetchRepositoryDetail(repoId),
          loadRepositoryAnalysis(repoId),
          loadRepositoryDependencies(repoId),
        ]);
        setActiveRepository(detail);
        const firstFile = findFirstFile(detail.tree);
        if (firstFile) {
          await handleSelectFile(detail.id, firstFile, null);
        }
      } catch (err) {
        setRepoError(err instanceof Error ? err.message : 'Failed to load repository.');
      } finally {
        setLoadingActiveRepo(false);
      }
    },
    [handleSelectFile, loadRepositoryAnalysis, loadRepositoryDependencies]
  );

  const handleRepositoryImported = useCallback(
    async (repo: RepositoryDetail) => {
      setRepositories((prev) => [repo, ...prev.filter((item) => item.id !== repo.id)]);
      setActiveRepository(repo);
      setSelectedFilePath(null);
      setFileContent(null);
      setFileError(null);
      setHighlightedRange(null);

      void loadRepositoryAnalysis(repo.id);
      void loadRepositoryDependencies(repo.id);
      const firstFile = findFirstFile(repo.tree);
      if (firstFile) {
        await handleSelectFile(repo.id, firstFile, null);
      }
    },
    [handleSelectFile, loadRepositoryAnalysis, loadRepositoryDependencies]
  );

  const handleDeleteRepository = useCallback(
    async (repoId: string) => {
      await deleteRepository(repoId);
      setRepositories((prev) => prev.filter((item) => item.id !== repoId));
      if (activeRepository?.id === repoId) {
        setActiveRepository(null);
        setSelectedFilePath(null);
        setFileContent(null);
        setHighlightedRange(null);
        setAnalysis(null);
        setAnalysisError(null);
        setDependencies(null);
        setDependenciesError(null);
      }
    },
    [activeRepository?.id]
  );

  const handleReanalyze = useCallback(async () => {
    if (!activeRepository) return;
    setReanalyzing(true);
    setAnalysisError(null);
    try {
      const result = await triggerRepositoryAnalysis(activeRepository.id);
      setAnalysis(result);
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Failed to re-analyze repository.'
      );
    } finally {
      setReanalyzing(false);
    }
  }, [activeRepository]);

  const handleReanalyzeDependencies = useCallback(async () => {
    if (!activeRepository) return;
    setReanalyzingDependencies(true);
    setDependenciesError(null);
    try {
      const result = await triggerDependencyAnalysis(activeRepository.id);
      setDependencies(result);
    } catch (err) {
      setDependenciesError(
        err instanceof Error ? err.message : 'Failed to re-analyze repository dependencies.'
      );
    } finally {
      setReanalyzingDependencies(false);
    }
  }, [activeRepository]);

  const handleNavigateToSymbol = useCallback(
    async (symbol: ExtractedSymbol) => {
      if (!activeRepository) return;
      setActiveSection('explorer');
      await handleSelectFile(activeRepository.id, symbol.filePath, {
        startLine: symbol.startLine,
        endLine: symbol.endLine,
      });
    },
    [activeRepository, handleSelectFile]
  );

  const handleNavigateToFile = useCallback(
    async (filePath: string) => {
      if (!activeRepository) return;
      setActiveSection('explorer');
      await handleSelectFile(activeRepository.id, filePath, null);
    },
    [activeRepository, handleSelectFile]
  );

  const handleNavigateToLocation = useCallback(
    async (filePath: string, startLine: number, endLine?: number) => {
      if (!activeRepository) return;
      setActiveSection('explorer');
      const range: LineRange = {
        startLine,
        endLine: endLine ?? startLine,
      };
      if (selectedFilePath === filePath && fileContent?.path === filePath) {
        setHighlightedRange(range);
        return;
      }
      await handleSelectFile(activeRepository.id, filePath, range);
    },
    [activeRepository, fileContent?.path, handleSelectFile, selectedFilePath]
  );

  const handleSelectSection = useCallback(
    (section: NavSection) => {
      setActiveSection(section);
      if (
        (section === 'symbols' ||
          section === 'explorer' ||
          section === 'dependencies' ||
          section === 'assistant') &&
        !activeRepository &&
        !loadingActiveRepo &&
        repositories.length > 0
      ) {
        void handleOpenRepository(repositories[0].id);
      }
    },
    [activeRepository, loadingActiveRepo, repositories, handleOpenRepository]
  );

  useEffect(() => {
    void loadHealth();
    void loadRepositories();
  }, [loadHealth, loadRepositories]);

  return (
    <div className="min-h-screen flex bg-[#0B1120] text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        activeRepository={activeRepository}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeSection={activeSection}
          activeRepoName={activeRepository?.name}
          activeFilePath={selectedFilePath ?? undefined}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigateImport={() => setActiveSection('import')}
        />

        <main className="flex-1 p-4 sm:p-6 overflow-x-hidden">
          {activeSection === 'dashboard' && (
            <DashboardView
              repositories={repositories}
              loadingRepos={loadingRepos}
              repoError={repoError}
              health={health}
              healthError={healthError}
              checkingHealth={checkingHealth}
              onRefreshHealth={() => void loadHealth()}
              onOpenRepository={(id) => void handleOpenRepository(id, 'explorer')}
              onDeleteRepository={handleDeleteRepository}
              onNavigateImport={() => setActiveSection('import')}
            />
          )}

          {activeSection === 'import' && (
            <ImportView
              onRepositoryImported={(repo) => void handleRepositoryImported(repo)}
              onOpenExplorer={() => setActiveSection('explorer')}
            />
          )}

          {activeSection === 'explorer' && (
            <ExplorerView
              repositories={repositories}
              activeRepository={activeRepository}
              loadingRepo={loadingActiveRepo}
              selectedFilePath={selectedFilePath}
              fileContent={fileContent}
              loadingFile={loadingFile}
              fileError={fileError}
              analysis={analysis}
              loadingAnalysis={loadingAnalysis}
              analysisError={analysisError}
              highlightedRange={highlightedRange}
              onSelectRepository={(id) => void handleOpenRepository(id)}
              onSelectFile={(filePath) => {
                if (activeRepository) {
                  void handleSelectFile(activeRepository.id, filePath, null);
                }
              }}
              onSelectSymbolInFile={(symbol) => {
                if (activeRepository) {
                  setHighlightedRange({
                    startLine: symbol.startLine,
                    endLine: symbol.endLine,
                  });
                }
              }}
              onJumpToLocation={(filePath, startLine, endLine) =>
                void handleNavigateToLocation(filePath, startLine, endLine)
              }
              onNavigateImport={() => setActiveSection('import')}
            />
          )}

          {activeSection === 'symbols' && (
            <SymbolsView
              repositories={repositories}
              activeRepository={activeRepository}
              analysis={analysis}
              loading={loadingAnalysis || loadingActiveRepo}
              reanalyzing={reanalyzing}
              error={analysisError}
              onSelectRepository={(id) => void handleOpenRepository(id)}
              onReanalyze={() => void handleReanalyze()}
              onNavigateToSymbol={(symbol) => void handleNavigateToSymbol(symbol)}
              onNavigateToFile={(filePath) => void handleNavigateToFile(filePath)}
              onNavigateToLocation={(filePath, startLine, endLine) =>
                void handleNavigateToLocation(filePath, startLine, endLine)
              }
              onNavigateExplorer={() => setActiveSection('explorer')}
              onNavigateImport={() => setActiveSection('import')}
            />
          )}

          {activeSection === 'dependencies' && (
            <DependenciesView
              repositories={repositories}
              activeRepository={activeRepository}
              dependencies={dependencies}
              loading={loadingDependencies || loadingActiveRepo}
              reanalyzing={reanalyzingDependencies}
              error={dependenciesError}
              onSelectRepository={(id) => void handleOpenRepository(id)}
              onReanalyze={() => void handleReanalyzeDependencies()}
              onNavigateToFile={(filePath) => void handleNavigateToFile(filePath)}
              onNavigateExplorer={() => setActiveSection('explorer')}
              onNavigateImport={() => setActiveSection('import')}
            />
          )}

          {activeSection === 'assistant' && (
            <AssistantView
              repositories={repositories}
              activeRepository={activeRepository}
              activeFilePath={selectedFilePath}
              onSelectRepository={(id) => void handleOpenRepository(id)}
              onJumpToLocation={(filePath, startLine, endLine) =>
                void handleNavigateToLocation(filePath, startLine, endLine)
              }
              onNavigateImport={() => setActiveSection('import')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
