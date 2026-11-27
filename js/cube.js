// Pure math & symmetry engine for bandaged 3x3x3 Rubik's cube configurations.
//
// Each cube is encoded as a 54-bit bitset (matching Andreas Nortman's bond
// numbering; see bitset_guide.png). Externally we expose BigInts for exact
// 54-bit hex I/O; internally hot operations split the 54 bits into two 27-bit
// unsigned integers (lo = bits 0..26, hi = bits 27..53) and apply precompiled
// 9-bit chunk lookup tables with zero BigInt allocations.

export const NUM_BONDS = 54;
export const MAX_CUBE_ID = (1n << 54n) - 1n;

const LO_MASK = 0x7ffffff; // 27 bits
const LO_MASK_BIG = 0x7ffffffn;
const CHUNK_MASK = 0x1ff; // 9 bits (512 entries)

export const FACES = Object.freeze(['b', 'l', 'u', 'r', 'd', 'f']);

export const COLORS = Object.freeze({
  blue: '#3b6ecc',
  orange: '#ff5900',
  black: '#1f2937',
  gray: '#d3d3d3',
  red: '#b90000',
  yellow: '#eab308',
  green: '#22a854',
});

export const FACE_COLORS = Object.freeze({
  b: COLORS.blue,
  l: COLORS.orange,
  u: COLORS.black,
  r: COLORS.red,
  d: COLORS.yellow,
  f: COLORS.green,
});

export function faceToColor(face) {
  const color = FACE_COLORS[face];
  if (!color) {
    throw new Error(`Unexpected face id: ${face}`);
  }
  return color;
}

// Convert a list of bit offsets (Number or BigInt) into a BigInt bitset.
export function makeBitSet(indices) {
  let ret = 0n;
  for (const idx of indices) {
    ret |= 1n << BigInt(idx);
  }
  return ret;
}

export function getBit(cube, idx) {
  return (cube & (1n << BigInt(idx))) !== 0n;
}

export function setBit(cube, idx, val) {
  const mask = 1n << BigInt(idx);
  return val ? (cube | mask) : (cube & ~mask);
}

export function splitCube(cube) {
  return [Number(cube & LO_MASK_BIG), Number(cube >> 27n)];
}

export function joinCube(lo, hi) {
  return (BigInt(hi >>> 0) << 27n) | BigInt(lo >>> 0);
}

// Bonds that block each face from turning.
const BLOCKER_INDICES = {
  b: [7, 8, 9, 28, 29, 30, 49, 50, 51],
  l: [1, 6, 11, 22, 27, 32, 43, 48, 53],
  u: [33, 34, 35, 36, 37, 38, 39, 40, 41],
  r: [0, 5, 10, 21, 26, 31, 42, 47, 52],
  d: [12, 13, 14, 15, 16, 17, 18, 19, 20],
  f: [2, 3, 4, 23, 24, 25, 44, 45, 46],
};

export const BLOCKERS = Object.freeze(
  Object.fromEntries(
    Object.entries(BLOCKER_INDICES).map(([face, bits]) => [face, makeBitSet(bits)])
  )
);

const BLOCKER_HALVES = Object.fromEntries(
  Object.entries(BLOCKERS).map(([face, mask]) => [face, splitCube(mask)])
);

// Cycle notation for quarter turns, whole-cube rotations, and L<->R mirroring.
// Convention: for a cycle [a, b, c, d], bit b moves to a, c to b, d to c, a to d.
const TURN_CYCLES = {
  b: [[10, 20, 53, 39], [11, 41, 52, 18], [19, 32, 40, 31]],
  l: [[4, 35, 51, 20], [9, 14, 46, 41], [17, 25, 38, 30]],
  u: [[42, 49, 53, 46], [43, 44, 52, 51], [45, 47, 50, 48]],
  r: [[2, 18, 49, 33], [7, 39, 44, 12], [15, 28, 36, 23]],
  d: [[0, 4, 11, 7], [1, 9, 10, 2], [3, 6, 8, 5]],
  f: [[0, 33, 43, 14], [1, 12, 42, 35], [13, 21, 34, 22]],
};

const ROT_Y_CYCLES = [
  [0, 4, 11, 7], [1, 9, 10, 2], [3, 6, 8, 5],
  [12, 14, 20, 18], [13, 17, 19, 15], [21, 25, 32, 28],
  [22, 30, 31, 23], [24, 27, 29, 26], [33, 35, 41, 39],
  [34, 38, 40, 36], [42, 46, 53, 49], [43, 51, 52, 44],
  [45, 48, 50, 47],
];

const ROT_Z_CYCLES = [
  [0, 14, 43, 33], [1, 35, 42, 12], [2, 4, 46, 44],
  [3, 25, 45, 23], [5, 17, 48, 36], [6, 38, 47, 15],
  [7, 9, 51, 49], [8, 30, 50, 28], [10, 20, 53, 39],
  [11, 41, 52, 18], [13, 22, 34, 21], [16, 27, 37, 26],
  [19, 32, 40, 31],
];

const MIRROR_CYCLES = [
  [0, 1], [2, 4], [5, 6], [7, 9], [10, 11], [12, 14], [15, 17],
  [18, 20], [21, 22], [23, 25], [26, 27], [28, 30], [31, 32],
  [33, 35], [36, 38], [39, 41], [42, 43], [44, 46], [47, 48],
  [49, 51], [52, 53],
];

// Build a 54-element destination array where bit `src` moves to `destOf[src]`.
function cyclesToDestMap(cycles) {
  const destOf = new Int8Array(NUM_BONDS);
  for (let i = 0; i < NUM_BONDS; i++) {
    destOf[i] = i;
  }
  for (const cycle of cycles) {
    if (cycle.length < 2) continue;
    destOf[cycle[0]] = cycle[cycle.length - 1];
    for (let i = 0; i < cycle.length - 1; i++) {
      destOf[cycle[i + 1]] = cycle[i];
    }
  }
  return destOf;
}

function composeDestMaps(first, second) {
  const out = new Int8Array(NUM_BONDS);
  for (let i = 0; i < NUM_BONDS; i++) {
    out[i] = second[first[i]];
  }
  return out;
}

function invertDestMap(destOf) {
  const inv = new Int8Array(NUM_BONDS);
  for (let i = 0; i < NUM_BONDS; i++) {
    inv[destOf[i]] = i;
  }
  return inv;
}

// Compile a 54-bit permutation into 6 x 9-bit lookup tables (3 for lo, 3 for hi).
function compilePermLUT(destOf) {
  const loTables = [];
  const hiTables = [];

  for (let chunk = 0; chunk < 6; chunk++) {
    const base = chunk * 9;
    const bitLo = new Uint32Array(9);
    const bitHi = new Uint32Array(9);
    for (let j = 0; j < 9; j++) {
      const dst = destOf[base + j];
      if (dst < 27) {
        bitLo[j] = 1 << dst;
      } else {
        bitHi[j] = 1 << (dst - 27);
      }
    }

    const loT = new Uint32Array(512);
    const hiT = new Uint32Array(512);
    for (let v = 1; v < 512; v++) {
      const lsb = v & -v;
      const bitIdx = 31 - Math.clz32(lsb);
      const prev = v ^ lsb;
      loT[v] = loT[prev] | bitLo[bitIdx];
      hiT[v] = hiT[prev] | bitHi[bitIdx];
    }
    loTables.push(loT);
    hiTables.push(hiT);
  }

  return {
    lo0: loTables[0], lo1: loTables[1], lo2: loTables[2],
    lo3: loTables[3], lo4: loTables[4], lo5: loTables[5],
    hi0: hiTables[0], hi1: hiTables[1], hi2: hiTables[2],
    hi3: hiTables[3], hi4: hiTables[4], hi5: hiTables[5],
  };
}

// Reusable scratch output to avoid allocating [lo, hi] tuples in hot loops.
let _outLo = 0;
let _outHi = 0;

function applyLUT(lo, hi, lut) {
  const c0 = lo & CHUNK_MASK;
  const c1 = (lo >>> 9) & CHUNK_MASK;
  const c2 = (lo >>> 18) & CHUNK_MASK;
  const c3 = hi & CHUNK_MASK;
  const c4 = (hi >>> 9) & CHUNK_MASK;
  const c5 = (hi >>> 18) & CHUNK_MASK;
  _outLo = lut.lo0[c0] | lut.lo1[c1] | lut.lo2[c2] | lut.lo3[c3] | lut.lo4[c4] | lut.lo5[c5];
  _outHi = lut.hi0[c0] | lut.hi1[c1] | lut.hi2[c2] | lut.hi3[c3] | lut.hi4[c4] | lut.hi5[c5];
}

function applyLUTBigInt(cube, lut) {
  const lo = Number(cube & LO_MASK_BIG);
  const hi = Number(cube >> 27n);
  applyLUT(lo, hi, lut);
  return joinCube(_outLo, _outHi);
}

// Precompile forward, backward (inverse), and double turn LUTs for every face.
const TURN_LUTS = {};
for (const face of FACES) {
  const fwdMap = cyclesToDestMap(TURN_CYCLES[face]);
  const dblMap = composeDestMaps(fwdMap, fwdMap);
  const bwdMap = invertDestMap(fwdMap);
  TURN_LUTS[face] = {
    fwd: compilePermLUT(fwdMap),
    dbl: compilePermLUT(dblMap),
    bwd: compilePermLUT(bwdMap),
  };
}

const ROT_Y_MAP = cyclesToDestMap(ROT_Y_CYCLES);
const ROT_Z_MAP = cyclesToDestMap(ROT_Z_CYCLES);
const MIRROR_MAP = cyclesToDestMap(MIRROR_CYCLES);

const ROT_Y_LUT = compilePermLUT(ROT_Y_MAP);
const ROT_Z_LUT = compilePermLUT(ROT_Z_MAP);
const ROT_Y2_LUT = compilePermLUT(composeDestMaps(ROT_Y_MAP, ROT_Y_MAP));
const ROT_Z2_LUT = compilePermLUT(composeDestMaps(ROT_Z_MAP, ROT_Z_MAP));
const MIRROR_LUT = compilePermLUT(MIRROR_MAP);

export function canDoTurn(cube, face) {
  const halves = BLOCKER_HALVES[face];
  if (!halves) {
    throw new Error(`Unexpected face id: ${face}`);
  }
  const lo = Number(cube & LO_MASK_BIG);
  const hi = Number(cube >> 27n);
  return ((lo & halves[0]) | (hi & halves[1])) === 0;
}

// Perform a turn on a cube bitset. `direction` is 'fwd' (90°), 'bwd' (-90°), or 'dbl' (180°).
export function doTurn(cube, face, direction = 'fwd') {
  const faceLuts = TURN_LUTS[face];
  if (!faceLuts || !faceLuts[direction]) {
    throw new Error(`Unexpected turn: ${face} (${direction})`);
  }
  return applyLUTBigInt(cube, faceLuts[direction]);
}

export function rotY(cube) {
  return applyLUTBigInt(cube, ROT_Y_LUT);
}

export function rotZ(cube) {
  return applyLUTBigInt(cube, ROT_Z_LUT);
}

export function mirror(cube) {
  return applyLUTBigInt(cube, MIRROR_LUT);
}

// Traverse the 6-element orbit generated by alternating Y and Z:
// {I, Y, YZ, YZY, YZYZ, YZYZY} (since (YZ)^3 = I).
function minOverCorner(lo, hi, minLo, minHi) {
  if (hi < minHi || (hi === minHi && lo < minLo)) {
    minLo = lo;
    minHi = hi;
  }
  let curLo = lo;
  let curHi = hi;
  for (let i = 0; i < 3; i++) {
    applyLUT(curLo, curHi, ROT_Y_LUT);
    curLo = _outLo;
    curHi = _outHi;
    if (curHi < minHi || (curHi === minHi && curLo < minLo)) {
      minLo = curLo;
      minHi = curHi;
    }
    if (i < 2) {
      applyLUT(curLo, curHi, ROT_Z_LUT);
      curLo = _outLo;
      curHi = _outHi;
      if (curHi < minHi || (curHi === minHi && curLo < minLo)) {
        minLo = curLo;
        minHi = curHi;
      }
    }
  }
  _outLo = minLo;
  _outHi = minHi;
}

function minOver24(lo, hi, minLo, minHi) {
  // Base (I)
  minOverCorner(lo, hi, minLo, minHi);
  minLo = _outLo;
  minHi = _outHi;

  // Y2
  applyLUT(lo, hi, ROT_Y2_LUT);
  minOverCorner(_outLo, _outHi, minLo, minHi);
  minLo = _outLo;
  minHi = _outHi;

  // Z2
  applyLUT(lo, hi, ROT_Z2_LUT);
  const z2Lo = _outLo;
  const z2Hi = _outHi;
  minOverCorner(z2Lo, z2Hi, minLo, minHi);
  minLo = _outLo;
  minHi = _outHi;

  // Z2 then Y2
  applyLUT(z2Lo, z2Hi, ROT_Y2_LUT);
  minOverCorner(_outLo, _outHi, minLo, minHi);
}

// Returns the lexicographically smallest bitset across all 48 cube symmetries
// (24 proper rotations + 24 mirror reflections).
export function normalizeOrientation(cube) {
  const lo = Number(cube & LO_MASK_BIG);
  const hi = Number(cube >> 27n);

  minOver24(lo, hi, lo, hi);
  const minLo = _outLo;
  const minHi = _outHi;

  applyLUT(lo, hi, MIRROR_LUT);
  minOver24(_outLo, _outHi, minLo, minHi);
  return joinCube(_outLo, _outHi);
}

// Collect all distinct orientations (up to 48) of `cube` into a Set.
export function allOrientations(cube) {
  const result = new Set();

  function addCorner(lo, hi) {
    result.add(joinCube(lo, hi));
    let curLo = lo;
    let curHi = hi;
    for (let i = 0; i < 3; i++) {
      applyLUT(curLo, curHi, ROT_Y_LUT);
      curLo = _outLo;
      curHi = _outHi;
      result.add(joinCube(curLo, curHi));
      if (i < 2) {
        applyLUT(curLo, curHi, ROT_Z_LUT);
        curLo = _outLo;
        curHi = _outHi;
        result.add(joinCube(curLo, curHi));
      }
    }
  }

  function add24(lo, hi) {
    addCorner(lo, hi);
    applyLUT(lo, hi, ROT_Y2_LUT);
    addCorner(_outLo, _outHi);
    applyLUT(lo, hi, ROT_Z2_LUT);
    const z2Lo = _outLo;
    const z2Hi = _outHi;
    addCorner(z2Lo, z2Hi);
    applyLUT(z2Lo, z2Hi, ROT_Y2_LUT);
    addCorner(_outLo, _outHi);
  }

  const lo = Number(cube & LO_MASK_BIG);
  const hi = Number(cube >> 27n);
  add24(lo, hi);
  applyLUT(lo, hi, MIRROR_LUT);
  add24(_outLo, _outHi);
  return result;
}

export function formatCubeHex(cube) {
  return '0x' + cube.toString(16);
}

export function studioUrl(cube) {
  const params = new URLSearchParams();
  params.set('tab', 'guide');
  params.set('s', formatCubeHex(cube));
  return `https://joshmermelstein.com/bandaged-cube-studio/#${params.toString()}`;
}

export const NAMED_CUBES = new Map([
  ["rubik's", 0x0n],
  ['clock', 0x20n],
  ['stripe', 0x400n],
  ['bar', 0x60n],
  ['edge', 0xc00n],
  ['slice', 0x4018020n],
  ['quad', 0x5a0n],
  ['bridge', 0x461n],
  ['stalactites', 0x10000000c08n],
  ['lioh', 0x10000000000461n],
  ['bell', 0x8b4004000n],
  ['morse', 0x29a00000400n],
  ['c-block', 0xb5a00000n],
  ['plate', 0x5adn],
  ['2-3-4', 0x2020010002dn],
  ['loop', 0x180600c03n],
  ['equator', 0x300c0000000c03n],
  ['aurumq', 0x1fc600000n],
  ['grandstand', 0x18c000fe0n],
  ['diamond', 0x8000802e3401n],
  ['pendulum', 0x18000842e0421n],
  ['rayray', 0x1fc203001n],
  ['fortress', 0x3fe00000421n],
  ['fuse', 0xb40d85a0n],
  ['3-slices', 0x842db421n],
  ['aggressor', 0x3fe0000041cn],
  ['roux', 0x100586802c3421n],
  ['1x3x3', 0x318c018c600c63n],
  ['stonehenge', 0x88000b42fb5a1n],
  ['alcatraz', 0x108400f43f87a1n],
]);

export const STARTER_IDS = Object.freeze([
  '0x108BF0846005A1',
  '0x80200084',
  '0x100400C7AC043D',
  '0x182800008',
  '0xc63',
  '0x30000000040203',
  '0x8000802005A0',
]);

export function randomStarterId() {
  return STARTER_IDS[Math.floor(Math.random() * STARTER_IDS.length)];
}

export function parseCubeInput(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { error: 'Please enter a bandaged cube ID (e.g. 0x108BF0846005A1) or name (e.g. stonehenge).' };
  }

  // Normalize curly apostrophes so both "rubik's" and "rubik’s" match.
  const normalizedName = trimmed.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  let id;
  let displayInput = trimmed;

  if (NAMED_CUBES.has(normalizedName)) {
    id = NAMED_CUBES.get(normalizedName);
    displayInput = normalizedName;
  } else {
    try {
      id = BigInt(trimmed);
    } catch {
      return {
        error: `Could not parse "${trimmed}". Use a hex/decimal integer (like 0x108BF0846005A1) or a named cube.`,
      };
    }
  }

  if (id < 0n || id > MAX_CUBE_ID) {
    return { error: 'Cube ID must be between 0 and (2^54) - 1 (0x3fffffffffffff).' };
  }

  return { id, displayInput };
}
