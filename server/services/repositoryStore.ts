import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  FileContentResponse,
  FileTreeNode,
  InferredStaticFlowResponse,
  QaCitation,
  RepositoryAnalysis,
  RepositoryDependencies,
  RepositoryDetail,
  RepositoryQaResponse,
  RepositorySummary,
  SymbolCallersResponse,
} from '../../src/types/repository.ts';
import {
  buildInferredStaticFlow,
  lookupSymbolCallers,
  type StaticSourceFile,
} from './callGraph.ts';
import { detectParseLanguage, parseSourceSymbols } from './codeParser.ts';
import {
  analyzeRepositoryDependencies,
  normalizeRepoPath,
  type DependencySourceFile,
} from './dependencyResolver.ts';
import { generateGroundedAnswerWithGemini } from './geminiClient.ts';
import {
  retrieveRepositoryQaContext,
  type ReadableRepoFile,
} from './qaRetriever.ts';

const DATA_ROOT = path.resolve(process.cwd(), '.codecompass-data');
const REPOS_DIR = path.join(DATA_ROOT, 'repositories');
const INDEX_FILE = path.join(DATA_ROOT, 'index.json');

const MAX_FILES_IN_ARCHIVE = 2500;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB zip-bomb guard
const MAX_VIEWABLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB text viewer limit
const MAX_PARSE_FILE_BYTES = 1024 * 1024; // 1 MB AST parse limit per file

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.json': 'JSON',
  '.md': 'Markdown',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.html': 'HTML',
  '.yml': 'YAML',
  '.yaml': 'YAML',
  '.toml': 'TOML',
  '.sql': 'SQL',
  '.sh': 'Shell',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.c': 'C',
  '.cpp': 'C++',
  '.h': 'C/C++ Header',
  '.txt': 'Text',
};

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp3',
  '.mp4',
  '.mov',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.pyc',
]);

function ensureStorageDirs(): void {
  fs.mkdirSync(REPOS_DIR, { recursive: true });
  if (!fs.existsSync(INDEX_FILE)) {
    fs.writeFileSync(INDEX_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
}

function readIndex(): RepositorySummary[] {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(INDEX_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RepositorySummary[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(repos: RepositorySummary[]): void {
  ensureStorageDirs();
  fs.writeFileSync(INDEX_FILE, JSON.stringify(repos, null, 2), 'utf-8');
}

function sanitizeZipEntryPath(entryName: string): string | null {
  const normalized = entryName.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const trimmed = normalized.replace(/\/$/, '');
  if (!trimmed) return null;

  const segments = trimmed.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.' || seg.includes('\0'))) {
    return null;
  }
  if (segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store') {
    return null;
  }
  return trimmed;
}

function buildFileTree(filesDir: string, currentRelPath = ''): {
  nodes: FileTreeNode[];
  fileCount: number;
  directoryCount: number;
} {
  const currentAbsPath = currentRelPath ? path.join(filesDir, currentRelPath) : filesDir;
  const entries = fs.readdirSync(currentAbsPath, { withFileTypes: true });

  const nodes: FileTreeNode[] = [];
  let fileCount = 0;
  let directoryCount = 0;

  for (const entry of entries) {
    const relPath = currentRelPath ? `${currentRelPath}/${entry.name}` : entry.name;
    const absPath = path.join(currentAbsPath, entry.name);

    if (entry.isDirectory()) {
      directoryCount += 1;
      const childResult = buildFileTree(filesDir, relPath);
      fileCount += childResult.fileCount;
      directoryCount += childResult.directoryCount;
      nodes.push({
        name: entry.name,
        path: relPath,
        type: 'directory',
        children: childResult.nodes,
      });
    } else if (entry.isFile()) {
      fileCount += 1;
      const stats = fs.statSync(absPath);
      const ext = path.extname(entry.name).toLowerCase();
      nodes.push({
        name: entry.name,
        path: relPath,
        type: 'file',
        size: stats.size,
        extension: ext || undefined,
      });
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'directory' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return { nodes, fileCount, directoryCount };
}

export function listRepositories(): RepositorySummary[] {
  const repos = readIndex();
  return repos.sort(
    (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
  );
}

export function getRepositoryById(id: string): RepositoryDetail | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repos = readIndex();
  const summary = repos.find((r) => r.id === id);
  if (!summary) return null;

  const filesDir = path.join(REPOS_DIR, id, 'files');
  if (!fs.existsSync(filesDir)) return null;

  const { nodes } = buildFileTree(filesDir);
  return {
    ...summary,
    tree: nodes,
  };
}

export function getRepositoryFile(repoId: string, requestedPath: string): FileContentResponse | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(repoId)) {
    return null;
  }
  const normalizedReq = requestedPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedReq || normalizedReq.includes('..') || normalizedReq.includes('\0')) {
    return null;
  }

  const filesDir = path.resolve(REPOS_DIR, repoId, 'files');
  const resolvedTarget = path.resolve(filesDir, normalizedReq);

  if (!resolvedTarget.startsWith(filesDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolvedTarget)) {
    return null;
  }

  const stat = fs.statSync(resolvedTarget);
  if (!stat.isFile()) {
    return null;
  }

  const fileName = path.basename(resolvedTarget);
  const ext = path.extname(fileName).toLowerCase();
  const language = EXTENSION_LANGUAGE_MAP[ext] || 'Plain Text';

  if (BINARY_EXTENSIONS.has(ext) || stat.size > MAX_VIEWABLE_FILE_BYTES) {
    return {
      path: normalizedReq,
      name: fileName,
      size: stat.size,
      lineCount: 0,
      isBinary: true,
      content: null,
      language,
    };
  }

  const buffer = fs.readFileSync(resolvedTarget);
  const sampleLength = Math.min(buffer.length, 8000);
  let hasNullByte = false;
  for (let i = 0; i < sampleLength; i += 1) {
    if (buffer[i] === 0) {
      hasNullByte = true;
      break;
    }
  }

  if (hasNullByte) {
    return {
      path: normalizedReq,
      name: fileName,
      size: stat.size,
      lineCount: 0,
      isBinary: true,
      content: null,
      language,
    };
  }

  const content = buffer.toString('utf-8');
  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;

  return {
    path: normalizedReq,
    name: fileName,
    size: stat.size,
    lineCount,
    isBinary: false,
    content,
    language,
  };
}

export interface IngestArchiveOptions {
  sourceType?: 'zip' | 'github';
  displayName?: string;
  sourceUrl?: string;
  branch?: string;
}

export function ingestZipRepository(
  zipBuffer: Buffer,
  originalFilename: string,
  options?: IngestArchiveOptions
): RepositoryDetail {
  if (!zipBuffer || zipBuffer.length === 0) {
    throw new Error('The uploaded ZIP archive is empty.');
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error('The uploaded file is not a valid ZIP archive.');
  }

  const rawEntries = zip.getEntries();
  if (!rawEntries || rawEntries.length === 0) {
    throw new Error('The uploaded ZIP archive is empty.');
  }

  const validFileEntries: Array<{
    cleanPath: string;
    data: Buffer;
  }> = [];

  let totalUncompressedBytes = 0;

  for (const entry of rawEntries) {
    if (entry.isDirectory) continue;

    const cleanPath = sanitizeZipEntryPath(entry.entryName);
    if (!cleanPath) {
      // Check if it was explicitly unsafe path traversal vs ignored macOS metadata
      const normalized = entry.entryName.replace(/\\/g, '/');
      if (normalized.includes('..') || normalized.startsWith('/')) {
        throw new Error('Archive contains unsafe file paths and was rejected.');
      }
      continue;
    }

    if (validFileEntries.length >= MAX_FILES_IN_ARCHIVE) {
      throw new Error(`Archive exceeds the maximum limit of ${MAX_FILES_IN_ARCHIVE} files.`);
    }

    const declaredSize = entry.header.size || 0;
    totalUncompressedBytes += declaredSize;
    if (totalUncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Archive uncompressed content exceeds the 100 MB safety limit.');
    }

    let data: Buffer;
    try {
      data = entry.getData();
    } catch {
      throw new Error(
        `Unable to decompress "${cleanPath}". Ensure the archive is a standard unencrypted ZIP file.`
      );
    }
    validFileEntries.push({ cleanPath, data });
  }

  if (validFileEntries.length === 0) {
    throw new Error('No readable source files were found inside the ZIP archive.');
  }

  // Strip a single shared top-level wrapper directory if present (e.g. "project-main/src/index.ts")
  const firstSegments = new Set(
    validFileEntries.map((item) => {
      const idx = item.cleanPath.indexOf('/');
      return idx === -1 ? '' : item.cleanPath.slice(0, idx);
    })
  );

  const shouldStripWrapper =
    firstSegments.size === 1 && !firstSegments.has('') && validFileEntries.every((item) => item.cleanPath.includes('/'));

  const wrapperPrefix = shouldStripWrapper ? `${Array.from(firstSegments)[0]}/` : '';

  const repoId = `repo_${crypto.randomBytes(6).toString('hex')}`;
  const repoDir = path.join(REPOS_DIR, repoId);
  const filesDir = path.join(repoDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });

  const languages: Record<string, number> = {};

  try {
    for (const item of validFileEntries) {
      const finalRelPath = shouldStripWrapper
        ? item.cleanPath.slice(wrapperPrefix.length)
        : item.cleanPath;

      if (!finalRelPath) continue;

      const resolvedDest = path.resolve(filesDir, finalRelPath);
      if (!resolvedDest.startsWith(filesDir + path.sep)) {
        throw new Error('Archive extraction path validation failed.');
      }

      fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
      fs.writeFileSync(resolvedDest, item.data);

      const ext = path.extname(finalRelPath).toLowerCase();
      const lang = EXTENSION_LANGUAGE_MAP[ext];
      if (lang) {
        languages[lang] = (languages[lang] || 0) + 1;
      }
    }

    const { nodes, fileCount, directoryCount } = buildFileTree(filesDir);
    const displayName =
      options?.displayName?.trim() ||
      originalFilename.replace(/\.zip$/i, '') ||
      'Uploaded Repository';

    const summary: RepositorySummary = {
      id: repoId,
      name: displayName,
      sourceType: options?.sourceType ?? 'zip',
      originalFilename,
      sourceUrl: options?.sourceUrl,
      branch: options?.branch,
      sizeBytes: zipBuffer.length,
      fileCount,
      directoryCount,
      uploadedAt: new Date().toISOString(),
      languages,
    };

    const existing = readIndex();
    existing.unshift(summary);
    writeIndex(existing);

    // Run Tree-sitter function & class extraction and dependency analysis on import
    analyzeRepositoryById(repoId);
    analyzeRepositoryDependenciesById(repoId);

    return {
      ...summary,
      tree: nodes,
    };
  } catch (err) {
    fs.rmSync(repoDir, { recursive: true, force: true });
    throw err;
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  const tmpFile = path.join(
    dir,
    `${path.basename(filePath)}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpFile, filePath);
}

function collectRelativeFilePaths(filesDir: string, currentRelPath = ''): string[] {
  const currentAbsPath = currentRelPath ? path.join(filesDir, currentRelPath) : filesDir;
  const entries = fs.readdirSync(currentAbsPath, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const relPath = currentRelPath ? `${currentRelPath}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectRelativeFilePaths(filesDir, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }

  return results.sort((a, b) => a.localeCompare(b));
}

export function analyzeRepositoryById(id: string): RepositoryAnalysis | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repos = readIndex();
  const summary = repos.find((r) => r.id === id);
  if (!summary) return null;

  const repoDir = path.join(REPOS_DIR, id);
  const filesDir = path.join(repoDir, 'files');
  if (!fs.existsSync(filesDir)) return null;

  const allFilePaths = collectRelativeFilePaths(filesDir);
  const fileResults: FileAnalysisResult[] = [];
  const allSymbols: ExtractedSymbol[] = [];

  let supportedFilesCount = 0;
  let skippedFilesCount = 0;
  let errorFilesCount = 0;
  let functionCount = 0;
  let classCount = 0;
  let methodCount = 0;

  for (const relPath of allFilePaths) {
    const language = detectParseLanguage(relPath);
    if (!language) {
      skippedFilesCount += 1;
      continue;
    }

    const absPath = path.resolve(filesDir, relPath);
    if (!absPath.startsWith(filesDir + path.sep)) {
      skippedFilesCount += 1;
      continue;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      skippedFilesCount += 1;
      continue;
    }

    if (!stat.isFile() || stat.size > MAX_PARSE_FILE_BYTES) {
      skippedFilesCount += 1;
      continue;
    }

    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(absPath);
    } catch {
      errorFilesCount += 1;
      fileResults.push({
        filePath: relPath,
        language,
        symbols: [],
        parseError: 'Unable to read source file.',
      });
      continue;
    }

    const sampleLen = Math.min(buffer.length, 4096);
    let hasNull = false;
    for (let i = 0; i < sampleLen; i += 1) {
      if (buffer[i] === 0) {
        hasNull = true;
        break;
      }
    }
    if (hasNull) {
      skippedFilesCount += 1;
      continue;
    }

    supportedFilesCount += 1;

    try {
      const source = buffer.toString('utf-8');
      const result = parseSourceSymbols(relPath, language, source);
      if (result.parseError) {
        errorFilesCount += 1;
      }
      for (const sym of result.symbols) {
        if (sym.kind === 'class') classCount += 1;
        else if (sym.kind === 'method') methodCount += 1;
        else functionCount += 1;
      }
      fileResults.push(result);
      allSymbols.push(...result.symbols);
    } catch (err) {
      errorFilesCount += 1;
      fileResults.push({
        filePath: relPath,
        language,
        symbols: [],
        parseError: err instanceof Error ? err.message : 'Parser failed on file.',
      });
    }
  }

  const analysis: RepositoryAnalysis = {
    repositoryId: id,
    analyzedAt: new Date().toISOString(),
    totalFilesScanned: allFilePaths.length,
    supportedFilesCount,
    skippedFilesCount,
    errorFilesCount,
    functionCount,
    classCount,
    methodCount,
    files: fileResults,
    symbols: allSymbols,
  };

  const analysisFile = path.join(repoDir, 'analysis.json');
  fs.writeFileSync(analysisFile, JSON.stringify(analysis, null, 2), 'utf-8');

  return analysis;
}

export function getRepositoryAnalysis(
  id: string,
  forceRefresh = false
): RepositoryAnalysis | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repoDir = path.join(REPOS_DIR, id);
  const analysisFile = path.join(repoDir, 'analysis.json');

  if (!forceRefresh && fs.existsSync(analysisFile)) {
    try {
      const raw = fs.readFileSync(analysisFile, 'utf-8');
      const parsed = JSON.parse(raw) as RepositoryAnalysis;
      if (parsed && parsed.repositoryId === id && Array.isArray(parsed.symbols)) {
        return parsed;
      }
    } catch {
      // Fall through to re-analyze cleanly
    }
  }

  return analyzeRepositoryById(id);
}

export function analyzeRepositoryDependenciesById(id: string): RepositoryDependencies | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repos = readIndex();
  const summary = repos.find((r) => r.id === id);
  if (!summary) return null;

  const repoDir = path.join(REPOS_DIR, id);
  const filesDir = path.resolve(repoDir, 'files');
  if (!fs.existsSync(filesDir)) return null;

  const allFilePaths = collectRelativeFilePaths(filesDir);
  const sourceFiles: DependencySourceFile[] = [];
  const preReadErrors: Array<{
    filePath: string;
    language: 'javascript' | 'python';
    error: string;
  }> = [];
  let skippedFilesCount = 0;

  for (const relPath of allFilePaths) {
    const language = detectParseLanguage(relPath);
    if (!language) {
      skippedFilesCount += 1;
      continue;
    }

    const absPath = path.resolve(filesDir, relPath);
    if (!absPath.startsWith(filesDir + path.sep)) {
      skippedFilesCount += 1;
      continue;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      skippedFilesCount += 1;
      continue;
    }

    if (!stat.isFile() || stat.size > MAX_PARSE_FILE_BYTES) {
      skippedFilesCount += 1;
      continue;
    }

    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(absPath);
    } catch {
      preReadErrors.push({
        filePath: relPath,
        language,
        error: 'Unable to read source file.',
      });
      continue;
    }

    const sampleLen = Math.min(buffer.length, 4096);
    let hasNull = false;
    for (let i = 0; i < sampleLen; i += 1) {
      if (buffer[i] === 0) {
        hasNull = true;
        break;
      }
    }
    if (hasNull) {
      skippedFilesCount += 1;
      continue;
    }

    sourceFiles.push({
      filePath: relPath,
      language,
      source: buffer.toString('utf-8'),
    });
  }

  const result = analyzeRepositoryDependencies({
    repositoryId: id,
    allRepoFilePaths: allFilePaths,
    sourceFiles,
    skippedFilesCount,
    repoRootAbs: filesDir,
  });

  if (preReadErrors.length > 0) {
    result.fileErrors.push(...preReadErrors);
    result.errorFilesCount = result.fileErrors.length;
  }

  const depsFile = path.join(repoDir, 'dependencies.json');
  writeJsonAtomic(depsFile, result);

  return result;
}

export function getRepositoryDependencies(
  id: string,
  forceRefresh = false
): RepositoryDependencies | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repoDir = path.join(REPOS_DIR, id);
  const depsFile = path.join(repoDir, 'dependencies.json');

  if (!forceRefresh && fs.existsSync(depsFile)) {
    try {
      const raw = fs.readFileSync(depsFile, 'utf-8');
      const parsed = JSON.parse(raw) as RepositoryDependencies;
      if (
        parsed &&
        parsed.repositoryId === id &&
        Array.isArray(parsed.edges) &&
        Array.isArray(parsed.nodes)
      ) {
        return parsed;
      }
    } catch {
      // Fall through to re-analyze cleanly
    }
  }

  return analyzeRepositoryDependenciesById(id);
}

function readSupportedRepoFiles(id: string): StaticSourceFile[] | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const filesDir = path.resolve(REPOS_DIR, id, 'files');
  if (!fs.existsSync(filesDir)) {
    return null;
  }

  const allFilePaths = collectRelativeFilePaths(filesDir);
  const files: StaticSourceFile[] = [];

  for (const relPath of allFilePaths) {
    const language = detectParseLanguage(relPath);
    if (!language) continue;

    const absPath = path.resolve(filesDir, relPath);
    if (!absPath.startsWith(filesDir + path.sep)) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_PARSE_FILE_BYTES) continue;

    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(absPath);
    } catch {
      continue;
    }

    const sampleLen = Math.min(buffer.length, 4096);
    let hasNull = false;
    for (let i = 0; i < sampleLen; i += 1) {
      if (buffer[i] === 0) {
        hasNull = true;
        break;
      }
    }
    if (hasNull) continue;

    files.push({
      filePath: relPath,
      language,
      source: buffer.toString('utf-8'),
    });
  }

  return files;
}

export function lookupRepositorySymbolCallers(
  id: string,
  query: { symbolId?: string; symbolName?: string; filePath?: string }
): SymbolCallersResponse | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const analysis = getRepositoryAnalysis(id);
  const sourceFiles = readSupportedRepoFiles(id);
  if (!analysis || !sourceFiles) {
    return null;
  }

  return lookupSymbolCallers({
    repositoryId: id,
    analysis,
    sourceFiles,
    symbolId: query.symbolId,
    symbolName: query.symbolName,
    filePath: query.filePath,
  });
}

export function getRepositoryInferredFlow(
  id: string,
  entryFile?: string
): InferredStaticFlowResponse | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const analysis = getRepositoryAnalysis(id);
  const dependencies = getRepositoryDependencies(id);
  const sourceFiles = readSupportedRepoFiles(id);
  if (!analysis || !dependencies || !sourceFiles) {
    return null;
  }

  return buildInferredStaticFlow({
    repositoryId: id,
    analysis,
    dependencies,
    sourceFiles,
    entryFile,
  });
}

const MAX_QA_HISTORY_ITEMS = 25;
const MAX_QA_FILE_BYTES = 512 * 1024; // 512 KB per file for Q&A text retrieval

function readAllReadableRepoFiles(id: string): ReadableRepoFile[] | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const filesDir = path.resolve(REPOS_DIR, id, 'files');
  if (!fs.existsSync(filesDir)) {
    return null;
  }

  const allFilePaths = collectRelativeFilePaths(filesDir);
  const results: ReadableRepoFile[] = [];

  for (const relPath of allFilePaths) {
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;

    const absPath = path.resolve(filesDir, relPath);
    if (!absPath.startsWith(filesDir + path.sep)) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_QA_FILE_BYTES) continue;

    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(absPath);
    } catch {
      continue;
    }

    const sampleLen = Math.min(buffer.length, 4096);
    let hasNull = false;
    for (let i = 0; i < sampleLen; i += 1) {
      if (buffer[i] === 0) {
        hasNull = true;
        break;
      }
    }
    if (hasNull) continue;

    const content = buffer.toString('utf-8');
    const lines = content.length === 0 ? [] : content.split(/\r?\n/);

    results.push({
      filePath: normalizeRepoPath(relPath),
      language: EXTENSION_LANGUAGE_MAP[ext] || 'Plain Text',
      content,
      lineCount: lines.length,
      lines,
      parseLanguage: detectParseLanguage(relPath),
    });
  }

  return results;
}

export function getRepositoryQaHistory(id: string): RepositoryQaResponse[] | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const repoDir = path.join(REPOS_DIR, id);
  if (!fs.existsSync(path.join(repoDir, 'files'))) {
    return null;
  }

  const historyFile = path.join(repoDir, 'qa-history.json');
  if (!fs.existsSync(historyFile)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(historyFile, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RepositoryQaResponse[]) : [];
  } catch {
    return [];
  }
}

export function clearRepositoryQaHistory(id: string): boolean {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return false;
  }
  const repoDir = path.join(REPOS_DIR, id);
  if (!fs.existsSync(path.join(repoDir, 'files'))) {
    return false;
  }
  const historyFile = path.join(repoDir, 'qa-history.json');
  if (fs.existsSync(historyFile)) {
    fs.rmSync(historyFile, { force: true });
  }
  return true;
}

function appendRepositoryQaHistory(id: string, entry: RepositoryQaResponse): void {
  const existing = getRepositoryQaHistory(id) ?? [];
  const next = [...existing, entry].slice(-MAX_QA_HISTORY_ITEMS);
  const historyFile = path.join(REPOS_DIR, id, 'qa-history.json');
  writeJsonAtomic(historyFile, next);
}

export async function askRepositoryQuestion(
  id: string,
  params: { question: string; activeFilePath?: string }
): Promise<RepositoryQaResponse | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return null;
  }
  const analysis = getRepositoryAnalysis(id);
  const dependencies = getRepositoryDependencies(id);
  const readableFiles = readAllReadableRepoFiles(id);
  if (!analysis || !dependencies || !readableFiles) {
    return null;
  }

  const question = params.question.trim();
  const requestedActive = params.activeFilePath?.trim()
    ? normalizeRepoPath(params.activeFilePath.trim())
    : null;
  const validActivePath =
    requestedActive &&
    !requestedActive.includes('..') &&
    !requestedActive.includes('\0') &&
    readableFiles.some((f) => f.filePath === requestedActive)
      ? requestedActive
      : null;

  const retrieved = retrieveRepositoryQaContext({
    repositoryId: id,
    question,
    activeFilePath: validActivePath,
    analysis,
    dependencies,
    readableFiles,
  });

  const geminiResult = await generateGroundedAnswerWithGemini({
    question,
    contextText: retrieved.contextText,
  });

  let mode: 'ai' | 'fallback' = 'fallback';
  let answer = retrieved.fallbackAnswer;
  let grounded = retrieved.fallbackGrounded;
  let citations: QaCitation[] = retrieved.fallbackCitations;
  let model: string | undefined;
  let fallbackReason: RepositoryQaResponse['fallbackReason'];
  let notice: string | undefined;

  if (geminiResult.ok) {
    mode = 'ai';
    model = geminiResult.model;
    answer = geminiResult.data.answer;
    grounded = geminiResult.data.grounded;

    // Validate every citation against actual retrieved repository files & line counts
    const verifiedCitations: QaCitation[] = [];
    const seen = new Set<string>();
    for (const c of geminiResult.data.citations) {
      const normPath = normalizeRepoPath(c.filePath);
      const lineCount = retrieved.validFileLineCounts.get(normPath);
      if (!lineCount || lineCount === 0) continue;
      const startLine = Math.max(1, Math.min(lineCount, c.startLine));
      const endLine = Math.max(startLine, Math.min(lineCount, c.endLine));
      const key = `${normPath}:${startLine}-${endLine}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const lines = retrieved.lineLookup.get(normPath) ?? [];
      const snippet = lines
        .slice(startLine - 1, endLine)
        .slice(0, 3)
        .map((line) => line.trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 180);

      verifiedCitations.push({
        filePath: normPath,
        startLine,
        endLine,
        label: c.label,
        snippet: snippet || undefined,
      });
    }

    citations =
      verifiedCitations.length > 0 ? verifiedCitations : retrieved.fallbackCitations.slice(0, 6);
  } else {
    fallbackReason = geminiResult.reason;
    notice = geminiResult.notice;
  }

  const record: RepositoryQaResponse = {
    id: `qa_${crypto.randomBytes(6).toString('hex')}`,
    repositoryId: id,
    question,
    activeFilePath: validActivePath,
    answer,
    mode,
    grounded,
    model,
    fallbackReason,
    notice,
    citations,
    retrievedFiles: retrieved.retrievedFiles,
    retrievedSymbols: retrieved.retrievedSymbols,
    createdAt: new Date().toISOString(),
  };

  try {
    appendRepositoryQaHistory(id, record);
  } catch {
    // Do not fail Q&A response if history persistence hits a transient disk error
  }

  return record;
}

export function deleteRepositoryById(id: string): boolean {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return false;
  }
  const existing = readIndex();
  const next = existing.filter((r) => r.id !== id);
  if (next.length === existing.length) {
    return false;
  }

  writeIndex(next);
  const repoDir = path.join(REPOS_DIR, id);
  if (fs.existsSync(repoDir)) {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
  return true;
}
