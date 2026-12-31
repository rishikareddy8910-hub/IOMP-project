export interface HealthResponse {
  status: 'ok';
  service: string;
  timestamp: string;
  uptimeSeconds: number;
  capabilities: {
    zipUpload: boolean;
    githubImport: boolean;
    treeSitterParsing: boolean;
    dependencyGraph: boolean;
    aiAssistant: boolean;
  };
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size?: number;
  extension?: string;
  children?: FileTreeNode[];
}

export interface RepositorySummary {
  id: string;
  name: string;
  sourceType: 'zip' | 'github';
  originalFilename?: string;
  sourceUrl?: string;
  branch?: string;
  sizeBytes: number;
  fileCount: number;
  directoryCount: number;
  uploadedAt: string;
  languages: Record<string, number>;
}

export interface RepositoryDetail extends RepositorySummary {
  tree: FileTreeNode[];
}

export interface FileContentResponse {
  path: string;
  name: string;
  size: number;
  lineCount: number;
  isBinary: boolean;
  content: string | null;
  language: string;
}

export type SymbolKind = 'function' | 'method' | 'arrow_function' | 'class';

export type SupportedParseLanguage = 'javascript' | 'python';

export interface ExtractedSymbol {
  id: string;
  name: string;
  kind: SymbolKind;
  language: SupportedParseLanguage;
  filePath: string;
  parameters: string[];
  startLine: number;
  endLine: number;
  parentName?: string;
  isAsync?: boolean;
  isGenerator?: boolean;
}

export interface FileAnalysisResult {
  filePath: string;
  language: SupportedParseLanguage;
  symbols: ExtractedSymbol[];
  parseError?: string;
}

export interface RepositoryAnalysis {
  repositoryId: string;
  analyzedAt: string;
  totalFilesScanned: number;
  supportedFilesCount: number;
  skippedFilesCount: number;
  errorFilesCount: number;
  functionCount: number;
  classCount: number;
  methodCount: number;
  files: FileAnalysisResult[];
  symbols: ExtractedSymbol[];
}

export type ImportKind =
  | 'es_import'
  | 'es_reexport'
  | 'commonjs_require'
  | 'dynamic_import'
  | 'python_import'
  | 'python_from_import';

export interface ImportReference {
  importKind: ImportKind;
  specifier: string;
  line: number;
}

export interface DependencyNode {
  id: string;
  filePath: string;
  language: SupportedParseLanguage;
  incomingCount: number;
  outgoingCount: number;
}

export interface DependencyEdge {
  id: string;
  sourceFile: string;
  targetFile: string;
  importKinds: ImportKind[];
  specifiers: string[];
  lines: number[];
  references: ImportReference[];
  count: number;
}

export interface ExternalDependency {
  id: string;
  sourceFile: string;
  packageName: string;
  specifier: string;
  importKind: ImportKind;
  language: SupportedParseLanguage;
  line: number;
  isStandardLibrary: boolean;
}

export type MissingDependencyReason =
  | 'missing_local_target'
  | 'outside_repository_boundary';

export interface MissingDependency {
  id: string;
  sourceFile: string;
  specifier: string;
  importKind: ImportKind;
  language: SupportedParseLanguage;
  line: number;
  reason: MissingDependencyReason;
}

export interface RepositoryDependencies {
  repositoryId: string;
  analyzedAt: string;
  totalFilesScanned: number;
  supportedFilesCount: number;
  skippedFilesCount: number;
  errorFilesCount: number;
  nodeCount: number;
  edgeCount: number;
  externalDependencyCount: number;
  missingDependencyCount: number;
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  externalDependencies: ExternalDependency[];
  missingDependencies: MissingDependency[];
  fileErrors: Array<{ filePath: string; language: SupportedParseLanguage; error: string }>;
}

export type SymbolReferenceKind =
  | 'call'
  | 'new_call'
  | 'import'
  | 'export'
  | 'reference'
  | 'text_match';

export interface SymbolUsageSite {
  id: string;
  filePath: string;
  language: SupportedParseLanguage;
  line: number;
  column: number;
  snippet: string;
  kind: SymbolReferenceKind;
  callerName?: string;
  callerKind?: SymbolKind | 'module';
  matchMethod: 'ast' | 'text_fallback';
  isDefinitionFile: boolean;
}

export interface SymbolCallersResponse {
  repositoryId: string;
  symbolName: string;
  symbolId?: string;
  definition: ExtractedSymbol | null;
  definitions: ExtractedSymbol[];
  usages: SymbolUsageSite[];
  totalMatches: number;
  callCount: number;
  referenceCount: number;
  filesSearched: number;
  usedFallbackFiles: number;
}

export interface StaticFlowNode {
  id: string;
  filePath: string;
  symbolName: string;
  kind: SymbolKind | 'module';
  line: number;
  incomingCount: number;
  outgoingCount: number;
}

export interface StaticFlowEdge {
  id: string;
  fromFile: string;
  fromSymbol: string;
  fromKind: SymbolKind | 'module';
  fromLine: number;
  toFile: string;
  toSymbol: string;
  toKind: SymbolKind;
  toLine: number;
  callLine: number;
  snippet: string;
  crossFile: boolean;
  matchConfidence: 'direct' | 'name_match';
}

export interface StaticFlowStep {
  depth: number;
  fromFile: string;
  fromSymbol: string;
  fromKind: SymbolKind | 'module';
  toFile: string;
  toSymbol: string;
  toKind: SymbolKind;
  callLine: number;
  targetLine: number;
  snippet: string;
  crossFile: boolean;
  matchConfidence: 'direct' | 'name_match';
}

export interface InferredStaticFlowResponse {
  repositoryId: string;
  analyzedAt: string;
  disclaimer: string;
  entryFile: string | null;
  availableFiles: string[];
  entryPoints: StaticFlowNode[];
  nodes: StaticFlowNode[];
  edges: StaticFlowEdge[];
  steps: StaticFlowStep[];
}

export interface QaCitation {
  filePath: string;
  startLine: number;
  endLine: number;
  label: string;
  snippet?: string;
}

export type QaFallbackReason =
  | 'missing_api_key'
  | 'quota_exceeded'
  | 'auth_error'
  | 'api_error';

export interface QaRetrievedFile {
  filePath: string;
  language: string;
  lineCount: number;
  reason: string;
}

export interface QaRetrievedSymbol {
  id: string;
  name: string;
  kind: SymbolKind;
  filePath: string;
  startLine: number;
  endLine: number;
  callerCount: number;
}

export interface RepositoryQaResponse {
  id: string;
  repositoryId: string;
  question: string;
  activeFilePath?: string | null;
  answer: string;
  mode: 'ai' | 'fallback';
  grounded: boolean;
  model?: string;
  fallbackReason?: QaFallbackReason;
  notice?: string;
  citations: QaCitation[];
  retrievedFiles: QaRetrievedFile[];
  retrievedSymbols: QaRetrievedSymbol[];
  createdAt: string;
}

