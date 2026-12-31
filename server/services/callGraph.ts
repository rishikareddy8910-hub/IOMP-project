import type Parser from 'tree-sitter';
import type {
  ExtractedSymbol,
  InferredStaticFlowResponse,
  RepositoryAnalysis,
  RepositoryDependencies,
  StaticFlowEdge,
  StaticFlowNode,
  StaticFlowStep,
  SupportedParseLanguage,
  SymbolCallersResponse,
  SymbolKind,
  SymbolReferenceKind,
  SymbolUsageSite,
} from '../../src/types/repository.ts';
import { parseSyntaxTree } from './codeParser.ts';
import { normalizeRepoPath } from './dependencyResolver.ts';

type SyntaxNode = Parser.SyntaxNode;

export interface StaticSourceFile {
  filePath: string;
  language: SupportedParseLanguage;
  source: string;
}

interface ScopeFrame {
  name: string;
  kind: SymbolKind;
  startLine: number;
}

interface ExtractedCallSite {
  filePath: string;
  language: SupportedParseLanguage;
  calleeName: string;
  line: number;
  column: number;
  snippet: string;
  callerName?: string;
  callerKind: SymbolKind | 'module';
  callerLine: number;
}

const STATIC_FLOW_DISCLAIMER =
  'Inferred static flow derived from AST call sites and resolved imports. Does not execute source code or trace runtime branches, dynamic dispatch, or callbacks.';

const MAX_SNIPPET_LENGTH = 160;
const MAX_FLOW_STEPS = 120;

function formatSnippet(lines: string[], lineNumber: number): string {
  const raw = lines[lineNumber - 1] ?? '';
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_SNIPPET_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_SNIPPET_LENGTH - 1)}…`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCalleeIdentifier(node: SyntaxNode | null): { name: string; node: SyntaxNode } | null {
  if (!node) return null;
  if (node.type === 'identifier') {
    return { name: node.text.trim(), node };
  }
  if (node.type === 'member_expression') {
    const prop = node.childForFieldName('property');
    if (prop && (prop.type === 'property_identifier' || prop.type === 'identifier')) {
      return { name: prop.text.trim(), node: prop };
    }
  }
  if (node.type === 'attribute') {
    const attr = node.childForFieldName('attribute');
    if (attr && attr.type === 'identifier') {
      return { name: attr.text.trim(), node: attr };
    }
  }
  return null;
}

function isJsExportContext(node: SyntaxNode): boolean {
  let current: SyntaxNode | null = node.parent;
  let depth = 0;
  while (current && depth < 6) {
    if (current.type === 'export_statement' || current.type === 'export_specifier') {
      return true;
    }
    if (current.type === 'assignment_expression') {
      const leftText = current.childForFieldName('left')?.text ?? '';
      if (leftText === 'module.exports' || leftText.startsWith('exports.')) {
        return true;
      }
    }
    current = current.parent;
    depth += 1;
  }
  return false;
}

function isJsImportContext(node: SyntaxNode): boolean {
  let current: SyntaxNode | null = node.parent;
  let depth = 0;
  while (current && depth < 7) {
    if (
      current.type === 'import_statement' ||
      current.type === 'import_specifier' ||
      current.type === 'namespace_import' ||
      current.type === 'import_clause'
    ) {
      return true;
    }
    if (current.type === 'variable_declarator') {
      const value = current.childForFieldName('value');
      if (
        value?.type === 'call_expression' &&
        value.childForFieldName('function')?.text === 'require'
      ) {
        return true;
      }
    }
    current = current.parent;
    depth += 1;
  }
  return false;
}

function isInsideJsParameters(node: SyntaxNode): boolean {
  let current: SyntaxNode | null = node.parent;
  let depth = 0;
  while (current && depth < 4) {
    if (current.type === 'formal_parameters') return true;
    if (current.type === 'arrow_function' && current.childForFieldName('parameter')?.id === node.id) {
      return true;
    }
    current = current.parent;
    depth += 1;
  }
  return false;
}

function isJsDefinitionNameNode(node: SyntaxNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (
    (parent.type === 'function_declaration' ||
      parent.type === 'generator_function_declaration' ||
      parent.type === 'function_expression' ||
      parent.type === 'generator_function' ||
      parent.type === 'class_declaration' ||
      parent.type === 'class' ||
      parent.type === 'method_definition') &&
    parent.childForFieldName('name')?.id === node.id
  ) {
    return true;
  }
  if (parent.type === 'field_definition' && parent.childForFieldName('property')?.id === node.id) {
    const value = parent.childForFieldName('value');
    if (
      value &&
      (value.type === 'arrow_function' ||
        value.type === 'function_expression' ||
        value.type === 'generator_function')
    ) {
      return true;
    }
  }
  if (parent.type === 'variable_declarator' && parent.childForFieldName('name')?.id === node.id) {
    const value = parent.childForFieldName('value');
    if (
      value &&
      (value.type === 'arrow_function' ||
        value.type === 'function_expression' ||
        value.type === 'generator_function' ||
        value.type === 'class')
    ) {
      return true;
    }
  }
  return false;
}

function isPyImportContext(node: SyntaxNode): boolean {
  let current: SyntaxNode | null = node.parent;
  let depth = 0;
  while (current && depth < 5) {
    if (current.type === 'import_statement' || current.type === 'import_from_statement') {
      return true;
    }
    current = current.parent;
    depth += 1;
  }
  return false;
}

function isPyDefinitionNameNode(node: SyntaxNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (
    (parent.type === 'function_definition' || parent.type === 'class_definition') &&
    parent.childForFieldName('name')?.id === node.id
  ) {
    return true;
  }
  return false;
}

function isInsidePyParameters(node: SyntaxNode): boolean {
  let current: SyntaxNode | null = node.parent;
  let depth = 0;
  while (current && depth < 4) {
    if (current.type === 'parameters' || current.type === 'lambda_parameters') return true;
    current = current.parent;
    depth += 1;
  }
  return false;
}

function pushJsScopeIfApplicable(node: SyntaxNode, currentStack: ScopeFrame[]): ScopeFrame[] | null {
  const parent = currentStack[currentStack.length - 1];
  const line = node.startPosition.row + 1;

  if (node.type === 'class_declaration') {
    const name = node.childForFieldName('name')?.text?.trim();
    if (name) return [...currentStack, { name, kind: 'class', startLine: line }];
  }
  if (node.type === 'function_declaration' || node.type === 'generator_function_declaration') {
    const name = node.childForFieldName('name')?.text?.trim();
    if (name) return [...currentStack, { name, kind: 'function', startLine: line }];
  }
  if (node.type === 'method_definition') {
    const name = node.childForFieldName('name')?.text?.trim();
    if (name) {
      return [
        ...currentStack,
        { name, kind: parent?.kind === 'class' ? 'method' : 'function', startLine: line },
      ];
    }
  }
  if (node.type === 'field_definition') {
    const name = node.childForFieldName('property')?.text?.trim();
    const val = node.childForFieldName('value');
    if (
      name &&
      val &&
      (val.type === 'arrow_function' ||
        val.type === 'function_expression' ||
        val.type === 'generator_function')
    ) {
      return [
        ...currentStack,
        { name, kind: parent?.kind === 'class' ? 'method' : 'arrow_function', startLine: line },
      ];
    }
  }
  if (node.type === 'variable_declarator') {
    const nameNode = node.childForFieldName('name');
    const val = node.childForFieldName('value');
    if (nameNode?.type === 'identifier' && val) {
      const name = nameNode.text.trim();
      if (val.type === 'arrow_function') {
        return [...currentStack, { name, kind: 'arrow_function', startLine: line }];
      }
      if (val.type === 'function_expression' || val.type === 'generator_function') {
        return [...currentStack, { name, kind: 'function', startLine: line }];
      }
      if (val.type === 'class') {
        return [...currentStack, { name, kind: 'class', startLine: line }];
      }
    }
  }
  return null;
}

function pushPyScopeIfApplicable(node: SyntaxNode, currentStack: ScopeFrame[]): ScopeFrame[] | null {
  const parent = currentStack[currentStack.length - 1];
  const line = node.startPosition.row + 1;
  if (node.type === 'class_definition') {
    const name = node.childForFieldName('name')?.text?.trim();
    if (name) return [...currentStack, { name, kind: 'class', startLine: line }];
  }
  if (node.type === 'function_definition') {
    const name = node.childForFieldName('name')?.text?.trim();
    if (name) {
      return [
        ...currentStack,
        { name, kind: parent?.kind === 'class' ? 'method' : 'function', startLine: line },
      ];
    }
  }
  return null;
}

function isDefinitionLineMatch(
  filePath: string,
  line: number,
  definitions: ExtractedSymbol[]
): boolean {
  return definitions.some((def) => def.filePath === filePath && def.startLine === line);
}

function extractUsagesFromFile(
  file: StaticSourceFile,
  symbolName: string,
  definitions: ExtractedSymbol[]
): { usages: SymbolUsageSite[]; usedFallback: boolean } {
  const normalizedPath = normalizeRepoPath(file.filePath);
  const lines = file.source.split(/\r?\n/);
  const definitionFiles = new Set(definitions.map((d) => normalizeRepoPath(d.filePath)));
  const isDefinitionFile = definitionFiles.has(normalizedPath);
  const usages: SymbolUsageSite[] = [];
  const seenKeys = new Set<string>();
  let parseHadError = false;
  let parseThrew = false;

  function pushUsage(entry: Omit<SymbolUsageSite, 'id' | 'isDefinitionFile'>) {
    const key = `${entry.filePath}:${entry.line}:${entry.column}:${entry.kind}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    usages.push({
      ...entry,
      id: `${entry.filePath}::${entry.line}:${entry.column}::${entry.kind}`,
      isDefinitionFile,
    });
  }

  try {
    const tree = parseSyntaxTree(file.language, file.source);
    parseHadError = tree.rootNode.hasError;

    const visit = (node: SyntaxNode, scopeStack: ScopeFrame[]) => {
      const nextStack =
        file.language === 'javascript'
          ? pushJsScopeIfApplicable(node, scopeStack)
          : pushPyScopeIfApplicable(node, scopeStack);
      const activeStack = nextStack ?? scopeStack;
      const enclosing = scopeStack[scopeStack.length - 1];

      if (file.language === 'javascript') {
        if (node.type === 'call_expression') {
          const callee = getCalleeIdentifier(node.childForFieldName('function'));
          if (callee && callee.name === symbolName) {
            const line = callee.node.startPosition.row + 1;
            const column = callee.node.startPosition.column + 1;
            pushUsage({
              filePath: normalizedPath,
              language: 'javascript',
              line,
              column,
              snippet: formatSnippet(lines, line),
              kind: 'call',
              callerName: enclosing?.name,
              callerKind: enclosing?.kind ?? 'module',
              matchMethod: 'ast',
            });
          }
        } else if (node.type === 'new_expression') {
          const ctor = getCalleeIdentifier(node.childForFieldName('constructor'));
          if (ctor && ctor.name === symbolName) {
            const line = ctor.node.startPosition.row + 1;
            const column = ctor.node.startPosition.column + 1;
            pushUsage({
              filePath: normalizedPath,
              language: 'javascript',
              line,
              column,
              snippet: formatSnippet(lines, line),
              kind: 'new_call',
              callerName: enclosing?.name,
              callerKind: enclosing?.kind ?? 'module',
              matchMethod: 'ast',
            });
          }
        } else if (
          (node.type === 'identifier' ||
            node.type === 'shorthand_property_identifier' ||
            node.type === 'property_identifier' ||
            (node.type === 'shorthand_property_identifier_pattern' && isJsImportContext(node))) &&
          node.text.trim() === symbolName
        ) {
          if (!isJsDefinitionNameNode(node) && !isInsideJsParameters(node)) {
            const parent = node.parent;
            const isAlreadyCallCallee =
              (parent?.type === 'call_expression' &&
                parent.childForFieldName('function')?.id === node.id) ||
              (parent?.type === 'new_expression' &&
                parent.childForFieldName('constructor')?.id === node.id) ||
              (parent?.type === 'member_expression' &&
                parent.childForFieldName('property')?.id === node.id &&
                (parent.parent?.type === 'call_expression' ||
                  parent.parent?.type === 'new_expression'));

            if (!isAlreadyCallCallee) {
              const line = node.startPosition.row + 1;
              const column = node.startPosition.column + 1;
              let kind: SymbolReferenceKind = 'reference';
              if (isJsImportContext(node)) {
                kind = 'import';
              } else if (isJsExportContext(node)) {
                kind = 'export';
              }
              pushUsage({
                filePath: normalizedPath,
                language: 'javascript',
                line,
                column,
                snippet: formatSnippet(lines, line),
                kind,
                callerName: enclosing?.name,
                callerKind: enclosing?.kind ?? 'module',
                matchMethod: 'ast',
              });
            }
          }
        }
      } else {
        // Python
        if (node.type === 'call') {
          const callee = getCalleeIdentifier(node.childForFieldName('function'));
          if (callee && callee.name === symbolName) {
            const line = callee.node.startPosition.row + 1;
            const column = callee.node.startPosition.column + 1;
            pushUsage({
              filePath: normalizedPath,
              language: 'python',
              line,
              column,
              snippet: formatSnippet(lines, line),
              kind: 'call',
              callerName: enclosing?.name,
              callerKind: enclosing?.kind ?? 'module',
              matchMethod: 'ast',
            });
          }
        } else if (node.type === 'identifier' && node.text.trim() === symbolName) {
          if (!isPyDefinitionNameNode(node) && !isInsidePyParameters(node)) {
            const parent = node.parent;
            const isAlreadyCallCallee =
              (parent?.type === 'call' && parent.childForFieldName('function')?.id === node.id) ||
              (parent?.type === 'attribute' &&
                parent.childForFieldName('attribute')?.id === node.id &&
                parent.parent?.type === 'call');

            if (!isAlreadyCallCallee) {
              const line = node.startPosition.row + 1;
              const column = node.startPosition.column + 1;
              const kind: SymbolReferenceKind = isPyImportContext(node) ? 'import' : 'reference';
              pushUsage({
                filePath: normalizedPath,
                language: 'python',
                line,
                column,
                snippet: formatSnippet(lines, line),
                kind,
                callerName: enclosing?.name,
                callerKind: enclosing?.kind ?? 'module',
                matchMethod: 'ast',
              });
            }
          }
        }
      }

      for (const child of node.namedChildren) {
        visit(child, activeStack);
      }
    };

    visit(tree.rootNode, []);
  } catch {
    parseThrew = true;
  }

  let usedFallback = false;
  if (parseThrew || (parseHadError && usages.length === 0)) {
    const pattern = new RegExp(`\\b${escapeRegExp(symbolName)}\\b`);
    const defDeclPattern =
      file.language === 'python'
        ? new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${escapeRegExp(symbolName)}\\b`)
        : new RegExp(
            `^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function\\*?|class)\\s+${escapeRegExp(symbolName)}\\b`
          );

    for (let i = 0; i < lines.length; i += 1) {
      const lineNumber = i + 1;
      const lineText = lines[i];
      if (!pattern.test(lineText)) continue;
      if (isDefinitionLineMatch(normalizedPath, lineNumber, definitions) && defDeclPattern.test(lineText)) {
        continue;
      }
      usedFallback = true;
      const matchIdx = lineText.search(pattern);
      pushUsage({
        filePath: normalizedPath,
        language: file.language,
        line: lineNumber,
        column: matchIdx >= 0 ? matchIdx + 1 : 1,
        snippet: formatSnippet(lines, lineNumber),
        kind: 'text_match',
        callerKind: 'module',
        matchMethod: 'text_fallback',
      });
    }
  }

  return { usages, usedFallback };
}

const KIND_PRIORITY: Record<SymbolReferenceKind, number> = {
  call: 0,
  new_call: 1,
  import: 2,
  reference: 3,
  export: 4,
  text_match: 5,
};

export function lookupSymbolCallers(params: {
  repositoryId: string;
  analysis: RepositoryAnalysis;
  sourceFiles: StaticSourceFile[];
  symbolId?: string;
  symbolName?: string;
  filePath?: string;
}): SymbolCallersResponse {
  const { repositoryId, analysis, sourceFiles, symbolId, filePath } = params;
  const normalizedTargetFile = filePath ? normalizeRepoPath(filePath) : undefined;

  let primaryDefinition: ExtractedSymbol | null = null;
  if (symbolId) {
    primaryDefinition = analysis.symbols.find((s) => s.id === symbolId) ?? null;
  }

  const resolvedName = (params.symbolName || primaryDefinition?.name || '').trim();
  if (!resolvedName) {
    return {
      repositoryId,
      symbolName: '',
      symbolId,
      definition: null,
      definitions: [],
      usages: [],
      totalMatches: 0,
      callCount: 0,
      referenceCount: 0,
      filesSearched: sourceFiles.length,
      usedFallbackFiles: 0,
    };
  }

  const matchingDefinitions = analysis.symbols.filter((s) => s.name === resolvedName);
  if (!primaryDefinition) {
    if (normalizedTargetFile) {
      primaryDefinition =
        matchingDefinitions.find((s) => normalizeRepoPath(s.filePath) === normalizedTargetFile) ??
        null;
    }
    if (!primaryDefinition && matchingDefinitions.length > 0) {
      primaryDefinition = matchingDefinitions[0];
    }
  }

  const allUsages: SymbolUsageSite[] = [];
  let usedFallbackFiles = 0;

  for (const sf of sourceFiles) {
    if (!sf.source.includes(resolvedName)) continue;
    const { usages, usedFallback } = extractUsagesFromFile(sf, resolvedName, matchingDefinitions);
    if (usedFallback) usedFallbackFiles += 1;
    allUsages.push(...usages);
  }

  allUsages.sort((a, b) => {
    const kindDiff = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
    if (kindDiff !== 0) return kindDiff;
    if (a.isDefinitionFile !== b.isDefinitionFile) {
      return a.isDefinitionFile ? 1 : -1;
    }
    const fileDiff = a.filePath.localeCompare(b.filePath);
    if (fileDiff !== 0) return fileDiff;
    return a.line - b.line || a.column - b.column;
  });

  const callCount = allUsages.filter((u) => u.kind === 'call' || u.kind === 'new_call').length;
  const referenceCount = allUsages.length - callCount;

  return {
    repositoryId,
    symbolName: resolvedName,
    symbolId: primaryDefinition?.id ?? symbolId,
    definition: primaryDefinition,
    definitions: matchingDefinitions,
    usages: allUsages,
    totalMatches: allUsages.length,
    callCount,
    referenceCount,
    filesSearched: sourceFiles.length,
    usedFallbackFiles,
  };
}

function extractCallSitesFromFile(file: StaticSourceFile): ExtractedCallSite[] {
  const normalizedPath = normalizeRepoPath(file.filePath);
  const lines = file.source.split(/\r?\n/);
  const calls: ExtractedCallSite[] = [];

  try {
    const tree = parseSyntaxTree(file.language, file.source);

    const visit = (node: SyntaxNode, scopeStack: ScopeFrame[]) => {
      const nextStack =
        file.language === 'javascript'
          ? pushJsScopeIfApplicable(node, scopeStack)
          : pushPyScopeIfApplicable(node, scopeStack);
      const activeStack = nextStack ?? scopeStack;
      const enclosing = scopeStack[scopeStack.length - 1];

      if (file.language === 'javascript') {
        if (node.type === 'call_expression' || node.type === 'new_expression') {
          const field = node.type === 'call_expression' ? 'function' : 'constructor';
          const callee = getCalleeIdentifier(node.childForFieldName(field));
          if (callee && callee.name && callee.name !== 'require') {
            const line = callee.node.startPosition.row + 1;
            const column = callee.node.startPosition.column + 1;
            calls.push({
              filePath: normalizedPath,
              language: 'javascript',
              calleeName: callee.name,
              line,
              column,
              snippet: formatSnippet(lines, line),
              callerName: enclosing?.name,
              callerKind: enclosing?.kind ?? 'module',
              callerLine: enclosing?.startLine ?? 1,
            });
          }
        }
      } else if (node.type === 'call') {
        const callee = getCalleeIdentifier(node.childForFieldName('function'));
        if (callee && callee.name) {
          const line = callee.node.startPosition.row + 1;
          const column = callee.node.startPosition.column + 1;
          calls.push({
            filePath: normalizedPath,
            language: 'python',
            calleeName: callee.name,
            line,
            column,
            snippet: formatSnippet(lines, line),
            callerName: enclosing?.name,
            callerKind: enclosing?.kind ?? 'module',
            callerLine: enclosing?.startLine ?? 1,
          });
        }
      }

      for (const child of node.namedChildren) {
        visit(child, activeStack);
      }
    };

    visit(tree.rootNode, []);
  } catch {
    // Gracefully skip files that fail to parse
  }

  return calls;
}

function makeFlowNodeId(filePath: string, symbolName: string): string {
  return `${filePath}::${symbolName}`;
}

export function buildInferredStaticFlow(params: {
  repositoryId: string;
  analysis: RepositoryAnalysis;
  dependencies: RepositoryDependencies;
  sourceFiles: StaticSourceFile[];
  entryFile?: string;
}): InferredStaticFlowResponse {
  const { repositoryId, analysis, dependencies, sourceFiles, entryFile } = params;
  const normalizedEntryFile = entryFile ? normalizeRepoPath(entryFile) : null;

  const symbolsByName = new Map<string, ExtractedSymbol[]>();
  for (const sym of analysis.symbols) {
    const list = symbolsByName.get(sym.name) ?? [];
    list.push(sym);
    symbolsByName.set(sym.name, list);
  }

  const importedTargetsByFile = new Map<string, Set<string>>();
  for (const edge of dependencies.edges) {
    const src = normalizeRepoPath(edge.sourceFile);
    const tgt = normalizeRepoPath(edge.targetFile);
    const set = importedTargetsByFile.get(src) ?? new Set<string>();
    set.add(tgt);
    importedTargetsByFile.set(src, set);
  }

  const nodeMap = new Map<string, StaticFlowNode>();
  const edgeMap = new Map<string, StaticFlowEdge>();

  function ensureNode(
    filePath: string,
    symbolName: string,
    kind: SymbolKind | 'module',
    line: number
  ): StaticFlowNode {
    const id = makeFlowNodeId(filePath, symbolName);
    let node = nodeMap.get(id);
    if (!node) {
      node = {
        id,
        filePath,
        symbolName,
        kind,
        line,
        incomingCount: 0,
        outgoingCount: 0,
      };
      nodeMap.set(id, node);
    }
    return node;
  }

  for (const sf of sourceFiles) {
    const callerFile = normalizeRepoPath(sf.filePath);
    const importedFiles = importedTargetsByFile.get(callerFile);
    const callSites = extractCallSitesFromFile(sf);

    for (const site of callSites) {
      const candidates = symbolsByName.get(site.calleeName);
      if (!candidates || candidates.length === 0) continue;

      let target: ExtractedSymbol | null = null;
      let matchConfidence: 'direct' | 'name_match' = 'direct';

      // 1. Prefer symbol defined in the same file
      const sameFile = candidates.find((c) => normalizeRepoPath(c.filePath) === callerFile);
      if (sameFile) {
        target = sameFile;
        matchConfidence = 'direct';
      }

      // 2. Next prefer symbol defined in a directly imported file
      if (!target && importedFiles && importedFiles.size > 0) {
        const importedMatch = candidates.find((c) =>
          importedFiles.has(normalizeRepoPath(c.filePath))
        );
        if (importedMatch) {
          target = importedMatch;
          matchConfidence = 'direct';
        }
      }

      // 3. Fallback to unique repo-wide symbol name match (same language)
      if (!target) {
        const sameLang = candidates.filter((c) => c.language === site.language);
        if (sameLang.length === 1) {
          target = sameLang[0];
          matchConfidence = 'name_match';
        }
      }

      if (!target) continue;

      const fromSymbol = site.callerName || '(module)';
      const toFile = normalizeRepoPath(target.filePath);

      // Avoid degenerate self-edge from a symbol calling itself only if identical line
      const edgeId = `${callerFile}::${fromSymbol}->${toFile}::${target.name}@${site.line}`;
      if (edgeMap.has(edgeId)) continue;

      ensureNode(callerFile, fromSymbol, site.callerKind, site.callerLine);
      ensureNode(toFile, target.name, target.kind, target.startLine);

      edgeMap.set(edgeId, {
        id: edgeId,
        fromFile: callerFile,
        fromSymbol,
        fromKind: site.callerKind,
        fromLine: site.callerLine,
        toFile,
        toSymbol: target.name,
        toKind: target.kind,
        toLine: target.startLine,
        callLine: site.line,
        snippet: site.snippet,
        crossFile: callerFile !== toFile,
        matchConfidence,
      });
    }
  }

  const allEdges = Array.from(edgeMap.values()).sort(
    (a, b) =>
      a.fromFile.localeCompare(b.fromFile) ||
      a.callLine - b.callLine ||
      a.toSymbol.localeCompare(b.toSymbol)
  );

  for (const edge of allEdges) {
    const srcNode = nodeMap.get(makeFlowNodeId(edge.fromFile, edge.fromSymbol));
    const tgtNode = nodeMap.get(makeFlowNodeId(edge.toFile, edge.toSymbol));
    if (srcNode) srcNode.outgoingCount += 1;
    if (tgtNode) tgtNode.incomingCount += 1;
  }

  const allNodes = Array.from(nodeMap.values()).sort(
    (a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line
  );

  const availableFiles = Array.from(
    new Set(allEdges.map((edge) => edge.fromFile))
  ).sort((a, b) => a.localeCompare(b));

  const entryPoints = allNodes
    .filter((node) => node.kind === 'module' || (node.incomingCount === 0 && node.outgoingCount > 0))
    .sort((a, b) => {
      if (a.kind !== b.kind) {
        if (a.kind === 'module') return -1;
        if (b.kind === 'module') return 1;
      }
      return a.filePath.localeCompare(b.filePath) || a.line - b.line;
    });

  // Build adjacency map for BFS ordering
  const outgoingByNode = new Map<string, StaticFlowEdge[]>();
  for (const edge of allEdges) {
    const key = makeFlowNodeId(edge.fromFile, edge.fromSymbol);
    const list = outgoingByNode.get(key) ?? [];
    list.push(edge);
    outgoingByNode.set(key, list);
  }

  const seeds = normalizedEntryFile
    ? entryPoints.filter((n) => n.filePath === normalizedEntryFile)
    : entryPoints;

  const fallbackSeeds =
    seeds.length > 0
      ? seeds
      : normalizedEntryFile
        ? allNodes.filter((n) => n.filePath === normalizedEntryFile && n.outgoingCount > 0)
        : allNodes.filter((n) => n.outgoingCount > 0).slice(0, 5);

  const steps: StaticFlowStep[] = [];
  const visitedEdges = new Set<string>();
  const queuedNodes = new Set<string>();
  const queue: Array<{ nodeId: string; depth: number }> = [];

  for (const seed of fallbackSeeds) {
    if (!queuedNodes.has(seed.id)) {
      queuedNodes.add(seed.id);
      queue.push({ nodeId: seed.id, depth: 0 });
    }
  }

  while (queue.length > 0 && steps.length < MAX_FLOW_STEPS) {
    const current = queue.shift();
    if (!current) break;

    const outgoing = outgoingByNode.get(current.nodeId) ?? [];
    for (const edge of outgoing) {
      if (steps.length >= MAX_FLOW_STEPS) break;
      if (visitedEdges.has(edge.id)) continue;
      visitedEdges.add(edge.id);

      steps.push({
        depth: current.depth,
        fromFile: edge.fromFile,
        fromSymbol: edge.fromSymbol,
        fromKind: edge.fromKind,
        toFile: edge.toFile,
        toSymbol: edge.toSymbol,
        toKind: edge.toKind,
        callLine: edge.callLine,
        targetLine: edge.toLine,
        snippet: edge.snippet,
        crossFile: edge.crossFile,
        matchConfidence: edge.matchConfidence,
      });

      const targetNodeId = makeFlowNodeId(edge.toFile, edge.toSymbol);
      if (!queuedNodes.has(targetNodeId) && current.depth < 8) {
        queuedNodes.add(targetNodeId);
        queue.push({ nodeId: targetNodeId, depth: current.depth + 1 });
      }
    }
  }

  return {
    repositoryId,
    analyzedAt: new Date().toISOString(),
    disclaimer: STATIC_FLOW_DISCLAIMER,
    entryFile: normalizedEntryFile,
    availableFiles,
    entryPoints,
    nodes: allNodes,
    edges: allEdges,
    steps,
  };
}
