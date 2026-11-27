// Unfolded 2D cube net renderer for inspecting individual bandaged cube states.

import { COLORS, getBit } from './cube.js';

// Each face's 3x3 grid coordinates (in cell units) and its 12 interior bonds
// plus index 12 for the center-to-core bond.
//
// Interior bond numbering on a 3x3 face:
//    0  |0|  1  |1|  2
//    -2-+---3---+---4-
//    3  |5|  4  |6|  5
//    -7-+---8---+---9-
//    6 |10|  7 |11|  8
export const FACE_NET_DATA = Object.freeze([
  { name: 'B', x: 3, y: 0, cuts: [11, 10, 20, 19, 18, 32, 31, 41, 40, 39, 53, 52, 29], color: COLORS.blue },
  { name: 'L', x: 0, y: 3, cuts: [20, 41, 9, 30, 51, 17, 38, 4, 25, 46, 14, 35, 27], color: COLORS.orange },
  { name: 'U', x: 3, y: 3, cuts: [53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 37], color: COLORS.gray },
  { name: 'R', x: 6, y: 3, cuts: [39, 18, 49, 28, 7, 36, 15, 44, 23, 2, 33, 12, 26], color: COLORS.red },
  { name: 'D', x: 9, y: 3, cuts: [10, 11, 7, 8, 9, 5, 6, 2, 3, 4, 0, 1, 16], color: COLORS.yellow },
  { name: 'F', x: 3, y: 6, cuts: [43, 42, 35, 34, 33, 22, 21, 14, 13, 12, 1, 0, 24], color: COLORS.green },
]);

const FACE_OUTLINE = [
  { x1: 0, y1: 0, x2: 3, y2: 0 },
  { x1: 3, y1: 0, x2: 3, y2: 3 },
  { x1: 3, y1: 3, x2: 0, y2: 3 },
  { x1: 0, y1: 3, x2: 0, y2: 0 },
];

const FACE_CUTS = [
  { x1: 1, y1: 0, x2: 1, y2: 1 },
  { x1: 2, y1: 0, x2: 2, y2: 1 },
  { x1: 0, y1: 1, x2: 1, y2: 1 },
  { x1: 1, y1: 1, x2: 2, y2: 1 },
  { x1: 2, y1: 1, x2: 3, y2: 1 },
  { x1: 1, y1: 1, x2: 1, y2: 2 },
  { x1: 2, y1: 1, x2: 2, y2: 2 },
  { x1: 0, y1: 2, x2: 1, y2: 2 },
  { x1: 1, y1: 2, x2: 2, y2: 2 },
  { x1: 2, y1: 2, x2: 3, y2: 2 },
  { x1: 1, y1: 2, x2: 1, y2: 3 },
  { x1: 2, y1: 2, x2: 2, y2: 3 },
];

const CENTER_X_LINES = [
  { x1: 1.2, y1: 1.2, x2: 1.8, y2: 1.8 },
  { x1: 1.2, y1: 1.8, x2: 1.8, y2: 1.2 },
];

// Graph of the 9 stickers on a 3x3 face: each edge is [cellA, cellB, bondIndex].
const STICKER_EDGES = [
  [0, 1, 0], [1, 2, 1],
  [0, 3, 2], [1, 4, 3], [2, 5, 4],
  [3, 4, 5], [4, 5, 6],
  [3, 6, 7], [4, 7, 8], [5, 8, 9],
  [6, 7, 10], [7, 8, 11],
];

/**
 * Returns a 9-element boolean array indicating which stickers on a 3x3 face are
 * connected to the center sticker (cell 4) via present bonds.
 */
export function computeCenterConnectedStickers(cube, bonds) {
  const connected = new Array(9).fill(false);
  connected[4] = true;
  const queue = [4];

  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    for (const [a, b, bondIdx] of STICKER_EDGES) {
      if (a !== cell && b !== cell) continue;
      const neighbor = a === cell ? b : a;
      if (!connected[neighbor] && getBit(cube, bonds[bondIdx])) {
        connected[neighbor] = true;
        queue.push(neighbor);
      }
    }
  }
  return connected;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Render an unfolded 2D bandaged cube net into `svgElement`.
 * ViewBox is designed for 264 x 204 (12 x 9 cells at scale 21 with 6px margin).
 */
export function renderCubeNet(svgElement, cube, { useColors = true } = {}) {
  svgElement.replaceChildren();

  const scale = 21;
  const xOffset = 6;
  const yOffset = 7.5;
  const frag = document.createDocumentFragment();

  for (const face of FACE_NET_DATA) {
    const fx = face.x * scale + xOffset;
    const fy = face.y * scale + yOffset;

    // White face backing so stickers read cleanly against translucent panels.
    frag.appendChild(
      svgEl('rect', {
        x: fx,
        y: fy,
        width: 3 * scale,
        height: 3 * scale,
        fill: '#ffffff',
      })
    );

    // Fill stickers bonded to the center.
    if (useColors) {
      const connected = computeCenterConnectedStickers(cube, face.cuts);
      for (let i = 0; i < 9; i++) {
        if (!connected[i]) continue;
        frag.appendChild(
          svgEl('rect', {
            x: fx + (i % 3) * scale,
            y: fy + Math.floor(i / 3) * scale,
            width: scale,
            height: scale,
            fill: face.color,
            stroke: face.color,
            'stroke-width': 0.75,
          })
        );
      }
    }

    // Draw interior cuts where NO bond exists.
    for (let i = 0; i < 12; i++) {
      if (!getBit(cube, face.cuts[i])) {
        const seg = FACE_CUTS[i];
        frag.appendChild(
          svgEl('line', {
            x1: seg.x1 * scale + fx,
            y1: seg.y1 * scale + fy,
            x2: seg.x2 * scale + fx,
            y2: seg.y2 * scale + fy,
            stroke: '#111827',
            'stroke-width': 1,
          })
        );
      }
    }

    // Draw outer face border.
    for (const seg of FACE_OUTLINE) {
      frag.appendChild(
        svgEl('line', {
          x1: seg.x1 * scale + fx,
          y1: seg.y1 * scale + fy,
          x2: seg.x2 * scale + fx,
          y2: seg.y2 * scale + fy,
          stroke: '#111827',
          'stroke-width': 2,
          'stroke-linecap': 'square',
        })
      );
    }

    // Draw an X over the center if fused to the core.
    if (getBit(cube, face.cuts[12])) {
      for (const seg of CENTER_X_LINES) {
        frag.appendChild(
          svgEl('line', {
            x1: seg.x1 * scale + fx,
            y1: seg.y1 * scale + fy,
            x2: seg.x2 * scale + fx,
            y2: seg.y2 * scale + fy,
            stroke: '#111827',
            'stroke-width': 1.25,
          })
        );
      }
    }
  }

  svgElement.appendChild(frag);
}
