import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FACES,
  MAX_CUBE_ID,
  allOrientations,
  canDoTurn,
  doTurn,
  getBit,
  makeBitSet,
  mirror,
  normalizeOrientation,
  parseCubeInput,
  rotY,
  rotZ,
  setBit,
  studioUrl,
} from '../js/cube.js';
import { buildGraph } from '../js/graph.js';
import { FACE_NET_DATA, computeCenterConnectedStickers } from '../js/legend.js';

// Mirrors all unit tests from diameter_analysis/src/main.rs.
test('makeBitSet, getBit, setBit', () => {
  assert.equal(makeBitSet([0]), 1n);
  assert.equal(makeBitSet([3]), 8n);
  assert.equal(makeBitSet([0, 3]), 9n);

  assert.equal(getBit(8n, 3), true);
  assert.equal(getBit(8n, 2), false);

  assert.equal(setBit(8n, 2, true), 12n);
  assert.equal(setBit(8n, 3, true), 8n);
  assert.equal(setBit(8n, 3, false), 0n);
});

test('canDoTurn matches Rust unit tests', () => {
  assert.equal(canDoTurn(1n, 'u'), true);
  assert.equal(canDoTurn(1n, 'r'), false);
});

test('doTurn forward/backward/double matches Rust unit tests', () => {
  assert.equal(doTurn(0x8n, 'd', 'fwd'), 0x20n);
  assert.equal(doTurn(0x8n, 'd', 'bwd'), 0x40n);
  assert.equal(doTurn(0x8n, 'd', 'dbl'), 0x100n);
});

test('rotations, mirror, and normalizeOrientation match Rust unit tests', () => {
  assert.equal(mirror(0x8n), 0x8n);
  assert.equal(mirror(0x40n), 0x20n);
  assert.equal(rotY(0x8n), 0x20n);
  assert.equal(rotZ(0x8n), 0x800000n);
  assert.equal(normalizeOrientation(0x8cn), 0x23n);
});

test('turn algebraic invariants across all 6 faces and 54 bits', () => {
  const samples = [
    0n,
    MAX_CUBE_ID,
    0x108bf0846005a1n,
    0x318c018c600c63n,
    0x2aaaaaaaaaaaaan,
    0x15555555555555n,
  ];
  for (const cube of samples) {
    for (const face of FACES) {
      const f1 = doTurn(cube, face, 'fwd');
      const f2 = doTurn(f1, face, 'fwd');
      const f3 = doTurn(f2, face, 'fwd');
      const f4 = doTurn(f3, face, 'fwd');
      assert.equal(f4, cube, `${face}^4 should be identity`);
      assert.equal(doTurn(cube, face, 'dbl'), f2, `${face}2 should equal ${face}^2`);
      assert.equal(doTurn(cube, face, 'bwd'), f3, `${face}' should equal ${face}^3`);
      assert.equal(doTurn(f1, face, 'bwd'), cube, `${face} then ${face}' should be identity`);
    }
  }
});

test('allOrientations covers the full 48-element octahedral symmetry group', () => {
  // Asymmetric bitset (no rotational or mirror symmetry) must have all 48 distinct images.
  const asymmetric = makeBitSet([0, 2, 12, 33, 53]);
  const orientations = allOrientations(asymmetric);
  assert.equal(orientations.size, 48);

  const canonical = normalizeOrientation(asymmetric);
  for (const o of orientations) {
    assert.equal(normalizeOrientation(o), canonical);
    assert.ok(canonical <= o);
  }

  // Verify closure under generators.
  assert.equal(normalizeOrientation(rotY(asymmetric)), canonical);
  assert.equal(normalizeOrientation(rotZ(asymmetric)), canonical);
  assert.equal(normalizeOrientation(mirror(asymmetric)), canonical);
});

test('buildGraph BFS depth matches Rust HTM/QTM tests on 0x8', () => {
  const htmGraph = buildGraph(0x8n, { htm: true });
  const qtmGraph = buildGraph(0x8n, { htm: false });
  assert.equal(htmGraph.maxDepth, 1);
  assert.equal(qtmGraph.maxDepth, 2);
});

test('buildGraph deduplicates edges and respects maxNodes cap', () => {
  // In ignoreOrientation mode, there should be at most one undirected edge per unordered node pair.
  const gIgnore = buildGraph(0x108bf0846005a1n, { ignoreOrientation: true, htm: true });
  const seenPairs = new Set();
  for (const l of gIgnore.links) {
    const a = l.source <= l.target ? l.source : l.target;
    const b = l.source <= l.target ? l.target : l.source;
    const key = `${a}-${b}`;
    assert.equal(seenPairs.has(key), false, `duplicate edge ${key} in ignoreOrientation mode`);
    seenPairs.add(key);
  }

  // Truncation cap prevents unbounded exploration.
  const capped = buildGraph(0x108bf0846005a1n, { maxNodes: 5 });
  assert.equal(capped.truncated, true);
  assert.equal(capped.nodes.length, 5);

  // Highlighting rotations marks equivalent orientations without altering node count.
  const full = buildGraph(0xc63n, { highlightRotations: true });
  assert.equal(full.truncated, false);
  const startCount = full.nodes.filter((n) => n.role === 'origin').length;
  assert.equal(startCount, 1);
  for (const n of full.nodes) {
    if (n.role === 'rotation') {
      assert.equal(normalizeOrientation(n.id), normalizeOrientation(0xc63n));
    }
  }
});

test('legend flood-fill fixes bottom-left sticker bug and multi-hop bonds', () => {
  const uBonds = FACE_NET_DATA.find((f) => f.name === 'U').cuts;

  // Regression test for original line-417 bug: bonds[5] && bonds[8] MUST NOT color bottom-left (index 6).
  const cubeBugCase = makeBitSet([uBonds[5], uBonds[8]]);
  const connectedBug = computeCenterConnectedStickers(cubeBugCase, uBonds);
  assert.equal(connectedBug[4], true);
  assert.equal(connectedBug[3], true);
  assert.equal(connectedBug[7], true);
  assert.equal(connectedBug[6], false, 'bottom-left should NOT be colored without bond 7 or 10');

  // bonds[8] && bonds[10] MUST color bottom-left (index 6).
  const cubeBottomLeft = makeBitSet([uBonds[8], uBonds[10]]);
  const connectedBL = computeCenterConnectedStickers(cubeBottomLeft, uBonds);
  assert.equal(connectedBL[6], true, 'bottom-left should be colored via bonds 8 and 10');

  // Multi-hop L-shape {5, 2, 0} connects cell 4 -> 3 -> 0 -> 1.
  const cubeLShape = makeBitSet([uBonds[5], uBonds[2], uBonds[0]]);
  const connectedL = computeCenterConnectedStickers(cubeLShape, uBonds);
  assert.deepEqual(connectedL, [true, true, false, true, true, false, false, false, false]);
});

test('parseCubeInput handles named cubes, apostrophes, hex, and invalid bounds', () => {
  assert.equal(parseCubeInput("rubik's").id, 0n);
  assert.equal(parseCubeInput('Rubik\u2019s').id, 0n);
  assert.equal(parseCubeInput('  Stonehenge  ').id, 0x88000b42fb5a1n);
  assert.equal(parseCubeInput('0xC63').id, 0xc63n);
  assert.ok(parseCubeInput('').error);
  assert.ok(parseCubeInput('not-a-cube').error);
  assert.ok(parseCubeInput('-1').error);
  assert.ok(parseCubeInput((MAX_CUBE_ID + 1n).toString()).error);
});

test('studioUrl builds Bandaged Cube Studio deep-links', () => {
  assert.equal(
    studioUrl(0x108bf0846005a1n),
    'https://joshmermelstein.com/bandaged-cube-studio/#tab=guide&s=0x108bf0846005a1'
  );
});
