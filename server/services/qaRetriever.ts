import type {
  ExtractedSymbol,
  InferredStaticFlowResponse,
  QaCitation,
  QaRetrievedFile,
  QaRetrievedSymbol,
  RepositoryAnalysis,
  RepositoryDependencies,
  SymbolCallersResponse,
} from '../../src/types/repository.ts';
import {
  buildInferredStaticFlow,
  lookupSymbolCallers,
  type StaticSourceFile,
} from './callGraph.ts';
import { normalizeRepoPath } from './dependencyResolver.ts';

export interface ReadableRepoFile {
  filePath: string;
  language: string;
  content: string;
  lineCount: number;
  lines: string[];
  parseLanguage: 'javascript' | 'python' | null;
}

export interface RetrievedQaContext {
  contextText: string;
  retrievedFiles: QaRetrievedFile[];
  retrievedSymbols: QaRetrievedSymbol[];
  fallbackAnswer: string;
  fallbackGrounded: boolean;
  fallbackCitations: QaCitation[];
  validFileLineCounts: Map<string, number>;
  lineLookup: Map<string, string[]>;
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into',
  'about', 'how', 'does', 'do', 'did', 'what', 'where', 'which', 'who', 'when',
  'why', 'can', 'could', 'would', 'should', 'will', 'this', 'that', 'these',
  'those', 'it', 'its', 'used', 'use', 'using', 'called', 'call', 'calls',
  'work', 'works', 'working', 'defined', 'define', 'definition', 'file', 'files',
  'code', 'repo', 'repository', 'project', 'function', 'functions', 'method',
  'methods', 'class', 'classes', 'explain', 'show', 'find', 'tell', 'me', 'give',
  'all', 'any', 'there', 'and', 'or', 'not', 'but', 'if', 'then',
]);

const MAX_CONTEXT_FILES = 6;
const MAX_MATCHED_SYMBOLS = 6;
const MAX_FILE_EXCERPT_LINES = 80;
const MAX_CONTEXT_CHARS = 24000;

function tokenizeQuestion(question: string): {
  identifiers: string[];
  keywords: string[];
} {
  const rawTokens = question.match(/[A-Za-z_][A-Za-z0-9_./-]*/g) ?? [];
  const identifiers = new Set<string>();
  const keywords = new Set<string>();

  for (const raw of rawTokens) {
    const cleaned = raw.replace(/^\.+|\.+$/g, '').trim();
    if (!cleaned || cleaned.length < 2) continue;
    const lower = cleaned.toLowerCase();
    if (STOP_WORDS.has(lower)) continue;

    keywords.add(lower);
    if (
      cleaned.includes('_') ||
      cleaned.includes('.') ||
      cleaned.includes('/') ||
      /[a-z][A-Z]/.test(cleaned) ||
      cleaned.length >= 3
    ) {
      identifiers.add(cleaned);
    }
  }

  return {
    identifiers: Array.from(identifiers),
    keywords: Array.from(keywords),
  };
}

function isRepoWideRelationshipQuestion(question: string): boolean {
  const lower = question.toLowerCase();
  return (
    /\b(depend|depends|depended|dependency|dependencies|dependent)\b/.test(lower) ||
    /\b(import|imports|imported|importing)\b/.test(lower) ||
    /\b(require|requires|required)\b/.test(lower) ||
    /\b(relationship|relationships|related|relate)\b/.test(lower) ||
    /\b(connect|connects|connected|connection|connections)\b/.test(lower) ||
    /\beach other\b/.test(lower) ||
    /\b(architecture|architectural|overview|structure|layout|graph|module|modules)\b/.test(lower) ||
    /\b(how .* files|which files|all files|repository flow|execution flow|call flow)\b/.test(lower)
  );
}

function makeSnippet(lines: string[], startLine: number, endLine: number): string {
  const safeStart = Math.max(1, startLine);
  const safeEnd = Math.min(lines.length, Math.max(safeStart, endLine));
  return lines
    .slice(safeStart - 1, safeEnd)
    .slice(0, 3)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' | ')
    .slice(0, 180);
}

function formatNumberedLines(lines: string[], startLine: number, endLine: number): string {
  const safeStart = Math.max(1, startLine);
  const safeEnd = Math.min(lines.length, Math.max(safeStart, endLine));
  const out: string[] = [];
  for (let lineNum = safeStart; lineNum <= safeEnd; lineNum += 1) {
    out.push(`L${lineNum}: ${lines[lineNum - 1] ?? ''}`);
  }
  return out.join('\n');
}

function formatSymbolLine(sym: ExtractedSymbol): string {
  const sig =
    sym.kind === 'class'
      ? `class ${sym.name}`
      : `${sym.name}(${sym.parameters.join(', ')})`;
  return `${sig} [${sym.kind}] — ${sym.filePath}:L${sym.startLine}-${sym.endLine}`;
}

function findMatchingSymbols(
  analysis: RepositoryAnalysis,
  question: string,
  keywords: string[],
  activeFilePath?: string | null
): ExtractedSymbol[] {
  const lowerQuestion = question.toLowerCase();
  const normalizedActive = activeFilePath ? normalizeRepoPath(activeFilePath) : null;

  const scored: Array<{ symbol: ExtractedSymbol; score: number }> = [];

  for (const sym of analysis.symbols) {
    const nameLower = sym.name.toLowerCase();
    let score = 0;

    // Exact identifier mention in question (e.g. "formatGreeting", "main()")
    const exactRegex = new RegExp(`\\b${sym.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (exactRegex.test(question)) {
      score += 120;
    } else if (lowerQuestion.includes(nameLower) && nameLower.length >= 3) {
      score += 65;
    }

    for (const kw of keywords) {
      if (nameLower === kw) score += 45;
      else if (nameLower.includes(kw) && kw.length >= 3) score += 20;
      else if (sym.filePath.toLowerCase().includes(kw) && kw.length >= 3) score += 10;
    }

    if (normalizedActive && normalizeRepoPath(sym.filePath) === normalizedActive) {
      score += score > 0 ? 15 : 5;
    }

    if (score >= 18) {
      scored.push({ symbol: sym, score });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.symbol.filePath.localeCompare(b.symbol.filePath) ||
      a.symbol.startLine - b.symbol.startLine
  );

  // Deduplicate by symbol id
  const result: ExtractedSymbol[] = [];
  const seen = new Set<string>();
  for (const item of scored) {
    if (seen.has(item.symbol.id)) continue;
    seen.add(item.symbol.id);
    result.push(item.symbol);
    if (result.length >= MAX_MATCHED_SYMBOLS) break;
  }
  return result;
}

function formatLineRef(startLine: number, endLine?: number): string {
  if (endLine && endLine > startLine) {
    return `lines ${startLine}–${endLine}`;
  }
  return `line ${startLine}`;
}

function buildFallbackResponse(params: {
  question: string;
  matchedSymbols: ExtractedSymbol[];
  callersResults: SymbolCallersResponse[];
  relevantEdges: RepositoryDependencies['edges'];
  relevantFlow: InferredStaticFlowResponse['steps'];
  fileKeywordHits: Array<{ file: ReadableRepoFile; line: number; text: string }>;
  activeFile: ReadableRepoFile | null;
}): { answer: string; grounded: boolean; citations: QaCitation[] } {
  const {
    question,
    matchedSymbols,
    callersResults,
    relevantEdges,
    relevantFlow,
    fileKeywordHits,
    activeFile,
  } = params;

  const sections: string[] = [];
  const citations: QaCitation[] = [];
  const seenCitations = new Set<string>();

  function addCitation(filePath: string, startLine: number, endLine: number, label: string, snippet?: string) {
    const key = `${filePath}:${startLine}-${endLine}:${label}`;
    if (seenCitations.has(key)) return;
    seenCitations.add(key);
    citations.push({ filePath, startLine, endLine, label, snippet });
  }

  if (matchedSymbols.length > 0) {
    const firstSym = matchedSymbols[0];
    const intro =
      matchedSymbols.length === 1
        ? `Here is where ${firstSym.name} shows up in this project.`
        : `Here is what I found for your question in this project.`;

    const detailBlocks: string[] = [];
    for (const sym of matchedSymbols) {
      const lookup = callersResults.find((c) => c.symbolId === sym.id || c.symbolName === sym.name);
      const kindLabel = sym.kind === 'class' ? 'class' : sym.kind === 'method' ? 'method' : 'function';
      const bullets: string[] = [
        `- Defined in ${sym.filePath} (${formatLineRef(sym.startLine, sym.endLine)}) as a ${kindLabel}.`,
      ];

      addCitation(
        sym.filePath,
        sym.startLine,
        sym.endLine,
        `${sym.name} definition`,
      );

      if (lookup && lookup.usages.length > 0) {
        const calls = lookup.usages.filter((u) => u.kind === 'call' || u.kind === 'new_call');
        const imports = lookup.usages.filter((u) => u.kind === 'import');
        const exportsList = lookup.usages.filter((u) => u.kind === 'export');
        const others = lookup.usages.filter(
          (u) => u.kind === 'reference' || u.kind === 'text_match'
        );

        if (imports.length > 0) {
          bullets.push(
            `- Imported in ${imports
              .slice(0, 5)
              .map((u) => `${u.filePath} (${formatLineRef(u.line)})`)
              .join(', ')}.`
          );
        }
        if (calls.length > 0) {
          bullets.push(
            `- Used in ${calls
              .slice(0, 6)
              .map((u) =>
                u.callerName
                  ? `${u.filePath} (${formatLineRef(u.line)}, inside ${u.callerName})`
                  : `${u.filePath} (${formatLineRef(u.line)})`
              )
              .join(', ')}.`
          );
        }
        if (exportsList.length > 0) {
          bullets.push(
            `- Shared from ${exportsList
              .slice(0, 4)
              .map((u) => `${u.filePath} (${formatLineRef(u.line)})`)
              .join(', ')}.`
          );
        }
        if (others.length > 0) {
          bullets.push(
            `- Also mentioned in ${others
              .slice(0, 4)
              .map((u) => `${u.filePath} (${formatLineRef(u.line)})`)
              .join(', ')}.`
          );
        }

        for (const usage of lookup.usages.slice(0, 8)) {
          addCitation(
            usage.filePath,
            usage.line,
            usage.line,
            `${sym.name} ${usage.kind.replace('_', ' ')}${usage.callerName ? ` in ${usage.callerName}()` : ''}`,
            usage.snippet
          );
        }
      } else {
        bullets.push('- Not used anywhere else outside where it is defined.');
      }

      if (matchedSymbols.length > 1) {
        detailBlocks.push(`${sym.name}\n${bullets.join('\n')}`);
      } else {
        detailBlocks.push(bullets.join('\n'));
      }
    }

    sections.push(`${intro}\n\n${detailBlocks.join('\n\n')}`);
  }

  if (relevantFlow.length > 0) {
    const flowLines = relevantFlow.slice(0, 6).map(
      (s) =>
        `- ${s.fromSymbol} (${s.fromFile}, line ${s.callLine}) calls ${s.toSymbol} (${s.toFile}, line ${s.targetLine}).`
    );
    sections.push(
      `How these pieces connect (based on reading the code, not running it):\n${flowLines.join('\n')}`
    );
  }

  if (relevantEdges.length > 0) {
    const depLines = relevantEdges.slice(0, 12).map((e) => {
      const lineText =
        e.lines.length > 1
          ? `lines ${e.lines.join(', ')}`
          : `line ${e.lines[0] ?? 1}`;
      const specText =
        e.specifiers.length > 0 ? ` (${e.specifiers.join(', ')})` : '';
      return `- ${e.sourceFile} uses ${e.targetFile}${specText} at ${lineText}.`;
    });
    const heading =
      sections.length === 0
        ? 'Here is how the files in this project depend on each other.'
        : 'Related file connections:';
    sections.push(`${heading}\n\n${depLines.join('\n')}`);
    for (const edge of relevantEdges.slice(0, 8)) {
      const firstLine = edge.lines[0] ?? 1;
      const lastLine = edge.lines[edge.lines.length - 1] ?? firstLine;
      addCitation(
        edge.sourceFile,
        firstLine,
        lastLine,
        `${edge.sourceFile} imports ${edge.targetFile}`,
      );
    }
  }

  if (sections.length === 0 && fileKeywordHits.length > 0) {
    const hitLines = fileKeywordHits.slice(0, 8).map(
      (h) => `- ${h.file.filePath} (line ${h.line}): ${h.text}`
    );
    sections.push(`Here are matching lines I found in the project.\n\n${hitLines.join('\n')}`);
    for (const hit of fileKeywordHits.slice(0, 8)) {
      addCitation(hit.file.filePath, hit.line, hit.line, 'Matching line', hit.text);
    }
  }

  if (sections.length === 0 && activeFile) {
    sections.push(
      `I couldn't find that in this repository.\n\n- Searched symbols, connections, and file text for "${question}".\n- Your open file is ${activeFile.filePath} (${activeFile.lineCount} lines).`
    );
    addCitation(activeFile.filePath, 1, Math.min(activeFile.lineCount, 12), 'Currently open file');
    return {
      answer: sections.join('\n\n'),
      grounded: false,
      citations: citations.slice(0, 12),
    };
  }

  if (sections.length === 0) {
    return {
      answer: `I couldn't find that in this repository. Try asking about a specific file, function, or class name.`,
      grounded: false,
      citations: [],
    };
  }

  return {
    answer: sections.join('\n\n'),
    grounded: true,
    citations: citations.slice(0, 12),
  };
}

export function retrieveRepositoryQaContext(params: {
  repositoryId: string;
  question: string;
  activeFilePath?: string | null;
  analysis: RepositoryAnalysis;
  dependencies: RepositoryDependencies;
  readableFiles: ReadableRepoFile[];
}): RetrievedQaContext {
  const { repositoryId, question, analysis, dependencies, readableFiles } = params;
  const normalizedActive = params.activeFilePath
    ? normalizeRepoPath(params.activeFilePath)
    : null;

  const fileByPath = new Map<string, ReadableRepoFile>();
  const validFileLineCounts = new Map<string, number>();
  const lineLookup = new Map<string, string[]>();

  for (const rf of readableFiles) {
    const norm = normalizeRepoPath(rf.filePath);
    fileByPath.set(norm, rf);
    validFileLineCounts.set(norm, rf.lineCount);
    lineLookup.set(norm, rf.lines);
  }

  const activeFile = normalizedActive ? fileByPath.get(normalizedActive) ?? null : null;
  const { keywords } = tokenizeQuestion(question);
  const repoWideDeps = isRepoWideRelationshipQuestion(question);

  // 1. Match extracted symbols
  const matchedSymbols = findMatchingSymbols(analysis, question, keywords, normalizedActive);

  // 2. Run static caller lookup for matched symbols
  const sourceFiles: StaticSourceFile[] = readableFiles
    .filter((rf) => rf.parseLanguage !== null)
    .map((rf) => ({
      filePath: normalizeRepoPath(rf.filePath),
      language: rf.parseLanguage as 'javascript' | 'python',
      source: rf.content,
    }));

  const callersResults: SymbolCallersResponse[] = matchedSymbols.map((sym) =>
    lookupSymbolCallers({
      repositoryId,
      analysis,
      sourceFiles,
      symbolId: sym.id,
      symbolName: sym.name,
      filePath: sym.filePath,
    })
  );

  // 3. Collect inferred static flow relevant to matched symbols, active file, or full repo
  const flow = buildInferredStaticFlow({
    repositoryId,
    analysis,
    dependencies,
    sourceFiles,
  });

  const matchedNames = new Set(matchedSymbols.map((s) => s.name));
  const matchedFileSet = new Set(matchedSymbols.map((s) => normalizeRepoPath(s.filePath)));
  for (const cr of callersResults) {
    for (const usage of cr.usages) {
      matchedFileSet.add(normalizeRepoPath(usage.filePath));
    }
  }
  if (normalizedActive) matchedFileSet.add(normalizedActive);

  const relevantFlow = repoWideDeps
    ? flow.steps
    : flow.steps.filter(
        (s) =>
          matchedNames.has(s.fromSymbol) ||
          matchedNames.has(s.toSymbol) ||
          (normalizedActive !== null &&
            (normalizeRepoPath(s.fromFile) === normalizedActive ||
              normalizeRepoPath(s.toFile) === normalizedActive))
      );

  // 4. For repo-wide relationship/dependency/architecture questions, always include all resolved edges.
  // Otherwise prefer edges touching matched or open files.
  const relevantEdges = repoWideDeps
    ? dependencies.edges
    : dependencies.edges.filter(
        (e) =>
          matchedFileSet.has(normalizeRepoPath(e.sourceFile)) ||
          matchedFileSet.has(normalizeRepoPath(e.targetFile))
      );

  // 5. Score files for keyword/snippet retrieval (treat activeFilePath as a gentle boost, never a filter)
  const fileScores = new Map<string, { score: number; reasons: Set<string> }>();
  const bumpFile = (filePath: string, score: number, reason: string) => {
    const norm = normalizeRepoPath(filePath);
    if (!fileByPath.has(norm)) return;
    const entry = fileScores.get(norm) ?? { score: 0, reasons: new Set<string>() };
    entry.score += score;
    entry.reasons.add(reason);
    fileScores.set(norm, entry);
  };

  if (normalizedActive && activeFile) {
    bumpFile(normalizedActive, repoWideDeps ? 10 : 20, 'Currently open file');
  }
  for (const sym of matchedSymbols) {
    bumpFile(sym.filePath, 100, `Defines ${sym.name}`);
  }
  for (const cr of callersResults) {
    for (const usage of cr.usages) {
      bumpFile(
        usage.filePath,
        usage.kind === 'call' || usage.kind === 'new_call' ? 90 : 50,
        `Uses ${cr.symbolName} (${usage.kind.replace('_', ' ')})`
      );
    }
  }
  for (const edge of relevantEdges) {
    const edgeBoost = repoWideDeps ? 55 : 18;
    bumpFile(edge.sourceFile, edgeBoost, `Imports ${edge.targetFile}`);
    bumpFile(edge.targetFile, edgeBoost, `Imported by ${edge.sourceFile}`);
  }

  const fileKeywordHits: Array<{ file: ReadableRepoFile; line: number; text: string }> = [];
  if (keywords.length > 0) {
    for (const rf of readableFiles) {
      const lowerPath = rf.filePath.toLowerCase();
      for (const kw of keywords) {
        if (lowerPath.includes(kw)) {
          bumpFile(rf.filePath, 35, `Path matches "${kw}"`);
        }
      }

      let hitsInFile = 0;
      for (let i = 0; i < rf.lines.length; i += 1) {
        const lineLower = rf.lines[i].toLowerCase();
        if (keywords.some((kw) => kw.length >= 3 && lineLower.includes(kw))) {
          hitsInFile += 1;
          if (fileKeywordHits.length < 24 && hitsInFile <= 4) {
            fileKeywordHits.push({
              file: rf,
              line: i + 1,
              text: rf.lines[i].trim().slice(0, 140),
            });
          }
        }
      }
      if (hitsInFile > 0) {
        bumpFile(rf.filePath, Math.min(45, hitsInFile * 12), 'Keyword match in file');
      }
    }
  }

  // Always include a lightweight overview if nothing matched strongly
  const rankedFiles = Array.from(fileScores.entries())
    .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
    .slice(0, MAX_CONTEXT_FILES);

  const retrievedFiles: QaRetrievedFile[] = rankedFiles.map(([filePath, meta]) => {
    const file = fileByPath.get(filePath)!;
    return {
      filePath: file.filePath,
      language: file.language,
      lineCount: file.lineCount,
      reason: Array.from(meta.reasons).slice(0, 2).join(' · '),
    };
  });

  const retrievedSymbols: QaRetrievedSymbol[] = matchedSymbols.map((sym) => {
    const cr = callersResults.find((c) => c.symbolId === sym.id || c.symbolName === sym.name);
    return {
      id: sym.id,
      name: sym.name,
      kind: sym.kind,
      filePath: sym.filePath,
      startLine: sym.startLine,
      endLine: sym.endLine,
      callerCount: cr ? cr.callCount : 0,
    };
  });

  // 6. Assemble bounded grounded context text for Gemini
  const parts: string[] = [];
  parts.push(
    `REPOSITORY INVENTORY (${readableFiles.length} readable files, ${analysis.symbols.length} extracted JS/Python symbols):`
  );
  parts.push(
    readableFiles
      .slice(0, 40)
      .map((f) => `- ${f.filePath} (${f.language}, ${f.lineCount} lines)`)
      .join('\n')
  );

  if (matchedSymbols.length > 0) {
    parts.push('\nEXTRACTED MATCHING SYMBOLS & STATIC CALLERS:');
    for (const sym of matchedSymbols) {
      parts.push(`Symbol: ${formatSymbolLine(sym)}`);
      const cr = callersResults.find((c) => c.symbolId === sym.id || c.symbolName === sym.name);
      if (cr && cr.usages.length > 0) {
        for (const u of cr.usages.slice(0, 10)) {
          parts.push(
            `  - ${u.kind} at ${u.filePath}:L${u.line} (${u.callerName ? `in ${u.callerName}()` : 'module top-level'}): ${u.snippet}`
          );
        }
      } else {
        parts.push('  - No callers or references found outside its definition.');
      }
    }
  }

  if (relevantEdges.length > 0) {
    parts.push(
      repoWideDeps
        ? `\nRESOLVED REPOSITORY DEPENDENCIES (full summary — ${relevantEdges.length} ${relevantEdges.length === 1 ? 'edge' : 'edges'}):`
        : '\nRESOLVED FILE DEPENDENCIES:'
    );
    const maxEdges = repoWideDeps ? 40 : 12;
    for (const edge of relevantEdges.slice(0, maxEdges)) {
      parts.push(
        `- ${edge.sourceFile} -> ${edge.targetFile} (specifiers: ${edge.specifiers.join(', ')}; lines: ${edge.lines.join(', ')})`
      );
    }
  } else if (dependencies.edges.length === 0 && repoWideDeps) {
    parts.push('\nRESOLVED REPOSITORY DEPENDENCIES: None detected between local repository files.');
  }

  if (relevantFlow.length > 0) {
    parts.push('\nINFERRED STATIC CALL FLOW (static AST approximation, not runtime trace):');
    for (const step of relevantFlow.slice(0, 15)) {
      parts.push(
        `- ${step.fromSymbol} (${step.fromFile}:L${step.callLine}) -> ${step.toSymbol} (${step.toFile}:L${step.targetLine}) | ${step.snippet}`
      );
    }
  }

  let runningLength = parts.join('\n').length;
  parts.push('\nFILE EXCERPTS (1-based line numbers):');

  for (const rfMeta of retrievedFiles) {
    const file = fileByPath.get(normalizeRepoPath(rfMeta.filePath));
    if (!file) continue;
    const excerptEnd = Math.min(file.lineCount, MAX_FILE_EXCERPT_LINES);
    const block = [
      `\n=== ${file.filePath} (${file.language}, showing L1-L${excerptEnd} of ${file.lineCount}) ===`,
      formatNumberedLines(file.lines, 1, excerptEnd),
    ].join('\n');

    if (runningLength + block.length > MAX_CONTEXT_CHARS && parts.length > 5) {
      break;
    }
    parts.push(block);
    runningLength += block.length;
  }

  const fallback = buildFallbackResponse({
    question,
    matchedSymbols,
    callersResults,
    relevantEdges,
    relevantFlow,
    fileKeywordHits,
    activeFile,
  });

  // Attach snippet previews to fallback citations if missing
  const fallbackCitations: QaCitation[] = fallback.citations.map((c) => {
    if (c.snippet) return c;
    const lines = lineLookup.get(normalizeRepoPath(c.filePath));
    return {
      ...c,
      snippet: lines ? makeSnippet(lines, c.startLine, c.endLine) : undefined,
    };
  });

  return {
    contextText: parts.join('\n'),
    retrievedFiles,
    retrievedSymbols,
    fallbackAnswer: fallback.answer,
    fallbackGrounded: fallback.grounded,
    fallbackCitations,
    validFileLineCounts,
    lineLookup,
  };
}
