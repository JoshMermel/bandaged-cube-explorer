// Bandaged Cube Explorer — D3 v7 force-directed visualization & UI controller.

import {
  COLORS,
  FACES,
  NAMED_CUBES,
  faceToColor,
  parseCubeInput,
  randomStarterId,
  studioUrl,
} from './cube.js';
import { DEFAULT_MAX_NODES, buildGraph } from './graph.js';
import { renderCubeNet } from './legend.js';

const SELF_LOOP_ADJUSTMENTS = Object.freeze({
  b: { x: 1, y: 1 },
  l: { x: -1, y: 1 },
  u: { x: 2, y: 0 },
  r: { x: -2, y: 0 },
  d: { x: 1, y: -1 },
  f: { x: -1, y: -1 },
});

// DOM references
const graphSvgEl = document.getElementById('graph-svg');
const cubeForm = document.getElementById('cube-form');
const cubeInput = document.getElementById('cube-input');
const namedCubesList = document.getElementById('named-cubes-list');
const randomBtn = document.getElementById('random-btn');
const fitBtn = document.getElementById('fit-btn');
const togglePanelBtn = document.getElementById('toggle-panel-btn');
const controlsBody = document.getElementById('controls-body');
const statusBanner = document.getElementById('status-banner');
const graphStatsEl = document.getElementById('graph-stats');
const highlightGroup = document.getElementById('highlight-group');

const fixedOrientationRadio = document.getElementById('fixed_orientation');
const ignoreOrientationRadio = document.getElementById('ignore_orientation');
const qtmRadio = document.getElementById('qtm');
const htmRadio = document.getElementById('htm');
const highlightIdRadio = document.getElementById('highlight_id');
const highlightRotationsRadio = document.getElementById('rotations_of_id');

const legendSvgEl = document.getElementById('legend-svg');
const legendBadgeEl = document.getElementById('legend-badge');
const legendMetaEl = document.getElementById('legend-meta');
const copyIdBtn = document.getElementById('copy-id-btn');
const studioNodeLink = document.getElementById('studio-node-link');
const exploreNodeBtn = document.getElementById('explore-node-btn');
const unpinBtn = document.getElementById('unpin-btn');

// Application state
let simulation = null;
let currentGraph = null;
let currentState = null;
let pinnedNode = null;
let displayedNode = null;
let zoomBehavior = null;
let rootSvg = null;
let zoomLayer = null;
let nodeSelection = null;
let userAdjustedZoom = false;

// Populate autocomplete datalist with all named cubes.
for (const name of NAMED_CUBES.keys()) {
  const opt = document.createElement('option');
  opt.value = name;
  namedCubesList.appendChild(opt);
}

function getViewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function showBanner(kind, message, action = null) {
  statusBanner.className = `status-banner ${kind}`;
  statusBanner.replaceChildren();

  const text = document.createElement('div');
  text.textContent = message;
  statusBanner.appendChild(text);

  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary-btn';
    btn.textContent = action.label;
    btn.addEventListener('click', action.onClick);
    statusBanner.appendChild(btn);
  }
}

function clearBanner() {
  statusBanner.className = 'status-banner hidden';
  statusBanner.replaceChildren();
}

function syncControlsDisabledState() {
  const ignoreOrientation = ignoreOrientationRadio.checked;
  highlightGroup.disabled = ignoreOrientation;
  highlightGroup.classList.toggle('disabled', ignoreOrientation);
}

function readControlsState() {
  return {
    str: cubeInput.value.trim(),
    ignoreOrientation: ignoreOrientationRadio.checked,
    htm: htmRadio.checked,
    highlightRotations: highlightRotationsRadio.checked,
  };
}

function applyControlsState({ str, ignoreOrientation, htm, highlightRotations }) {
  cubeInput.value = str;
  ignoreOrientationRadio.checked = ignoreOrientation;
  fixedOrientationRadio.checked = !ignoreOrientation;
  htmRadio.checked = htm;
  qtmRadio.checked = !htm;
  highlightRotationsRadio.checked = highlightRotations;
  highlightIdRadio.checked = !highlightRotations;
  syncControlsDisabledState();
}

function parseStateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const str = params.has('id') ? params.get('id') : randomStarterId();
  const ignoreParam = params.get('ignore_orientation');
  const ignoreOrientation =
    ignoreParam !== null && ignoreParam.toLowerCase() !== 'false';
  const htm = (params.get('metric') ?? '').toLowerCase() === 'htm';
  const highlightRotations =
    (params.get('highlight') ?? '').toLowerCase() === 'rotations';

  return { str, ignoreOrientation, htm, highlightRotations };
}

function updateUrl(state, { replace = false } = {}) {
  const params = new URLSearchParams();
  params.set('id', state.str);
  if (state.ignoreOrientation) params.set('ignore_orientation', 'true');
  if (state.htm) params.set('metric', 'htm');
  if (state.highlightRotations) params.set('highlight', 'rotations');

  const url = `${window.location.pathname}?${params.toString()}`;
  try {
    if (replace) {
      window.history.replaceState(state, '', url);
    } else {
      window.history.pushState(state, '', url);
    }
  } catch {
    // Ignore SecurityError when opened directly via file://
  }
}

function updateLegend(node, { pinned = false } = {}) {
  if (!node || !currentState) return;
  displayedNode = node;

  const useColors = !currentState.ignoreOrientation;
  renderCubeNet(legendSvgEl, node.id, { useColors });

  if (pinned) {
    legendBadgeEl.textContent = 'Pinned shape';
  } else if (node.role === 'origin') {
    legendBadgeEl.textContent = 'Start shape';
  } else if (node.role === 'rotation') {
    legendBadgeEl.textContent = 'Rotation of start';
  } else {
    legendBadgeEl.textContent = 'Hovered shape';
  }

  const metricLabel = currentState.htm ? 'HTM' : 'QTM';
  legendMetaEl.replaceChildren();

  const idRow = document.createElement('div');
  idRow.append('ID: ');
  const code = document.createElement('code');
  code.textContent = node.hex;
  idRow.appendChild(code);

  const distRow = document.createElement('div');
  distRow.textContent = `Distance from start (${metricLabel}): ${node.depth}`;

  legendMetaEl.append(idRow, distRow);

  const isStart = node.role === 'origin';
  studioNodeLink.href = studioUrl(node.id);
  exploreNodeBtn.classList.toggle('hidden', isStart);
  unpinBtn.classList.toggle('hidden', !pinned);
}

function setPinnedNode(node) {
  pinnedNode = node;
  if (nodeSelection) {
    nodeSelection.classed('pinned', (d) => pinnedNode !== null && d.id === pinnedNode.id);
  }
  if (pinnedNode) {
    updateLegend(pinnedNode, { pinned: true });
  } else if (currentGraph && currentGraph.nodes.length > 0) {
    updateLegend(currentGraph.nodes[0], { pinned: false });
  }
}

function linkPath(d) {
  const sx = d.source.x;
  const sy = d.source.y;
  const tx = d.target.x;
  const ty = d.target.y;

  if (d.source === d.target) {
    const adj = SELF_LOOP_ADJUSTMENTS[d.label] ?? { x: 1, y: 1 };
    return `M${sx},${sy}A20,20 0,1,0 ${tx + adj.x},${ty + adj.y}`;
  }

  if (d.pairCount > 1) {
    // Curve parallel edges cleanly apart along the perpendicular bisector.
    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.hypot(dx, dy) || 1;
    const offsetIndex = d.pairIndex - (d.pairCount - 1) / 2;
    const curvature = offsetIndex * 22 * d.pairDir;
    const cx = (sx + tx) / 2 - (dy / dist) * curvature;
    const cy = (sy + ty) / 2 + (dx / dist) * curvature;
    return `M${sx},${sy}Q${cx},${cy} ${tx},${ty}`;
  }

  return `M${sx},${sy}L${tx},${ty}`;
}

function linkMidpoint(d) {
  const sx = d.source.x;
  const sy = d.source.y;
  const tx = d.target.x;
  const ty = d.target.y;

  if (d.source === d.target) {
    const adj = SELF_LOOP_ADJUSTMENTS[d.label] ?? { x: 1, y: 1 };
    return { x: sx + adj.x * 16, y: sy + adj.y * 16 - 24 };
  }

  if (d.pairCount > 1) {
    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.hypot(dx, dy) || 1;
    const offsetIndex = d.pairIndex - (d.pairCount - 1) / 2;
    const curvature = offsetIndex * 11 * d.pairDir;
    return {
      x: (sx + tx) / 2 - (dy / dist) * curvature,
      y: (sy + ty) / 2 + (dx / dist) * curvature,
    };
  }

  return { x: (sx + tx) / 2, y: (sy + ty) / 2 };
}

function fitGraphToView({ animate = true } = {}) {
  if (!currentGraph || !rootSvg || !zoomBehavior || currentGraph.nodes.length === 0) {
    return;
  }

  const { width, height } = getViewportSize();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of currentGraph.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }

  const pad = 60;
  const graphW = Math.max(maxX - minX, 80) + pad * 2;
  const graphH = Math.max(maxY - minY, 80) + pad * 2;

  // Leave breathing room on the left for the floating panels on wide screens.
  const leftInset = width > 780 ? 380 : 20;
  const availW = Math.max(width - leftInset - 20, 200);
  const availH = Math.max(height - 40, 200);

  const scale = Math.min(1.6, Math.max(0.15, Math.min(availW / graphW, availH / graphH)));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const tx = leftInset + availW / 2 - scale * cx;
  const ty = height / 2 - scale * cy;

  const transform = d3.zoomIdentity.translate(tx, ty).scale(scale);
  if (animate) {
    rootSvg.transition().duration(350).call(zoomBehavior.transform, transform);
  } else {
    rootSvg.call(zoomBehavior.transform, transform);
  }
}

function drawGraph(graph, { useColors }) {
  if (simulation) {
    simulation.stop();
    simulation = null;
  }

  const { width, height } = getViewportSize();
  rootSvg = d3.select(graphSvgEl);
  rootSvg.selectAll('*').remove();
  rootSvg.attr('viewBox', `0 0 ${width} ${height}`);

  zoomLayer = rootSvg.append('g');

  userAdjustedZoom = false;
  zoomBehavior = d3
    .zoom()
    .scaleExtent([0.08, 6])
    .on('zoom', (event) => {
      if (event.sourceEvent) {
        userAdjustedZoom = true;
      }
      zoomLayer.attr('transform', event.transform);
    });

  rootSvg
    .call(zoomBehavior)
    .on('click', (event) => {
      if (event.target === graphSvgEl && pinnedNode) {
        setPinnedNode(null);
      }
    });

  // Color-matched arrowheads for each face + fallback neutral arrow.
  const defs = zoomLayer.append('defs');
  const markerSpecs = [
    ...FACES.map((face) => ({ id: `arrow-${face}`, color: faceToColor(face) })),
    { id: 'arrow-neutral', color: '#6b7280' },
  ];

  for (const spec of markerSpecs) {
    defs
      .append('marker')
      .attr('id', spec.id)
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 20)
      .attr('refY', 0)
      .attr('orient', 'auto')
      .attr('markerWidth', 7)
      .attr('markerHeight', 7)
      .append('path')
      .attr('d', 'M 0,-5 L 10,0 L 0,5 Z')
      .attr('fill', spec.color);
  }

  const edgeDensity = graph.nodes.length > 0 ? graph.links.length / graph.nodes.length : 1;
  const linkDistance = Math.max(45, Math.min(180, 60 * edgeDensity));

  simulation = d3
    .forceSimulation(graph.nodes)
    .force(
      'link',
      d3
        .forceLink(graph.links)
        .id((d) => d.id)
        .distance(linkDistance)
        .strength(1.5)
    )
    .force('charge', d3.forceManyBody().strength(-360))
    .force('center', d3.forceCenter(width / 2, height / 2));

  // Pre-warm layout slightly so small/medium graphs appear settled immediately.
  const prewarmTicks = graph.nodes.length <= 250 ? 60 : graph.nodes.length <= 600 ? 25 : 0;
  for (let t = 0; t < prewarmTicks; t++) {
    simulation.tick();
  }

  const linkGroup = zoomLayer.append('g').attr('class', 'links');

  const visibleLinks = linkGroup
    .selectAll('path.link')
    .data(graph.links)
    .join('path')
    .attr('class', (d) => (d.isDouble ? 'link double-turn' : 'link'))
    .attr('stroke', (d) => (useColors ? faceToColor(d.label) : COLORS.black))
    .attr('stroke-width', 1.75)
    .attr('marker-end', (d) => {
      if (!d.directed || d.source === d.target) return null;
      return useColors ? `url(#arrow-${d.label})` : 'url(#arrow-neutral)';
    });

  // Map each link datum to its visible <path> element for O(1) hover highlighting.
  const visibleLinkByDatum = new WeakMap();
  visibleLinks.each(function (d) {
    visibleLinkByDatum.set(d, this);
  });

  // Reusable single hover label (prevents duplicate stacked SVG text nodes).
  const hoverLabel = zoomLayer
    .append('text')
    .attr('class', 'edge-label')
    .style('display', 'none');

  const hitLinks = linkGroup
    .selectAll('path.link-hit')
    .data(graph.links)
    .join('path')
    .attr('class', 'link-hit')
    .on('mouseenter', function (_event, d) {
      const pathEl = visibleLinkByDatum.get(d);
      if (pathEl) d3.select(pathEl).attr('stroke-width', 4.5);
      if (useColors) {
        const mid = linkMidpoint(d);
        const labelText = d.label.toUpperCase() + (d.isDouble ? '2' : '');
        hoverLabel
          .attr('x', mid.x)
          .attr('y', mid.y)
          .text(labelText)
          .style('display', null);
      }
    })
    .on('mouseleave', function (_event, d) {
      const pathEl = visibleLinkByDatum.get(d);
      if (pathEl) d3.select(pathEl).attr('stroke-width', 1.75);
      hoverLabel.style('display', 'none');
    });

  const dragBehavior = d3
    .drag()
    .on('start', (event, d) => {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    })
    .on('drag', (event, d) => {
      d.fx = event.x;
      d.fy = event.y;
    })
    .on('end', (event, d) => {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    });

  nodeSelection = zoomLayer
    .append('g')
    .attr('class', 'nodes')
    .selectAll('circle.node')
    .data(graph.nodes)
    .join('circle')
    .attr('class', 'node')
    .attr('r', (d) => d.size)
    .attr('fill', (d) => d.color)
    .call(dragBehavior)
    .on('mouseenter', (_event, d) => {
      if (!pinnedNode) {
        updateLegend(d, { pinned: false });
      }
    })
    .on('mouseleave', () => {
      if (!pinnedNode && currentGraph && currentGraph.nodes.length > 0) {
        updateLegend(currentGraph.nodes[0], { pinned: false });
      }
    })
    .on('click', (event, d) => {
      event.stopPropagation();
      if (pinnedNode && pinnedNode.id === d.id) {
        setPinnedNode(null);
      } else {
        setPinnedNode(d);
      }
    });

  function renderPositions() {
    visibleLinks.attr('d', linkPath);
    hitLinks.attr('d', linkPath);
    nodeSelection.attr('cx', (d) => d.x).attr('cy', (d) => d.y);
  }

  renderPositions();
  fitGraphToView({ animate: false });
  simulation.on('tick', renderPositions);
  simulation.on('end', () => {
    if (!userAdjustedZoom) {
      fitGraphToView({ animate: true });
    }
  });
}

function loadState(state, { pushHistory = true, replaceHistory = false, maxNodes = DEFAULT_MAX_NODES } = {}) {
  const parsed = parseCubeInput(state.str);
  if (parsed.error) {
    showBanner('error', parsed.error);
    return;
  }

  clearBanner();
  const normalizedState = { ...state, str: parsed.displayInput };
  currentState = normalizedState;
  applyControlsState(normalizedState);

  const graph = buildGraph(parsed.id, {
    ignoreOrientation: normalizedState.ignoreOrientation,
    htm: normalizedState.htm,
    highlightRotations: normalizedState.highlightRotations,
    maxNodes,
  });

  currentGraph = graph;
  pinnedNode = null;

  drawGraph(graph, { useColors: !normalizedState.ignoreOrientation });
  updateLegend(graph.nodes[0], { pinned: false });

  const statsSuffix = graph.truncated ? '+' : '';
  graphStatsEl.textContent =
    `${graph.nodes.length}${statsSuffix} states · ${graph.links.length} edges · max dist ${graph.maxDepth}`;

  if (graph.truncated) {
    showBanner(
      'warning',
      `Stopped at ${maxNodes.toLocaleString()} states to keep the browser responsive. Try "Ignore" orientation for a smaller quotient graph.`,
      {
        label: `Load up to ${(maxNodes * 3).toLocaleString()}`,
        onClick: () =>
          loadState(normalizedState, {
            pushHistory: false,
            maxNodes: maxNodes * 3,
          }),
      }
    );
  }

  if (pushHistory || replaceHistory) {
    updateUrl(normalizedState, { replace: replaceHistory });
  }
}

// Event bindings
cubeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  loadState(readControlsState(), { pushHistory: true });
});

for (const radio of document.querySelectorAll('input[type="radio"]')) {
  radio.addEventListener('change', () => {
    syncControlsDisabledState();
    loadState(readControlsState(), { pushHistory: true });
  });
}

randomBtn.addEventListener('click', () => {
  const next = { ...readControlsState(), str: randomStarterId() };
  loadState(next, { pushHistory: true });
});

fitBtn.addEventListener('click', () => {
  fitGraphToView({ animate: true });
});

togglePanelBtn.addEventListener('click', () => {
  const collapsed = controlsBody.classList.toggle('collapsed');
  togglePanelBtn.textContent = collapsed ? '+' : '−';
  togglePanelBtn.title = collapsed ? 'Expand controls' : 'Collapse controls';
  togglePanelBtn.setAttribute('aria-expanded', String(!collapsed));
});

copyIdBtn.addEventListener('click', async () => {
  if (!displayedNode) return;
  try {
    await navigator.clipboard.writeText(displayedNode.hex);
    copyIdBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyIdBtn.textContent = 'Copy ID';
    }, 1200);
  } catch {
    cubeInput.value = displayedNode.hex;
    cubeInput.select();
  }
});

exploreNodeBtn.addEventListener('click', () => {
  if (!displayedNode || !currentState) return;
  loadState({ ...currentState, str: displayedNode.hex }, { pushHistory: true });
});

unpinBtn.addEventListener('click', () => {
  setPinnedNode(null);
});

window.addEventListener('popstate', () => {
  loadState(parseStateFromUrl(), { pushHistory: false });
});

window.addEventListener('resize', () => {
  if (!rootSvg || !simulation) return;
  const { width, height } = getViewportSize();
  rootSvg.attr('viewBox', `0 0 ${width} ${height}`);
  simulation.force('center', d3.forceCenter(width / 2, height / 2));
});

// Initial load
loadState(parseStateFromUrl(), { pushHistory: false, replaceHistory: true });
