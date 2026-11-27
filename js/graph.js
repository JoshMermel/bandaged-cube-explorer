// Breadth-first exploration of a bandaged 3x3x3 cube's reachable shape graph.

import {
  FACES,
  allOrientations,
  canDoTurn,
  doTurn,
  formatCubeHex,
  normalizeOrientation,
} from './cube.js';

export const DEFAULT_MAX_NODES = 1500;

export const NODE_COLORS = Object.freeze({
  origin: '#ff7f0e',
  rotation: '#22c55e',
  default: '#1f77b4',
});

/**
 * Explore the state space reachable from `cube`.
 *
 * Returns `{ nodes, links, truncated, maxDepth }` formatted for D3 force layout.
 */
export function buildGraph(
  cube,
  {
    ignoreOrientation = false,
    htm = false,
    highlightRotations = false,
    maxNodes = DEFAULT_MAX_NODES,
  } = {}
) {
  const startId = ignoreOrientation ? normalizeOrientation(cube) : cube;
  const originOrientations =
    highlightRotations && !ignoreOrientation ? allOrientations(cube) : null;

  const nodes = [
    {
      id: startId,
      hex: formatCubeHex(startId),
      size: 11,
      role: 'origin',
      color: NODE_COLORS.origin,
      depth: 0,
    },
  ];
  const nodeSet = new Set([startId]);
  const links = [];
  const linkSet = new Set();

  let truncated = false;
  let maxDepth = 0;

  function ensureNode(id, depth) {
    if (nodeSet.has(id)) {
      return true;
    }
    if (nodes.length >= maxNodes) {
      truncated = true;
      return false;
    }
    const isRotation = originOrientations !== null && originOrientations.has(id);
    nodes.push({
      id,
      hex: formatCubeHex(id),
      size: 11,
      role: isRotation ? 'rotation' : 'default',
      color: isRotation ? NODE_COLORS.rotation : NODE_COLORS.default,
      depth,
    });
    nodeSet.add(id);
    if (depth > maxDepth) {
      maxDepth = depth;
    }
    return true;
  }

  function addLink(src, dst, face, isDouble) {
    // Only add links whose endpoints are both included (respecting maxNodes).
    if (!nodeSet.has(src) || !nodeSet.has(dst)) {
      return;
    }

    let key;
    let source = src;
    let target = dst;
    let directed = !ignoreOrientation && !isDouble;

    if (ignoreOrientation) {
      // Face labels and arrow directions are arbitrary modulo rotations/mirrors,
      // so collapse parallel edges between the same unordered pair of shapes.
      const a = src <= dst ? src : dst;
      const b = src <= dst ? dst : src;
      key = `${a}-${b}`;
      source = a;
      target = b;
    } else if (isDouble) {
      // Double turns are self-inverse: emit one undirected edge per (pair, face).
      const a = src <= dst ? src : dst;
      const b = src <= dst ? dst : src;
      key = `${a}-${b}-${face}-2`;
      source = a;
      target = b;
    } else {
      key = `${src}-${dst}-${face}`;
    }

    if (linkSet.has(key)) {
      return;
    }
    linkSet.add(key);
    links.push({
      source,
      target,
      label: face,
      isDouble,
      directed,
    });
  }

  for (let i = 0; i < nodes.length; i++) {
    const src = nodes[i].id;
    const nextDepth = nodes[i].depth + 1;

    for (const face of FACES) {
      if (!canDoTurn(src, face)) continue;

      // Forward quarter turn (90°)
      const fwdRaw = doTurn(src, face, 'fwd');
      const fwd = ignoreOrientation ? normalizeOrientation(fwdRaw) : fwdRaw;
      if (ensureNode(fwd, nextDepth)) {
        addLink(src, fwd, face, false);
      }

      // Double turn (180°) in HTM
      if (htm) {
        const dblRaw = doTurn(src, face, 'dbl');
        const dbl = ignoreOrientation ? normalizeOrientation(dblRaw) : dblRaw;
        if (ensureNode(dbl, nextDepth)) {
          addLink(src, dbl, face, true);
        }
      }

      // Reverse quarter turn (-90°): invert src/dst so arrow points in forward direction.
      const bwdRaw = doTurn(src, face, 'bwd');
      const bwd = ignoreOrientation ? normalizeOrientation(bwdRaw) : bwdRaw;
      if (ensureNode(bwd, nextDepth)) {
        addLink(bwd, src, face, false);
      }
    }
  }

  // Group parallel non-self edges between the same pair of nodes so the
  // renderer can curve them apart cleanly instead of stacking them on top of each other.
  const pairGroups = new Map();
  for (const link of links) {
    if (link.source === link.target) {
      link.pairIndex = 0;
      link.pairCount = 1;
      link.pairDir = 1;
      continue;
    }
    const a = link.source < link.target ? link.source : link.target;
    const b = link.source < link.target ? link.target : link.source;
    const pairKey = `${a}|${b}`;
    let group = pairGroups.get(pairKey);
    if (!group) {
      group = [];
      pairGroups.set(pairKey, group);
    }
    link.pairDir = link.source < link.target ? 1 : -1;
    group.push(link);
  }

  for (const group of pairGroups.values()) {
    const count = group.length;
    for (let idx = 0; idx < count; idx++) {
      group[idx].pairIndex = idx;
      group[idx].pairCount = count;
    }
  }

  return {
    nodes,
    links,
    truncated,
    maxDepth,
  };
}
