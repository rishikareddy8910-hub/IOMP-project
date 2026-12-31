import {
  AlertCircle,
  CheckCircle2,
  FileArchive,
  GitBranch,
  Loader2,
  Upload,
} from 'lucide-react';
import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { submitGithubImport, uploadRepositoryZip } from '../../services/api';
import type { RepositoryDetail } from '../../types/repository';
import { formatBytes, formatTopLanguages } from '../../utils/format';
import { SectionHeader } from '../common/SectionHeader';

const MAX_CLIENT_ZIP_BYTES = 25 * 1024 * 1024; // 25 MB

interface ImportViewProps {
  onRepositoryImported: (repo: RepositoryDetail) => void;
  onOpenExplorer: () => void;
}

export function ImportView({ onRepositoryImported, onOpenExplorer }: ImportViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipSuccess, setZipSuccess] = useState<RepositoryDetail | null>(null);

  const [githubUrl, setGithubUrl] = useState('');
  const [submittingGithub, setSubmittingGithub] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubSuccess, setGithubSuccess] = useState<RepositoryDetail | null>(null);

  function validateZipFile(file: File): string | null {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      return 'Invalid file type. Please select a .zip archive.';
    }
    if (file.size === 0) {
      return 'The selected ZIP file is empty (0 bytes).';
    }
    if (file.size > MAX_CLIENT_ZIP_BYTES) {
      return `Archive size (${formatBytes(file.size)}) exceeds the 25 MB upload limit.`;
    }
    return null;
  }

  function handleFileSelected(file: File | undefined) {
    setZipSuccess(null);
    if (!file) return;

    const validationError = validateZipFile(file);
    if (validationError) {
      setSelectedFile(null);
      setZipError(validationError);
      return;
    }

    setZipError(null);
    setSelectedFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    handleFileSelected(file);
  }

  async function handleZipUpload() {
    if (!selectedFile) {
      setZipError('Choose a .zip archive before uploading.');
      return;
    }

    const validationError = validateZipFile(selectedFile);
    if (validationError) {
      setZipError(validationError);
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    setZipError(null);
    setZipSuccess(null);

    try {
      const repo = await uploadRepositoryZip(selectedFile, (percent) => {
        setUploadProgress(percent);
      });
      setZipSuccess(repo);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onRepositoryImported(repo);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Failed to upload ZIP archive.');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function handleGithubSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = githubUrl.trim();
    const pattern =
      /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]+(?:\.git)?(?:\/tree\/[A-Za-z0-9._\-/]+)?\/?$/;

    if (!trimmed || !pattern.test(trimmed)) {
      setGithubSuccess(null);
      setGithubError(
        'Enter a valid public GitHub URL (https://github.com/owner/repo or /tree/branch).'
      );
      return;
    }

    setSubmittingGithub(true);
    setGithubError(null);
    setGithubSuccess(null);

    try {
      const repo = await submitGithubImport(trimmed);
      setGithubSuccess(repo);
      setGithubUrl('');
      onRepositoryImported(repo);
    } catch (err) {
      setGithubError(
        err instanceof Error ? err.message : 'Failed to import GitHub repository.'
      );
    } finally {
      setSubmittingGithub(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <SectionHeader
        title="Import Repository"
        description="Upload a compressed project archive (.zip) or import a public GitHub repository to explore its file tree, symbols, and dependencies safely without executing repository code."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* ZIP Archive Upload */}
        <section className="border border-slate-800 bg-[#11192C] rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Upload ZIP Archive</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Validates archive structure, enforces a 25 MB limit, and extracts readable files.
                </p>
              </div>
              <FileArchive className="w-5 h-5 text-blue-400 shrink-0" />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`border border-dashed rounded-xl p-6 text-center transition-colors ${
                isDragging
                  ? 'border-blue-400 bg-blue-500/10'
                  : 'border-slate-700 bg-[#0B1120]/60 hover:border-slate-600'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
                className="sr-only"
                id="zip-file-input"
              />

              <Upload className="w-7 h-7 text-slate-400 mx-auto mb-3" />
              <p className="text-sm text-slate-200 font-medium">
                Drop a repository .zip archive here
              </p>
              <p className="text-xs text-slate-400 mt-1 mb-4">
                Maximum archive size: 25 MB · Code is never executed
              </p>

              <label
                htmlFor="zip-file-input"
                className="inline-flex items-center px-4 py-2 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg cursor-pointer transition-colors"
              >
                Choose ZIP File
              </label>
            </div>

            {selectedFile && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#0B1120] border border-slate-800 rounded-lg text-sm">
                <div className="min-w-0">
                  <div className="text-slate-200 font-medium truncate">{selectedFile.name}</div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums">
                    {formatBytes(selectedFile.size)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0"
                >
                  Clear
                </button>
              </div>
            )}

            {zipError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 border border-rose-900/70 bg-rose-950/30 rounded-lg text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{zipError}</span>
              </div>
            )}

            {uploading && uploadProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-300 font-mono tabular-nums">
                  <span>{uploadProgress < 100 ? 'Uploading archive...' : 'Extracting files...'}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {zipSuccess && (
              <div
                role="status"
                className="p-4 border border-emerald-900/70 bg-emerald-950/30 rounded-lg text-xs text-emerald-100 space-y-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-1">
                    <div className="font-semibold text-sm text-emerald-50 truncate">
                      {zipSuccess.name}
                    </div>
                    <div className="text-emerald-200/90 font-mono tabular-nums">
                      {zipSuccess.fileCount} files · {zipSuccess.directoryCount} folders ·{' '}
                      {formatBytes(zipSuccess.sizeBytes)}
                    </div>
                    <div className="text-emerald-200/80">
                      Detected files: {formatTopLanguages(zipSuccess.languages)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenExplorer}
                  className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Open in Code Explorer
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleZipUpload}
            disabled={!selectedFile || uploading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {uploadProgress !== null && uploadProgress < 100
                    ? `Uploading (${uploadProgress}%)...`
                    : 'Extracting Repository...'}
                </span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>Upload &amp; Extract Repository</span>
              </>
            )}
          </button>
        </section>

        {/* GitHub URL Import */}
        <section className="border border-slate-800 bg-[#11192C] rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">GitHub Repository URL</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Import a public GitHub repository directly by URL (supports optional /tree/branch
                  links, up to 25 MB). Code is never executed.
                </p>
              </div>
              <GitBranch className="w-5 h-5 text-blue-400 shrink-0" />
            </div>

            <form id="github-import-form" onSubmit={handleGithubSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="github-url-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Repository URL
                </label>
                <input
                  id="github-url-input"
                  type="url"
                  value={githubUrl}
                  onChange={(e) => {
                    setGithubUrl(e.target.value);
                    setGithubError(null);
                  }}
                  disabled={submittingGithub}
                  placeholder="https://github.com/owner/repository"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0B1120] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 font-mono focus:outline-none focus:border-blue-500 disabled:opacity-60"
                />
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Example: <span className="font-mono text-slate-400">https://github.com/owner/repo</span>{' '}
                  or{' '}
                  <span className="font-mono text-slate-400">https://github.com/owner/repo/tree/main</span>
                </p>
              </div>

              {githubError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 border border-rose-900/70 bg-rose-950/30 rounded-lg text-xs text-rose-200"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{githubError}</span>
                </div>
              )}

              {submittingGithub && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-300 font-mono">
                    <span>Downloading archive and analyzing code...</span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full w-2/3 bg-blue-500 rounded-full animate-pulse" />
                  </div>
                </div>
              )}

              {githubSuccess && (
                <div
                  role="status"
                  className="p-4 border border-emerald-900/70 bg-emerald-950/30 rounded-lg text-xs text-emerald-100 space-y-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <div className="font-semibold text-sm text-emerald-50 truncate">
                        {githubSuccess.name}
                      </div>
                      <div className="text-emerald-200/90 font-mono tabular-nums">
                        {githubSuccess.fileCount} files · {githubSuccess.directoryCount} folders ·{' '}
                        {formatBytes(githubSuccess.sizeBytes)}
                      </div>
                      <div className="text-emerald-200/80">
                        Detected files: {formatTopLanguages(githubSuccess.languages)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenExplorer}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    Open in Code Explorer
                  </button>
                </div>
              )}
            </form>
          </div>

          <button
            type="submit"
            form="github-import-form"
            disabled={!githubUrl.trim() || submittingGithub}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            {submittingGithub ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Importing Repository...</span>
              </>
            ) : (
              <>
                <GitBranch className="w-4 h-4" />
                <span>Import GitHub Repository</span>
              </>
            )}
          </button>
        </section>
      </div>
    </div>
  );
}
