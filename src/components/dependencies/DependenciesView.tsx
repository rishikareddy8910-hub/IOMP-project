import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type NodeMouseHandler,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCode2,
  GitFork,
  Maximize2,
  Package,
  RefreshCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DependencyEdge,
  DependencyNode,
  ImportKind,
  RepositoryDependencies,
  RepositorySummary,
} from '../../types/repository';
import { formatRelativeDate } from '../../utils/format';
import { EmptyState } from '../common/EmptyState';
import { SectionHeader } from '../common/SectionHeader';
import {
  DependencyFileNode,
  type DependencyFlowNode,
} from './DependencyFileNode';
import {
  DependencyEdge as DependencyEdgeComponent,
  type DependencyFlowEdge,
} from './DependencyEdge';
import { layoutDependencyGraph, splitFilePath } from './graphLayout';

interface DependenciesViewProps {
  repositories: RepositorySummary[];
  activeRepository: RepositorySummary | null;
  dependencies: RepositoryDependencies | null;
  loading: boolean;
  reanalyzing: boolean;
  error: string | null;
  onSelectRepository: (repoId: string) => void;
  onReanalyze: () => void;
  onNavigateToFile: (filePath: string) => void;
  onNavigateExplorer: () => void;
  onNavigateImport: () => void;
}

const NODE_TYPES = {
  dependencyFile: DependencyFileNode,
};

const EDGE_TYPES = {
  dependencyEdge: DependencyEdgeComponent,
};

function formatImportKind(kind: ImportKind): string {
  switch (kind) {
    case 'es_import':
      return 'ES import';
    case 'es_reexport':
      return 'ES re-export';
    case 'commonjs_require':
      return 'CommonJS require';
    case 'dynamic_import':
      return 'Dynamic import';
    case 'python_import':
      return 'Python import';
    case 'python_from_import':
      return 'Python from-import';
    default:
      return kind;
  }
}

function formatEdgeLabel(edge: DependencyEdge): string {
  if (edge.specifiers.length === 0) return '';
  const primary = edge.specifiers[0];
  if (edge.count <= 1 && edge.specifiers.length === 1) {
    return primary;
  }
  const extra = Math.max(edge.count - 1, edge.specifiers.length - 1);
  return extra > 0 ? `${primary} (+${extra})` : primary;
}

export function DependenciesView({
  repositories,
  activeRepository,
  dependencies,
  loading,
  reanalyzing,
  error,
  onSelectRepository,
  onReanalyze,
  onNavigateToFile,
  onNavigateExplorer,
  onNavigateImport,
}: DependenciesViewProps) {
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<
    DependencyFlowNode,
    DependencyFlowEdge
  > | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(true);

  const [nodes, setNodes, onNodesChange] = useNodesState<DependencyFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DependencyFlowEdge>([]);

  // Clear selection when repository or analysis snapshot changes
  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHoveredEdgeId(null);
    if (dependencies) {
      setDetailsExpanded(
        dependencies.externalDependencyCount > 0 ||
          dependencies.missingDependencyCount > 0 ||
          dependencies.fileErrors.length > 0
      );
    }
  }, [dependencies?.repositoryId, dependencies?.analyzedAt]);

  // Compute connected relationships for the currently selected node
  const selectionRelations = useMemo(() => {
    const incomingNodeIds = new Set<string>();
    const outgoingNodeIds = new Set<string>();
    const incomingEdges: DependencyEdge[] = [];
    const outgoingEdges: DependencyEdge[] = [];

    if (!dependencies || !selectedNodeId) {
      return { incomingNodeIds, outgoingNodeIds, incomingEdges, outgoingEdges };
    }

    for (const edge of dependencies.edges) {
      if (edge.targetFile === selectedNodeId) {
        incomingNodeIds.add(edge.sourceFile);
        incomingEdges.push(edge);
      }
      if (edge.sourceFile === selectedNodeId) {
        outgoingNodeIds.add(edge.targetFile);
        outgoingEdges.push(edge);
      }
    }

    return { incomingNodeIds, outgoingNodeIds, incomingEdges, outgoingEdges };
  }, [dependencies, selectedNodeId]);

  // Sync base layout whenever dependencies data updates
  const positionedBase = useMemo(() => {
    if (!dependencies) return [];
    return layoutDependencyGraph(dependencies.nodes, dependencies.edges);
  }, [dependencies]);

  useEffect(() => {
    if (!dependencies) {
      setNodes([]);
      setEdges([]);
      return;
    }

    setNodes(
      positionedBase.map(({ node, position }) => ({
        id: node.id,
        type: 'dependencyFile',
        position,
        data: {
          dependencyNode: node,
          highlightState: 'default',
          connectionRole: null,
          onOpenFile: onNavigateToFile,
        },
      }))
    );

    setEdges(
      dependencies.edges.map((depEdge) => ({
        id: depEdge.id,
        source: depEdge.sourceFile,
        target: depEdge.targetFile,
        type: 'dependencyEdge',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 18,
          height: 18,
          color: '#64748B',
        },
        style: {
          stroke: '#64748B',
          strokeWidth: 1.75,
        },
        data: {
          labelText: formatEdgeLabel(depEdge),
          isHighlighted: false,
          isDimmed: false,
          onSelectEdge: (edgeId: string) => {
            setSelectedNodeId(null);
            setSelectedEdgeId((prev) => (prev === edgeId ? null : edgeId));
          },
          onHoverEdge: (edgeId: string | null) => {
            setHoveredEdgeId(edgeId);
          },
        },
      }))
    );
  }, [dependencies, positionedBase, onNavigateToFile, setNodes, setEdges]);

  // Fit graph cleanly when dependencies snapshot loads or refreshes
  useEffect(() => {
    if (!rfInstance || !dependencies || dependencies.nodes.length === 0) return;
    const frame = window.requestAnimationFrame(() => {
      void rfInstance.fitView({ padding: 0.18, duration: 250 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [rfInstance, dependencies?.repositoryId, dependencies?.analyzedAt, dependencies?.nodeCount]);

  // Update visual highlight states when node/edge selection changes without resetting dragged positions
  const selectedEdgeObj = useMemo(() => {
    if (!dependencies || !selectedEdgeId) return null;
    return dependencies.edges.find((edge) => edge.id === selectedEdgeId) ?? null;
  }, [dependencies, selectedEdgeId]);

  const hoveredEdgeObj = useMemo(() => {
    if (!dependencies || !hoveredEdgeId) return null;
    return dependencies.edges.find((edge) => edge.id === hoveredEdgeId) ?? null;
  }, [dependencies, hoveredEdgeId]);

  const selectedNodeObj: DependencyNode | null = useMemo(() => {
    if (!dependencies || !selectedNodeId) return null;
    return dependencies.nodes.find((node) => node.id === selectedNodeId) ?? null;
  }, [dependencies, selectedNodeId]);

  useEffect(() => {
    if (!dependencies) return;

    const activeEdgeFocus = selectedEdgeObj;

    setNodes((prevNodes) =>
      prevNodes.map((flowNode) => {
        let highlightState: 'default' | 'selected' | 'connected' | 'dimmed' = 'default';
        let connectionRole: 'incoming' | 'outgoing' | 'both' | null = null;

        if (selectedNodeId) {
          if (flowNode.id === selectedNodeId) {
            highlightState = 'selected';
          } else {
            const isIncoming = selectionRelations.incomingNodeIds.has(flowNode.id);
            const isOutgoing = selectionRelations.outgoingNodeIds.has(flowNode.id);
            if (isIncoming && isOutgoing) {
              highlightState = 'connected';
              connectionRole = 'both';
            } else if (isIncoming) {
              highlightState = 'connected';
              connectionRole = 'incoming';
            } else if (isOutgoing) {
              highlightState = 'connected';
              connectionRole = 'outgoing';
            } else {
              highlightState = 'dimmed';
            }
          }
        } else if (activeEdgeFocus) {
          if (
            flowNode.id === activeEdgeFocus.sourceFile ||
            flowNode.id === activeEdgeFocus.targetFile
          ) {
            highlightState = 'connected';
          } else {
            highlightState = 'dimmed';
          }
        }

        return {
          ...flowNode,
          selected: flowNode.id === selectedNodeId,
          data: {
            ...flowNode.data,
            highlightState,
            connectionRole,
            onOpenFile: onNavigateToFile,
          },
        };
      })
    );

    const edgeById = new Map(dependencies.edges.map((e) => [e.id, e]));

    setEdges((prevEdges) =>
      prevEdges.map((flowEdge) => {
        const depEdge = edgeById.get(flowEdge.id);
        let stroke = '#64748B';
        let strokeWidth = 1.75;
        let opacity = 1;
        let animated = false;

        if (selectedEdgeId) {
          if (flowEdge.id === selectedEdgeId) {
            stroke = '#3B82F6';
            strokeWidth = 2.6;
            animated = true;
          } else {
            stroke = '#334155';
            opacity = 0.25;
          }
        } else if (selectedNodeId && depEdge) {
          const isOutgoing = depEdge.sourceFile === selectedNodeId;
          const isIncoming = depEdge.targetFile === selectedNodeId;
          if (isOutgoing) {
            stroke = '#3B82F6';
            strokeWidth = 2.5;
            animated = true;
          } else if (isIncoming) {
            stroke = '#38BDF8';
            strokeWidth = 2.5;
            animated = true;
          } else {
            stroke = '#334155';
            opacity = 0.2;
          }
        } else if (hoveredEdgeId === flowEdge.id) {
          stroke = '#60A5FA';
          strokeWidth = 2.25;
        }

        const isHighlighted =
          (selectedEdgeId !== null && flowEdge.id === selectedEdgeId) ||
          (selectedNodeId !== null &&
            Boolean(depEdge) &&
            (depEdge?.sourceFile === selectedNodeId || depEdge?.targetFile === selectedNodeId)) ||
          hoveredEdgeId === flowEdge.id;
        const isDimmed = opacity < 0.5;

        return {
          ...flowEdge,
          animated,
          selected: flowEdge.id === selectedEdgeId,
          zIndex: isHighlighted ? 10 : 1,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 18,
            height: 18,
            color: stroke,
          },
          style: {
            stroke,
            strokeWidth,
            opacity,
          },
          data: {
            ...flowEdge.data,
            labelText: depEdge ? formatEdgeLabel(depEdge) : flowEdge.data?.labelText,
            isHighlighted,
            isDimmed,
            onSelectEdge: (edgeId: string) => {
              setSelectedNodeId(null);
              setSelectedEdgeId((prev) => (prev === edgeId ? null : edgeId));
            },
            onHoverEdge: (edgeId: string | null) => {
              setHoveredEdgeId(edgeId);
            },
          },
        };
      })
    );
  }, [
    dependencies,
    selectedNodeId,
    selectedEdgeId,
    hoveredEdgeId,
    selectedEdgeObj,
    selectionRelations,
    onNavigateToFile,
    setNodes,
    setEdges,
  ]);

  const handleNodeClick: NodeMouseHandler<DependencyFlowNode> = useCallback((_event, node) => {
    setSelectedEdgeId(null);
    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
  }, []);

  const handleNodeDoubleClick: NodeMouseHandler<DependencyFlowNode> = useCallback(
    (_event, node) => {
      onNavigateToFile(node.id);
    },
    [onNavigateToFile]
  );

  const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    setSelectedNodeId(null);
    setSelectedEdgeId((prev) => (prev === edge.id ? null : edge.id));
  }, []);

  const handleFitView = useCallback(() => {
    if (rfInstance) {
      void rfInstance.fitView({ padding: 0.18, duration: 250 });
    }
  }, [rfInstance]);

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <SectionHeader
        title="Dependency Visualization"
        description="Explore JavaScript and Python file imports, module relationships, external packages, and unresolved references."
        actions={
          activeRepository ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleFitView}
                disabled={!dependencies || dependencies.nodeCount === 0}
                className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#11192C] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <Maximize2 className="w-3.5 h-3.5 text-slate-400" />
                <span>Fit View</span>
              </button>
              <button
                type="button"
                onClick={onReanalyze}
                disabled={loading || reanalyzing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
                <span>{reanalyzing ? 'Re-analyzing...' : 'Re-analyze'}</span>
              </button>
              <button
                type="button"
                onClick={onNavigateExplorer}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                Open Code Explorer
              </button>
            </div>
          ) : undefined
        }
      />

      {repositories.length === 0 ? (
        <EmptyState
          icon={GitFork}
          title="No repository imported"
          description="Import a project .zip archive containing JavaScript or Python source files to visualize module dependencies."
          actionLabel="Import Repository"
          onAction={onNavigateImport}
        />
      ) : (
        <>
          {/* Repository Selector & Summary Statistics */}
          <div className="border border-slate-800 bg-[#11192C] rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-x-6 gap-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0 max-w-full">
                <label
                  htmlFor="dependencies-repo-select"
                  className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0"
                >
                  Repository
                </label>
                <select
                  id="dependencies-repo-select"
                  value={activeRepository?.id || ''}
                  onChange={(e) => onSelectRepository(e.target.value)}
                  className="w-full sm:w-auto sm:max-w-[260px] min-w-0 px-3 py-1.5 text-sm font-medium bg-[#0B1120] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500 truncate"
                >
                  {repositories.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.name}
                    </option>
                  ))}
                </select>
              </div>

              {dependencies && (
                <div className="text-xs text-slate-400 font-mono tabular-nums min-w-0 break-words leading-relaxed lg:text-right">
                  Analyzed {formatRelativeDate(dependencies.analyzedAt)} ·{' '}
                  {dependencies.supportedFilesCount} JS/Python parsed ·{' '}
                  {dependencies.skippedFilesCount} skipped
                </div>
              )}
            </div>

            {dependencies && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-800/80">
                <div className="bg-[#0B1120] border border-slate-800/90 rounded-lg px-4 py-3">
                  <div className="text-xs text-slate-400">Files scanned</div>
                  <div className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                    {dependencies.totalFilesScanned}
                  </div>
                </div>
                <div className="bg-[#0B1120] border border-slate-800/90 rounded-lg px-4 py-3">
                  <div className="text-xs text-slate-400">Resolved dependencies</div>
                  <div className="text-xl font-semibold text-blue-400 font-mono tabular-nums mt-1">
                    {dependencies.edgeCount}
                  </div>
                </div>
                <div className="bg-[#0B1120] border border-slate-800/90 rounded-lg px-4 py-3">
                  <div className="text-xs text-slate-400">External dependencies</div>
                  <div className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                    {dependencies.externalDependencyCount}
                  </div>
                </div>
                <div className="bg-[#0B1120] border border-slate-800/90 rounded-lg px-4 py-3">
                  <div className="text-xs text-slate-400">Missing imports</div>
                  <div
                    className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                      dependencies.missingDependencyCount > 0
                        ? 'text-amber-400'
                        : 'text-slate-100'
                    }`}
                  >
                    {dependencies.missingDependencyCount}
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-4 p-4 border border-rose-900/70 bg-rose-950/30 rounded-xl text-sm text-rose-200"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={onReanalyze}
                className="px-3 py-1.5 text-xs font-medium bg-rose-900/50 hover:bg-rose-900 rounded-md whitespace-nowrap shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <div className="h-[520px] border border-slate-800 rounded-xl bg-[#0D1526] flex items-center justify-center p-6">
              <div className="text-center space-y-3">
                <RefreshCw className="w-6 h-6 text-blue-400 animate-spin mx-auto" />
                <div className="text-sm font-medium text-slate-200">
                  Analyzing repository dependencies...
                </div>
                <div className="text-xs text-slate-400">
                  Parsing JavaScript and Python imports with Tree-sitter
                </div>
              </div>
            </div>
          ) : !dependencies || dependencies.supportedFilesCount === 0 ? (
            <EmptyState
              icon={GitFork}
              title="No supported JavaScript or Python files"
              description="Dependency graph generation supports .js, .jsx, .mjs, .cjs, and .py files. No supported files were found in this repository."
              actionLabel="Open Code Explorer"
              onAction={onNavigateExplorer}
            />
          ) : (
            <>
              {dependencies.edgeCount === 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border border-slate-800 bg-[#11192C] rounded-xl text-xs text-slate-300">
                  <span>
                    No internal file-to-file imports were resolved across the{' '}
                    <strong className="font-mono text-slate-100">
                      {dependencies.nodeCount}
                    </strong>{' '}
                    scanned source files. Inspect external or missing imports below, or click any file node to open it in Code Explorer.
                  </span>
                </div>
              )}

              {/* Graph Canvas + Interactive Inspector */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div
                  className={`${
                    selectedNodeObj || selectedEdgeObj ? 'xl:col-span-8' : 'xl:col-span-12'
                  } relative h-[540px] border border-slate-800 rounded-xl overflow-hidden bg-[#0D1526]`}
                >
                  <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={NODE_TYPES}
                    edgeTypes={EDGE_TYPES}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onInit={setRfInstance}
                    onNodeClick={handleNodeClick}
                    onNodeDoubleClick={handleNodeDoubleClick}
                    onEdgeClick={handleEdgeClick}
                    onEdgeMouseEnter={(_e, edge) => setHoveredEdgeId(edge.id)}
                    onEdgeMouseLeave={() => setHoveredEdgeId(null)}
                    onPaneClick={clearSelection}
                    fitView
                    minZoom={0.2}
                    maxZoom={2}
                  >
                    <Background
                      variant={BackgroundVariant.Dots}
                      gap={20}
                      size={1}
                      color="#1E293B"
                    />
                    <Controls showInteractive={false} />
                  </ReactFlow>

                  {/* Top-left Interaction Hint / Legend */}
                  <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg border border-slate-800 bg-[#0B1120]/90 text-[11px] text-slate-400">
                    <span>Click node to highlight dependencies</span>
                    <span aria-hidden="true" className="text-slate-700">
                      ·
                    </span>
                    <span>Click filename or double-click node to open file</span>
                    {selectedNodeId && (
                      <>
                        <span aria-hidden="true" className="text-slate-700">
                          ·
                        </span>
                        <span className="text-blue-400">Blue: outgoing</span>
                        <span className="text-sky-400">Cyan: incoming</span>
                      </>
                    )}
                  </div>

                  {/* Floating Edge Hover Tooltip */}
                  {hoveredEdgeObj && (
                    <div className="pointer-events-none absolute top-14 left-3 z-20 max-w-sm border border-slate-700 bg-[#0B1120]/95 rounded-lg px-3.5 py-2.5 text-xs space-y-1.5">
                      <div className="font-mono text-slate-100 flex items-center gap-1.5 flex-wrap">
                        <span>{hoveredEdgeObj.sourceFile}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span>{hoveredEdgeObj.targetFile}</span>
                      </div>
                      <div className="space-y-0.5 text-[11px] font-mono text-slate-300">
                        {hoveredEdgeObj.references.map((ref, idx) => (
                          <div key={`${ref.specifier}-${ref.line}-${idx}`}>
                            <span className="text-blue-300">{ref.specifier}</span>{' '}
                            <span className="text-slate-500">
                              ({formatImportKind(ref.importKind)} · L{ref.line})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Node or Edge Detail Inspector */}
                {(selectedNodeObj || selectedEdgeObj) && (
                  <aside
                    aria-label="Dependency Selection Details"
                    className="xl:col-span-4 border border-slate-800 bg-[#11192C] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 max-h-[540px] overflow-y-auto"
                  >
                    {selectedNodeObj && (
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-blue-400 uppercase tracking-wider">
                              Selected File Node
                            </div>
                            <h3 className="text-base font-mono font-semibold text-slate-100 truncate mt-1">
                              {splitFilePath(selectedNodeObj.filePath).fileName}
                            </h3>
                            <p className="text-xs font-mono text-slate-400 break-all mt-0.5">
                              {selectedNodeObj.filePath}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={clearSelection}
                            aria-label="Close selection details"
                            className="p-1 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-3 text-xs font-mono text-slate-300 py-2.5 px-3 rounded-lg bg-[#0B1120] border border-slate-800/90 tabular-nums">
                          <span>
                            {selectedNodeObj.language === 'javascript' ? 'JavaScript' : 'Python'}
                          </span>
                          <span>{selectedNodeObj.incomingCount} incoming</span>
                          <span>{selectedNodeObj.outgoingCount} outgoing</span>
                        </div>

                        <button
                          type="button"
                          onClick={() => onNavigateToFile(selectedNodeObj.filePath)}
                          className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          <span>Open in Code Explorer</span>
                        </button>

                        {/* Outgoing Dependencies */}
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                            <ArrowUpRight className="w-3.5 h-3.5 text-blue-400" />
                            <span>
                              Outgoing Dependencies ({selectionRelations.outgoingEdges.length})
                            </span>
                          </div>
                          {selectionRelations.outgoingEdges.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              No internal files imported by this module.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {selectionRelations.outgoingEdges.map((edge) => (
                                <div
                                  key={edge.id}
                                  className="p-2.5 rounded-lg bg-[#0B1120] border border-slate-800/90 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedNodeId(edge.targetFile)}
                                      className="text-xs font-mono text-blue-300 hover:text-blue-200 truncate text-left"
                                    >
                                      {edge.targetFile}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onNavigateToFile(edge.targetFile)}
                                      aria-label={`Open ${edge.targetFile} in Code Explorer`}
                                      className="p-1 text-slate-400 hover:text-slate-100 rounded shrink-0"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-400 space-y-0.5">
                                    {edge.references.map((ref, idx) => (
                                      <div key={`${ref.specifier}-${ref.line}-${idx}`}>
                                        {ref.specifier} · {formatImportKind(ref.importKind)} · L
                                        {ref.line}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Incoming Dependencies */}
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                            <ArrowDownLeft className="w-3.5 h-3.5 text-sky-400" />
                            <span>
                              Incoming Dependencies ({selectionRelations.incomingEdges.length})
                            </span>
                          </div>
                          {selectionRelations.incomingEdges.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              No internal files import this module.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {selectionRelations.incomingEdges.map((edge) => (
                                <div
                                  key={edge.id}
                                  className="p-2.5 rounded-lg bg-[#0B1120] border border-slate-800/90 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedNodeId(edge.sourceFile)}
                                      className="text-xs font-mono text-sky-300 hover:text-sky-200 truncate text-left"
                                    >
                                      {edge.sourceFile}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onNavigateToFile(edge.sourceFile)}
                                      aria-label={`Open ${edge.sourceFile} in Code Explorer`}
                                      className="p-1 text-slate-400 hover:text-slate-100 rounded shrink-0"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-400 space-y-0.5">
                                    {edge.references.map((ref, idx) => (
                                      <div key={`${ref.specifier}-${ref.line}-${idx}`}>
                                        {ref.specifier} · {formatImportKind(ref.importKind)} · L
                                        {ref.line}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {selectedEdgeObj && (
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-[11px] font-medium text-blue-400 uppercase tracking-wider">
                              Import Relationship
                            </div>
                            <h3 className="text-sm font-mono font-semibold text-slate-100 mt-1">
                              {selectedEdgeObj.count}{' '}
                              {selectedEdgeObj.count === 1 ? 'import' : 'imports'}
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={clearSelection}
                            aria-label="Close relationship details"
                            className="p-1 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/90 space-y-2 text-xs font-mono">
                          <div>
                            <div className="text-[11px] font-sans text-slate-500">From</div>
                            <button
                              type="button"
                              onClick={() => onNavigateToFile(selectedEdgeObj.sourceFile)}
                              className="text-blue-300 hover:text-blue-200 break-all text-left mt-0.5"
                            >
                              {selectedEdgeObj.sourceFile}
                            </button>
                          </div>
                          <div className="border-t border-slate-800 pt-2">
                            <div className="text-[11px] font-sans text-slate-500">To</div>
                            <button
                              type="button"
                              onClick={() => onNavigateToFile(selectedEdgeObj.targetFile)}
                              className="text-slate-100 hover:text-blue-300 break-all text-left mt-0.5"
                            >
                              {selectedEdgeObj.targetFile}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-200">
                            Import Specifiers & Line Numbers
                          </div>
                          <div className="space-y-2">
                            {selectedEdgeObj.references.map((ref, idx) => (
                              <div
                                key={`${ref.specifier}-${ref.line}-${idx}`}
                                className="p-2.5 rounded-lg bg-[#0B1120] border border-slate-800/90 text-xs font-mono space-y-1"
                              >
                                <div className="text-blue-300 break-all">{ref.specifier}</div>
                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                  <span>{formatImportKind(ref.importKind)}</span>
                                  <span className="tabular-nums">Line {ref.line}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </aside>
                )}
              </div>

              {/* Collapsible External & Missing Imports Panel */}
              <section
                aria-label="External and missing imports"
                className="border border-slate-800 bg-[#11192C] rounded-xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setDetailsExpanded((prev) => !prev)}
                  aria-expanded={detailsExpanded}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-4 bg-[#0D1526] hover:bg-slate-800/40 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400"
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="text-sm font-semibold text-slate-100">
                      External & Missing Imports
                    </span>
                    <span className="text-xs font-mono text-slate-400 tabular-nums">
                      {dependencies.externalDependencyCount} external ·{' '}
                      {dependencies.missingDependencyCount} missing
                      {dependencies.fileErrors.length > 0
                        ? ` · ${dependencies.fileErrors.length} parse errors`
                        : ''}
                    </span>
                  </div>
                  {detailsExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {detailsExpanded && (
                  <div className="p-5 border-t border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {/* External Dependencies Column */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                          <Package className="w-4 h-4 text-blue-400 shrink-0" />
                          <span>
                            External & Standard Library ({dependencies.externalDependencyCount})
                          </span>
                        </div>
                      </div>

                      {dependencies.externalDependencies.length === 0 ? (
                        <div className="p-4 rounded-lg border border-slate-800/90 bg-[#0B1120] text-xs text-slate-500">
                          No external packages or standard library imports detected.
                        </div>
                      ) : (
                        <div className="border border-slate-800/90 bg-[#0B1120] rounded-lg divide-y divide-slate-800/80 max-h-72 overflow-y-auto">
                          {dependencies.externalDependencies.map((ext) => (
                            <div
                              key={ext.id}
                              className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-mono font-medium text-slate-100 truncate">
                                  {ext.packageName}
                                  {ext.specifier !== ext.packageName && (
                                    <span className="text-slate-500 font-normal">
                                      {' '}
                                      ({ext.specifier})
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400 truncate">
                                  <button
                                    type="button"
                                    onClick={() => onNavigateToFile(ext.sourceFile)}
                                    className="hover:text-blue-300 underline-offset-2 hover:underline"
                                  >
                                    {ext.sourceFile}
                                  </button>
                                  <span> · L{ext.line}</span>
                                </div>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400 shrink-0">
                                {ext.isStandardLibrary ? 'Stdlib' : 'Package'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Missing Imports Column */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>Missing Imports ({dependencies.missingDependencyCount})</span>
                        </div>
                      </div>

                      {dependencies.missingDependencies.length === 0 ? (
                        <div className="p-4 rounded-lg border border-slate-800/90 bg-[#0B1120] text-xs text-slate-500">
                          All local relative imports resolved inside the repository.
                        </div>
                      ) : (
                        <div className="border border-slate-800/90 bg-[#0B1120] rounded-lg divide-y divide-slate-800/80 max-h-72 overflow-y-auto">
                          {dependencies.missingDependencies.map((missing) => (
                            <div
                              key={missing.id}
                              className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-mono font-medium text-amber-300 truncate">
                                  {missing.specifier}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400 truncate">
                                  <button
                                    type="button"
                                    onClick={() => onNavigateToFile(missing.sourceFile)}
                                    className="hover:text-blue-300 underline-offset-2 hover:underline"
                                  >
                                    {missing.sourceFile}
                                  </button>
                                  <span> · L{missing.line}</span>
                                </div>
                              </div>
                              <span className="text-[11px] text-amber-300/90 shrink-0">
                                {missing.reason === 'outside_repository_boundary'
                                  ? 'Outside repo'
                                  : 'Target missing'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {dependencies.fileErrors.length > 0 && (
                      <div className="lg:col-span-2 pt-2 border-t border-slate-800 space-y-2">
                        <div className="text-xs font-semibold text-rose-300">
                          Files Skipped Due to Errors ({dependencies.fileErrors.length})
                        </div>
                        <div className="border border-rose-900/50 bg-rose-950/20 rounded-lg divide-y divide-rose-900/40">
                          {dependencies.fileErrors.map((errItem) => (
                            <div
                              key={errItem.filePath}
                              className="px-3.5 py-2 text-xs font-mono text-rose-200 flex items-center justify-between gap-4"
                            >
                              <span className="truncate">{errItem.filePath}</span>
                              <span className="text-rose-300 shrink-0">{errItem.error}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
