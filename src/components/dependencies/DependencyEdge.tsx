import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';

export interface DependencyEdgeData extends Record<string, unknown> {
  labelText?: string;
  isHighlighted?: boolean;
  isDimmed?: boolean;
  onSelectEdge?: (edgeId: string) => void;
  onHoverEdge?: (edgeId: string | null) => void;
}

export type DependencyFlowEdge = Edge<DependencyEdgeData, 'dependencyEdge'>;

export function DependencyEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<DependencyFlowEdge>) {
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 12,
  });

  const labelText = data?.labelText ?? '';
  const isHighlighted = Boolean(data?.isHighlighted);
  const isDimmed = Boolean(data?.isDimmed);

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      {labelText && (
        <EdgeLabelRenderer>
          <div
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              data?.onSelectEdge?.(id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                data?.onSelectEdge?.(id);
              }
            }}
            onMouseEnter={() => data?.onHoverEdge?.(id)}
            onMouseLeave={() => data?.onHoverEdge?.(null)}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
              zIndex: isHighlighted ? 40 : isDimmed ? 10 : 25,
            }}
            className={`nodrag nopan px-2 py-0.5 rounded border text-[11px] font-mono leading-4 max-w-[185px] truncate transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
              isHighlighted
                ? 'bg-[#0B1120] border-blue-500 text-blue-200'
                : isDimmed
                  ? 'bg-[#0B1120]/80 border-slate-800/80 text-slate-500 opacity-40'
                  : 'bg-[#0B1120] border-slate-700 text-slate-200 hover:border-blue-400/80 hover:text-white'
            }`}
            title={labelText}
          >
            {labelText}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
