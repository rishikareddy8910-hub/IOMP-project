import { builtinModules } from 'node:module';
import path from 'node:path';
import Parser from 'tree-sitter';
import JavaScript from 'tree-sitter-javascript';
import Python from 'tree-sitter-python';
import type {
  DependencyEdge,
  DependencyNode,
  ExternalDependency,
  ImportKind,
  ImportReference,
  MissingDependency,
  MissingDependencyReason,
  RepositoryDependencies,
  SupportedParseLanguage,
} from '../../src/types/repository.ts';

type SyntaxNode = Parser.SyntaxNode;

const JS_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs', '.json'];
const JS_INDEX_FILES = ['index.js', 'index.jsx', 'index.mjs', 'index.cjs'];

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => (m.startsWith('node:') ? m : `node:${m}`)),
]);

const PYTHON_STDLIB_MODULES = new Set([
  'abc',
  'argparse',
  'ast',
  'asyncio',
  'base64',
  'bisect',
  'builtins',
  'collections',
  'concurrent',
  'contextlib',
  'copy',
  'csv',
  'dataclasses',
  'datetime',
  'decimal',
  'difflib',
  'enum',
  'errno',
  'functools',
  'gc',
  'glob',
  'gzip',
  'hashlib',
  'heapq',
  'hmac',
  'html',
  'http',
  'importlib',
  'inspect',
  'io',
  'itertools',
  'json',
  'logging',
  'math',
  'multiprocessing',
  'operator',
  'os',
  'pathlib',
  'pickle',
  'platform',
  'pprint',
  'queue',
  'random',
  're',
  'secrets',
  'shutil',
  'signal',
  'socket',
  'sqlite3',
  'ssl',
  'statistics',
  'string',
  'struct',
  'subprocess',
  'sys',
  'tempfile',
  'textwrap',
  'threading',
  'time',
  'timeit',
  'traceback',
  'typing',
  'unittest',
  'urllib',
  'uuid',
  'venv',
  'warnings',
  'weakref',
  'xml',
  'zipfile',
  'zlib',
]);

const jsParser = new Parser();
jsParser.setLanguage(JavaScript as unknown as Parser.Language);

const pyParser = new Parser();
pyParser.setLanguage(Python as unknown as Parser.Language);

export interface RawImportStatement {
  importKind: ImportKind;
  specifier: string;
  line: number;
  language: SupportedParseLanguage;
  pythonMeta?: {
    dotCount: number;
    moduleName: string;
    importedNames: string[];
  };
}

export interface DependencySourceFile {
  filePath: string;
  language: SupportedParseLanguage;
  source: string;
}

export function normalizeRepoPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/$/, '');
}

function extractStringLiteral(node: SyntaxNode | null): string | null {
  if (!node) return null;
  if (node.type === 'string') {
    const raw = node.text;
    if (
      (raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'"))
    ) {
      return raw.slice(1, -1);
    }
    return raw;
  }
  if (node.type === 'template_string') {
    const hasSubstitution = node.namedChildren.some(
      (child) => child.type === 'template_substitution'
    );
    if (hasSubstitution) return null;
    const raw = node.text;
    if (raw.startsWith('`') && raw.endsWith('`')) {
      return raw.slice(1, -1);
    }
  }
  return null;
}

export function extractJavaScriptImports(source: string): {
  imports: RawImportStatement[];
  parseError?: string;
} {
  const tree = jsParser.parse(source);
  const imports: RawImportStatement[] = [];

  function visit(node: SyntaxNode) {
    if (node.type === 'import_statement') {
      const sourceNode = node.childForFieldName('source');
      const specifier = extractStringLiteral(sourceNode);
      if (specifier !== null) {
        imports.push({
          importKind: 'es_import',
          specifier,
          line: node.startPosition.row + 1,
          language: 'javascript',
        });
      }
      return;
    }

    if (node.type === 'export_statement') {
      const sourceNode = node.childForFieldName('source');
      const specifier = extractStringLiteral(sourceNode);
      if (specifier !== null) {
        imports.push({
          importKind: 'es_reexport',
          specifier,
          line: node.startPosition.row + 1,
          language: 'javascript',
        });
      }
    }

    if (node.type === 'call_expression') {
      const fnNode = node.childForFieldName('function');
      const argsNode = node.childForFieldName('arguments');
      const firstArg = argsNode?.namedChildren[0] ?? null;

      if (fnNode?.type === 'identifier' && fnNode.text === 'require') {
        const specifier = extractStringLiteral(firstArg);
        if (specifier !== null) {
          imports.push({
            importKind: 'commonjs_require',
            specifier,
            line: node.startPosition.row + 1,
            language: 'javascript',
          });
        }
      } else if (fnNode?.type === 'import') {
        const specifier = extractStringLiteral(firstArg);
        if (specifier !== null) {
          imports.push({
            importKind: 'dynamic_import',
            specifier,
            line: node.startPosition.row + 1,
            language: 'javascript',
          });
        }
      }
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  }

  visit(tree.rootNode);

  return {
    imports,
    ...(tree.rootNode.hasError
      ? { parseError: 'Syntax error detected in JavaScript file; partial imports extracted.' }
      : {}),
  };
}

export function extractPythonImports(source: string): {
  imports: RawImportStatement[];
  parseError?: string;
} {
  const tree = pyParser.parse(source);
  const imports: RawImportStatement[] = [];

  function extractDottedName(node: SyntaxNode | null): string {
    if (!node) return '';
    if (node.type === 'dotted_name') return node.text.trim();
    if (node.type === 'aliased_import') {
      return node.childForFieldName('name')?.text.trim() ?? '';
    }
    return '';
  }

  function visit(node: SyntaxNode) {
    if (node.type === 'import_statement') {
      const line = node.startPosition.row + 1;
      for (const child of node.namedChildren) {
        const moduleName = extractDottedName(child);
        if (moduleName) {
          imports.push({
            importKind: 'python_import',
            specifier: moduleName,
            line,
            language: 'python',
            pythonMeta: {
              dotCount: 0,
              moduleName,
              importedNames: [],
            },
          });
        }
      }
      return;
    }

    if (node.type === 'import_from_statement') {
      const line = node.startPosition.row + 1;
      const moduleNode = node.childForFieldName('module_name');
      let dotCount = 0;
      let moduleName = '';

      if (moduleNode?.type === 'relative_import') {
        const prefixNode = moduleNode.namedChildren.find(
          (c) => c.type === 'import_prefix'
        );
        dotCount = prefixNode ? prefixNode.text.trim().length : (moduleNode.text.match(/^\.+/)?.[0].length ?? 1);
        const modDotted = moduleNode.namedChildren.find(
          (c) => c.type === 'dotted_name'
        );
        moduleName = modDotted ? modDotted.text.trim() : '';
      } else if (moduleNode) {
        moduleName = extractDottedName(moduleNode);
      }

      const importedNames: string[] = [];
      let pastImportKeyword = false;
      for (const child of node.children) {
        if (child.type === 'import') {
          pastImportKeyword = true;
          continue;
        }
        if (!pastImportKeyword || !child.isNamed) continue;
        const imported = extractDottedName(child);
        if (imported) importedNames.push(imported);
      }

      const prefixDots = '.'.repeat(dotCount);
      const specifier = `${prefixDots}${moduleName}`;

      if (dotCount > 0 && !moduleName && importedNames.length > 0) {
        for (const name of importedNames) {
          imports.push({
            importKind: 'python_from_import',
            specifier: `${prefixDots}${name}`,
            line,
            language: 'python',
            pythonMeta: {
              dotCount,
              moduleName: '',
              importedNames: [name],
            },
          });
        }
      } else if (specifier) {
        imports.push({
          importKind: 'python_from_import',
          specifier,
          line,
          language: 'python',
          pythonMeta: {
            dotCount,
            moduleName,
            importedNames,
          },
        });
      }
      return;
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  }

  visit(tree.rootNode);

  return {
    imports,
    ...(tree.rootNode.hasError
      ? { parseError: 'Syntax error detected in Python file; partial imports extracted.' }
      : {}),
  };
}

function resolveSafeRelativeSegments(
  sourceFile: string,
  specifierPath: string
): { valid: true; normalizedPath: string } | { valid: false; reason: MissingDependencyReason } {
  if (!specifierPath || specifierPath.includes('\0') || /^[a-zA-Z]:/.test(specifierPath)) {
    return { valid: false, reason: 'outside_repository_boundary' };
  }

  const slashNormalized = specifierPath.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/')) {
    return { valid: false, reason: 'outside_repository_boundary' };
  }

  const sourceDir = path.posix.dirname(normalizeRepoPath(sourceFile));
  const baseSegments = sourceDir === '.' ? [] : sourceDir.split('/').filter(Boolean);
  const rawSegments = slashNormalized.split('/');

  const stack = [...baseSegments];
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) {
        return { valid: false, reason: 'outside_repository_boundary' };
      }
      stack.pop();
    } else {
      stack.push(seg);
    }
  }

  return {
    valid: true,
    normalizedPath: stack.join('/'),
  };
}

function confirmWithinRoot(
  repoRootAbs: string | undefined,
  candidateRelPath: string
): boolean {
  if (!repoRootAbs) return true;
  const resolved = path.resolve(repoRootAbs, candidateRelPath);
  const normalizedRoot = path.resolve(repoRootAbs);
  return resolved.startsWith(normalizedRoot + path.sep);
}

function getJsPackageName(specifier: string): string {
  if (specifier.startsWith('node:')) {
    return specifier;
  }
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  const slashIdx = specifier.indexOf('/');
  return slashIdx === -1 ? specifier : specifier.slice(0, slashIdx);
}

function resolveJsImport(
  sourceFile: string,
  raw: RawImportStatement,
  repoFileSet: Set<string>,
  repoRootAbs?: string
):
  | { type: 'resolved'; targetFile: string }
  | { type: 'external'; packageName: string; isStandardLibrary: boolean }
  | { type: 'missing'; reason: MissingDependencyReason } {
  const spec = raw.specifier.trim();
  if (!spec) {
    return { type: 'missing', reason: 'missing_local_target' };
  }

  const normalizedSpec = spec.replace(/\\/g, '/');
  const isExplicitUnsafe =
    normalizedSpec.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedSpec) ||
    normalizedSpec.includes('\0') ||
    normalizedSpec === '..' ||
    normalizedSpec.startsWith('../');
  const isRelative = normalizedSpec.startsWith('./') || normalizedSpec.startsWith('../');

  if (!isRelative && !isExplicitUnsafe) {
    const packageName = getJsPackageName(normalizedSpec);
    return {
      type: 'external',
      packageName,
      isStandardLibrary: NODE_BUILTINS.has(packageName) || NODE_BUILTINS.has(normalizedSpec),
    };
  }

  const safeCheck = resolveSafeRelativeSegments(sourceFile, normalizedSpec);
  if (!safeCheck.valid) {
    return { type: 'missing', reason: safeCheck.reason };
  }

  const baseCandidate = safeCheck.normalizedPath;
  if (!baseCandidate || !confirmWithinRoot(repoRootAbs, baseCandidate)) {
    return { type: 'missing', reason: 'outside_repository_boundary' };
  }

  const candidates: string[] = [baseCandidate];
  for (const ext of JS_EXTENSIONS) {
    if (!baseCandidate.endsWith(ext)) {
      candidates.push(`${baseCandidate}${ext}`);
    }
  }
  for (const idxFile of JS_INDEX_FILES) {
    candidates.push(`${baseCandidate}/${idxFile}`);
  }

  for (const candidate of candidates) {
    if (confirmWithinRoot(repoRootAbs, candidate) && repoFileSet.has(candidate)) {
      return { type: 'resolved', targetFile: candidate };
    }
  }

  return { type: 'missing', reason: 'missing_local_target' };
}

function resolvePythonCandidates(
  baseSegments: string[],
  moduleSegments: string[],
  repoFileSet: Set<string>,
  repoRootAbs?: string
): string | null {
  if (moduleSegments.length === 0) return null;
  const relPath = [...baseSegments, ...moduleSegments].join('/');
  const candidates = [`${relPath}.py`, `${relPath}/__init__.py`];

  for (const candidate of candidates) {
    if (confirmWithinRoot(repoRootAbs, candidate) && repoFileSet.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolvePythonImport(
  sourceFile: string,
  raw: RawImportStatement,
  repoFileSet: Set<string>,
  repoRootAbs?: string
):
  | { type: 'resolved'; targetFile: string }
  | { type: 'external'; packageName: string; isStandardLibrary: boolean }
  | { type: 'missing'; reason: MissingDependencyReason } {
  const meta = raw.pythonMeta;
  if (!meta) {
    return { type: 'missing', reason: 'missing_local_target' };
  }

  const { dotCount, moduleName, importedNames } = meta;

  if (
    moduleName.includes('/') ||
    moduleName.includes('\\') ||
    moduleName.includes('\0') ||
    raw.specifier.includes('..') && dotCount === 0
  ) {
    return { type: 'missing', reason: 'outside_repository_boundary' };
  }

  if (dotCount > 0) {
    const sourceDir = path.posix.dirname(normalizeRepoPath(sourceFile));
    const sourceSegments = sourceDir === '.' ? [] : sourceDir.split('/').filter(Boolean);
    const climbCount = dotCount - 1;

    if (climbCount > sourceSegments.length) {
      return { type: 'missing', reason: 'outside_repository_boundary' };
    }

    const baseSegments = sourceSegments.slice(0, sourceSegments.length - climbCount);
    const modSegments = moduleName ? moduleName.split('.').filter(Boolean) : [];

    if (modSegments.length > 0) {
      const resolved = resolvePythonCandidates(
        baseSegments,
        modSegments,
        repoFileSet,
        repoRootAbs
      );
      if (resolved) {
        return { type: 'resolved', targetFile: resolved };
      }

      // Handle `from .pkg import submodule`
      for (const name of importedNames) {
        const subResolved = resolvePythonCandidates(
          baseSegments,
          [...modSegments, ...name.split('.').filter(Boolean)],
          repoFileSet,
          repoRootAbs
        );
        if (subResolved) {
          return { type: 'resolved', targetFile: subResolved };
        }
      }

      return { type: 'missing', reason: 'missing_local_target' };
    }

    // Handle `from . import sibling`
    for (const name of importedNames) {
      const subResolved = resolvePythonCandidates(
        baseSegments,
        name.split('.').filter(Boolean),
        repoFileSet,
        repoRootAbs
      );
      if (subResolved) {
        return { type: 'resolved', targetFile: subResolved };
      }
    }

    if (baseSegments.length > 0) {
      const initCandidate = `${baseSegments.join('/')}/__init__.py`;
      if (confirmWithinRoot(repoRootAbs, initCandidate) && repoFileSet.has(initCandidate)) {
        return { type: 'resolved', targetFile: initCandidate };
      }
    }

    return { type: 'missing', reason: 'missing_local_target' };
  }

  // Non-relative Python import (e.g., `import os`, `from python.analyzer import count_lines`)
  const modSegments = moduleName.split('.').filter(Boolean);
  const topPackage = modSegments[0] || raw.specifier;

  // 1. Check repository root path
  const rootMatch = resolvePythonCandidates([], modSegments, repoFileSet, repoRootAbs);
  if (rootMatch) {
    return { type: 'resolved', targetFile: rootMatch };
  }

  // 2. Check `from pkg import submodule` at repository root
  for (const name of importedNames) {
    const subMatch = resolvePythonCandidates(
      [],
      [...modSegments, ...name.split('.').filter(Boolean)],
      repoFileSet,
      repoRootAbs
    );
    if (subMatch) {
      return { type: 'resolved', targetFile: subMatch };
    }
  }

  // 3. Check sibling directory when not a standard library module
  if (!PYTHON_STDLIB_MODULES.has(topPackage)) {
    const sourceDir = path.posix.dirname(normalizeRepoPath(sourceFile));
    const sourceSegments = sourceDir === '.' ? [] : sourceDir.split('/').filter(Boolean);
    if (sourceSegments.length > 0) {
      const siblingMatch = resolvePythonCandidates(
        sourceSegments,
        modSegments,
        repoFileSet,
        repoRootAbs
      );
      if (siblingMatch) {
        return { type: 'resolved', targetFile: siblingMatch };
      }
    }
  }

  return {
    type: 'external',
    packageName: topPackage,
    isStandardLibrary: PYTHON_STDLIB_MODULES.has(topPackage),
  };
}

export function analyzeRepositoryDependencies(params: {
  repositoryId: string;
  allRepoFilePaths: string[];
  sourceFiles: DependencySourceFile[];
  skippedFilesCount: number;
  repoRootAbs?: string;
}): RepositoryDependencies {
  const {
    repositoryId,
    allRepoFilePaths,
    sourceFiles,
    skippedFilesCount,
    repoRootAbs,
  } = params;

  const normalizedRepoFiles = new Set(allRepoFilePaths.map(normalizeRepoPath));

  const nodeMap = new Map<string, DependencyNode>();
  const edgeAccumulator = new Map<
    string,
    {
      sourceFile: string;
      targetFile: string;
      referencesMap: Map<string, ImportReference>;
    }
  >();
  const externalMap = new Map<string, ExternalDependency>();
  const missingMap = new Map<string, MissingDependency>();
  const fileErrors: Array<{
    filePath: string;
    language: SupportedParseLanguage;
    error: string;
  }> = [];

  for (const sf of sourceFiles) {
    const sourcePath = normalizeRepoPath(sf.filePath);
    if (!nodeMap.has(sourcePath)) {
      nodeMap.set(sourcePath, {
        id: sourcePath,
        filePath: sourcePath,
        language: sf.language,
        incomingCount: 0,
        outgoingCount: 0,
      });
    }

    let extracted: { imports: RawImportStatement[]; parseError?: string };
    try {
      extracted =
        sf.language === 'javascript'
          ? extractJavaScriptImports(sf.source)
          : extractPythonImports(sf.source);
    } catch (err) {
      fileErrors.push({
        filePath: sourcePath,
        language: sf.language,
        error: err instanceof Error ? err.message : 'Failed to parse file imports.',
      });
      continue;
    }

    if (extracted.parseError) {
      fileErrors.push({
        filePath: sourcePath,
        language: sf.language,
        error: extracted.parseError,
      });
    }

    for (const raw of extracted.imports) {
      const outcome =
        sf.language === 'javascript'
          ? resolveJsImport(sourcePath, raw, normalizedRepoFiles, repoRootAbs)
          : resolvePythonImport(sourcePath, raw, normalizedRepoFiles, repoRootAbs);

      if (outcome.type === 'resolved') {
        const targetFile = normalizeRepoPath(outcome.targetFile);
        const edgeId = `${sourcePath}->${targetFile}`;
        let acc = edgeAccumulator.get(edgeId);
        if (!acc) {
          acc = {
            sourceFile: sourcePath,
            targetFile,
            referencesMap: new Map(),
          };
          edgeAccumulator.set(edgeId, acc);
        }

        const refKey = `${raw.importKind}:${raw.specifier}:${raw.line}`;
        if (!acc.referencesMap.has(refKey)) {
          acc.referencesMap.set(refKey, {
            importKind: raw.importKind,
            specifier: raw.specifier,
            line: raw.line,
          });
        }

        if (!nodeMap.has(targetFile)) {
          const targetLang: SupportedParseLanguage = targetFile.endsWith('.py')
            ? 'python'
            : 'javascript';
          nodeMap.set(targetFile, {
            id: targetFile,
            filePath: targetFile,
            language: targetLang,
            incomingCount: 0,
            outgoingCount: 0,
          });
        }
      } else if (outcome.type === 'external') {
        const extId = `${sourcePath}::${raw.importKind}::${raw.specifier}::${raw.line}`;
        if (!externalMap.has(extId)) {
          externalMap.set(extId, {
            id: extId,
            sourceFile: sourcePath,
            packageName: outcome.packageName,
            specifier: raw.specifier,
            importKind: raw.importKind,
            language: sf.language,
            line: raw.line,
            isStandardLibrary: outcome.isStandardLibrary,
          });
        }
      } else {
        const missId = `${sourcePath}::${raw.importKind}::${raw.specifier}::${raw.line}`;
        if (!missingMap.has(missId)) {
          missingMap.set(missId, {
            id: missId,
            sourceFile: sourcePath,
            specifier: raw.specifier,
            importKind: raw.importKind,
            language: sf.language,
            line: raw.line,
            reason: outcome.reason,
          });
        }
      }
    }
  }

  const edges: DependencyEdge[] = [];
  for (const [edgeId, acc] of edgeAccumulator.entries()) {
    const references = Array.from(acc.referencesMap.values()).sort(
      (a, b) => a.line - b.line || a.specifier.localeCompare(b.specifier)
    );
    const importKinds = Array.from(new Set(references.map((r) => r.importKind))).sort();
    const specifiers = Array.from(new Set(references.map((r) => r.specifier)));
    const lines = Array.from(new Set(references.map((r) => r.line))).sort((a, b) => a - b);

    edges.push({
      id: edgeId,
      sourceFile: acc.sourceFile,
      targetFile: acc.targetFile,
      importKinds,
      specifiers,
      lines,
      references,
      count: references.length,
    });

    const sourceNode = nodeMap.get(acc.sourceFile);
    if (sourceNode) sourceNode.outgoingCount += 1;

    const targetNode = nodeMap.get(acc.targetFile);
    if (targetNode) targetNode.incomingCount += 1;
  }

  edges.sort(
    (a, b) =>
      a.sourceFile.localeCompare(b.sourceFile) || a.targetFile.localeCompare(b.targetFile)
  );

  const nodes = Array.from(nodeMap.values()).sort((a, b) =>
    a.filePath.localeCompare(b.filePath)
  );

  const externalDependencies = Array.from(externalMap.values()).sort(
    (a, b) => a.sourceFile.localeCompare(b.sourceFile) || a.line - b.line
  );

  const missingDependencies = Array.from(missingMap.values()).sort(
    (a, b) => a.sourceFile.localeCompare(b.sourceFile) || a.line - b.line
  );

  return {
    repositoryId,
    analyzedAt: new Date().toISOString(),
    totalFilesScanned: allRepoFilePaths.length,
    supportedFilesCount: sourceFiles.length,
    skippedFilesCount,
    errorFilesCount: fileErrors.length,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    externalDependencyCount: externalDependencies.length,
    missingDependencyCount: missingDependencies.length,
    nodes,
    edges,
    externalDependencies,
    missingDependencies,
    fileErrors,
  };
}
