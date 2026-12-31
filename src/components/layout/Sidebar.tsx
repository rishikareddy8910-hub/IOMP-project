import {
  Braces,
  FolderGit2,
  GitFork,
  LayoutDashboard,
  MessageSquareCode,
  Upload,
  X,
} from 'lucide-react';
import type { RepositorySummary } from '../../types/repository';

export type NavSection =
  | 'dashboard'
  | 'import'
  | 'explorer'
  | 'symbols'
  | 'dependencies'
  | 'assistant';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  activeRepository: RepositorySummary | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'import', label: 'Import Repository', icon: Upload },
  { id: 'explorer', label: 'Code Explorer', icon: FolderGit2 },
  { id: 'symbols', label: 'Functions & Classes', icon: Braces },
  { id: 'dependencies', label: 'Dependencies', icon: GitFork },
  { id: 'assistant', label: 'AI Assistant', icon: MessageSquareCode },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  activeRepository,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const sidebarContent = (
    <div className="flex flex-col h-full w-64 bg-[#0D1526] border-r border-slate-800 select-none">
      {/* Brand Mark */}
      <div className="flex items-center justify-between h-14 px-5 border-b border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectSection('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded-md"
        >
          <svg
            width="26"
            height="26"
            viewBox="0 0 28 28"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.5"
              y="1.5"
              width="25"
              height="25"
              rx="6"
              fill="#111C33"
              stroke="#2563EB"
              strokeWidth="1.5"
            />
            <path
              d="M10.5 10L6.5 14L10.5 18"
              stroke="#60A5FA"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M17.5 10L21.5 14L17.5 18"
              stroke="#60A5FA"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polygon points="14,7.5 16,14 14,20.5 12,14" fill="#3B82F6" />
          </svg>
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            CodeCompass
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Primary Navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                isActive
                  ? 'bg-blue-600/15 text-blue-300'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  isActive ? 'text-blue-400' : 'text-slate-500'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Workspace Context */}
      <div className="px-4 py-4 border-t border-slate-800">
        <div className="text-xs font-medium text-slate-500 mb-1">Active repository</div>
        {activeRepository ? (
          <button
            type="button"
            onClick={() => {
              onSelectSection('explorer');
              onCloseMobile();
            }}
            className="w-full text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
          >
            <div className="text-sm font-medium text-slate-200 group-hover:text-blue-300 truncate transition-colors">
              {activeRepository.name}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5 truncate">
              {activeRepository.fileCount} files · {activeRepository.directoryCount} folders
            </div>
          </button>
        ) : (
          <div className="text-xs text-slate-500">None selected</div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/75"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
