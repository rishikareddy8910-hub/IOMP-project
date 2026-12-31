import { Menu, Upload } from 'lucide-react';
import type { NavSection } from './Sidebar';

interface TopBarProps {
  activeSection: NavSection;
  activeRepoName?: string;
  activeFilePath?: string;
  onOpenMobileMenu: () => void;
  onNavigateImport: () => void;
}

const SECTION_LABELS: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  import: 'Import Repository',
  explorer: 'Code Explorer',
  symbols: 'Functions & Classes',
  dependencies: 'Dependencies',
  assistant: 'AI Assistant',
};

export function TopBar({
  activeSection,
  activeRepoName,
  activeFilePath,
  onOpenMobileMenu,
  onNavigateImport,
}: TopBarProps) {
  return (
    <header className="h-14 px-4 sm:px-6 border-b border-slate-800 bg-[#0B1120]/95 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-slate-400 font-medium whitespace-nowrap shrink-0">
            CodeCompass
          </span>
          <span className="text-slate-600 shrink-0" aria-hidden="true">
            /
          </span>
          <span className="text-slate-200 font-medium whitespace-nowrap shrink-0">
            {SECTION_LABELS[activeSection]}
          </span>
          {activeRepoName && (activeSection === 'explorer' || activeSection === 'symbols') && (
            <>
              <span className="text-slate-600 shrink-0 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-slate-300 truncate max-w-[180px] hidden sm:inline">
                {activeRepoName}
              </span>
            </>
          )}
          {activeFilePath && activeSection === 'explorer' && (
            <>
              <span className="text-slate-600 shrink-0 hidden md:inline" aria-hidden="true">
                /
              </span>
              <span className="text-blue-400 font-mono text-xs truncate max-w-[260px] hidden md:inline">
                {activeFilePath}
              </span>
            </>
          )}
        </nav>
      </div>

      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onNavigateImport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Import Repository</span>
        </button>
      </div>
    </header>
  );
}
