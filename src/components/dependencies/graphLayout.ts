import type { DependencyEdge, DependencyNode } from '../../types/repository';

export interface PositionedDependencyNode {
  node: DependencyNode;
  position: { x: number; y: number };
}

const NODE_WIDTH = 264;
const HORIZONTAL_GAP = 470;
const VERTICAL_GAP = 180;

export function splitFilePath(filePath: string): {
  fileName: string;
  folderPath: string;
} {
  const normalized = filePath.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash === -1) {
    return { fileName: normalized, folderPath: '(root)' };
  }
  const folder = normalized.slice(0, lastSlash);
  const fileName = normalized.slice(lastSlash + 1);
  return {
    fileName,
    folderPath: folder ? `${folder}/` : '(root)',
  };
}

export function layoutDependencyGraph(
  nodes: DependencyNode[],
  edges: DependencyEdge[]
): PositionedDependencyNode[] {
  if (nodes.length === 0) return [];

  const connectedNodes = nodes.filter(
    (node) => node.incomingCount > 0 || node.outgoingCount > 0
  );
  const isolatedNodes = nodes
    .filter((node) => node.incomingCount === 0 && node.outgoingCount === 0)
    .sort((a, b) => a.filePath.localeCompare(b.filePath));

  const positioned: PositionedDependencyNode[] = [];
  let maxConnectedY = 0;

  if (connectedNodes.length > 0) {
    const connectedIds = new Set(connectedNodes.map((n) => n.filePath));
    const adjacency = new Map<string, string[]>();
    for (const node of connectedNodes) {
      adjacency.set(node.filePath, []);
    }

    for (const edge of edges) {
      if (connectedIds.has(edge.sourceFile) && connectedIds.has(edge.targetFile)) {
        adjacency.get(edge.sourceFile)?.push(edge.targetFile);
      }
    }

    // Break cycles via DFS so layer assignment always terminates on cyclic repos
    const visitState = new Map<string, 'visiting' | 'visited'>();
    const dagEdges = new Map<string, string[]>();
    for (const node of connectedNodes) {
      dagEdges.set(node.filePath, []);
    }

    const sortedConnected = [...connectedNodes].sort((a, b) => {
      if (a.incomingCount !== b.incomingCount) {
        return a.incomingCount - b.incomingCount;
      }
      return a.filePath.localeCompare(b.filePath);
    });

    function dfs(u: string) {
      visitState.set(u, 'visiting');
      const neighbors = [...(adjacency.get(u) ?? [])].sort();
      for (const v of neighbors) {
        if (v === u) continue; // ignore self-loop for layering
        const state = visitState.get(v);
        if (state === 'visiting') {
          continue; // back-edge, skip to keep DAG acyclic
        }
        dagEdges.get(u)?.push(v);
        if (!state) {
          dfs(v);
        }
      }
      visitState.set(u, 'visited');
    }

    for (const node of sortedConnected) {
      if (!visitState.get(node.filePath)) {
        dfs(node.filePath);
      }
    }

    // Longest-path layer assignment over the acyclic skeleton
    const layers = new Map<string, number>();
    for (const node of connectedNodes) {
      layers.set(node.filePath, 0);
    }

    for (let pass = 0; pass < connectedNodes.length; pass += 1) {
      let changed = false;
      for (const [source, targets] of dagEdges.entries()) {
        const sourceLayer = layers.get(source) ?? 0;
        for (const target of targets) {
          const targetLayer = layers.get(target) ?? 0;
          if (targetLayer < sourceLayer + 1) {
            layers.set(target, sourceLayer + 1);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }

    const columns = new Map<number, DependencyNode[]>();
    for (const node of connectedNodes) {
      const col = layers.get(node.filePath) ?? 0;
      const list = columns.get(col) ?? [];
      list.push(node);
      columns.set(col, list);
    }

    let maxRows = 0;
    for (const list of columns.values()) {
      list.sort((a, b) => a.filePath.localeCompare(b.filePath));
      if (list.length > maxRows) maxRows = list.length;
    }

    const totalColumnHeight = Math.max(0, (maxRows - 1) * VERTICAL_GAP);

    const sortedCols = Array.from(columns.keys()).sort((a, b) => a - b);
    for (const col of sortedCols) {
      const colNodes = columns.get(col) ?? [];
      const colHeight = Math.max(0, (colNodes.length - 1) * VERTICAL_GAP);
      const yOffset = (totalColumnHeight - colHeight) / 2;

      colNodes.forEach((node, rowIdx) => {
        const x = col * HORIZONTAL_GAP;
        const y = Math.round(yOffset + rowIdx * VERTICAL_GAP);
        if (y > maxConnectedY) maxConnectedY = y;
        positioned.push({
          node,
          position: { x, y },
        });
      });
    }
  }

  if (isolatedNodes.length > 0) {
    const startY = connectedNodes.length > 0 ? maxConnectedY + VERTICAL_GAP + 44 : 0;
    const columnsCount = Math.min(3, Math.max(1, isolatedNodes.length));
    const colGap = NODE_WIDTH + 48;

    isolatedNodes.forEach((node, idx) => {
      const col = idx % columnsCount;
      const row = Math.floor(idx / columnsCount);
      positioned.push({
        node,
        position: {
          x: col * colGap,
          y: startY + row * VERTICAL_GAP,
        },
      });
    });
  }

  return positioned;
}
