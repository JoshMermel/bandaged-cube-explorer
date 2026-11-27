#![warn(clippy::all, clippy::pedantic)]
// Run with `cargo clippy --all-targets -- -D warnings`.
#![deny(missing_docs)]
//! Utilities for analyzing the diameter, radius, antipodes, and centers of
//! bandaged 3x3x3 Rubik's cube state-space graphs.

use std::collections::{HashMap, HashSet, VecDeque};
use std::env;
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::LazyLock;
use std::thread;

/// Total number of internal bond bits in Andreas Nortman's 3x3x3 encoding.
const NUM_BONDS: usize = 54;

/// Maximum valid 54-bit bandaged cube signature (`(1 << 54) - 1`).
const MAX_CUBE_ID: u64 = (1u64 << NUM_BONDS) - 1;

/// All six faces of a Rubik's cube.
#[derive(Clone, Copy, Debug, PartialOrd, Ord, Eq, PartialEq, Hash)]
#[repr(usize)]
enum Face {
    U = 0,
    R = 1,
    F = 2,
    D = 3,
    L = 4,
    B = 5,
}

/// Ordered array of all six faces.
const FACES: [Face; 6] = [Face::U, Face::R, Face::F, Face::D, Face::L, Face::B];

/// All ways a single face can turn.
#[derive(Clone, Copy, Debug, Hash, Eq, PartialEq)]
#[repr(usize)]
enum TurnType {
    Forward = 0,
    Backward = 1,
    Double = 2,
}

/// Turn metric used to measure shortest-path distances.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Metric {
    /// Quarter-turn metric (90° clockwise and counter-clockwise turns).
    Quarter,
    /// Half-turn metric (90° CW, 90° CCW, and 180° double turns).
    Half,
}

impl Metric {
    /// Returns the turn types that count as 1 move under this metric.
    const fn turns(self) -> &'static [TurnType] {
        match self {
            Self::Quarter => &[TurnType::Forward, TurnType::Backward],
            Self::Half => &[TurnType::Forward, TurnType::Backward, TurnType::Double],
        }
    }
}

/// Whole-cube symmetry generators.
#[derive(Clone, Copy, Debug, Hash, Eq, PartialEq)]
#[repr(usize)]
enum Orientation {
    Y = 0,
    Z = 1,
    Mirror = 2,
}

/// Takes a slice of bit offsets and encodes them into a `u64` bitset.
const fn make_bitset(indices: &[u8]) -> u64 {
    let mut ret = 0u64;
    let mut i = 0;
    while i < indices.len() {
        ret |= 1u64 << indices[i];
        i += 1;
    }
    ret
}

/// Bitmasks of bonds that block each face from turning (indexed by `Face as usize`).
const BLOCKERS: [u64; 6] = [
    make_bitset(&[33, 34, 35, 36, 37, 38, 39, 40, 41]), // U
    make_bitset(&[0, 5, 10, 21, 26, 31, 42, 47, 52]),   // R
    make_bitset(&[2, 3, 4, 23, 24, 25, 44, 45, 46]),    // F
    make_bitset(&[12, 13, 14, 15, 16, 17, 18, 19, 20]), // D
    make_bitset(&[1, 6, 11, 22, 27, 32, 43, 48, 53]),   // L
    make_bitset(&[7, 8, 9, 28, 29, 30, 49, 50, 51]),    // B
];

/// Forward quarter-turn cycles for each face (indexed by `Face as usize`).
/// Convention: for `[a, b, c, d]`, bit `b -> a`, `c -> b`, `d -> c`, `a -> d`.
const FORWARD_TURN_CYCLES: [&[&[u8]]; 6] = [
    &[&[42, 49, 53, 46], &[43, 44, 52, 51], &[45, 47, 50, 48]], // U
    &[&[2, 18, 49, 33], &[7, 39, 44, 12], &[15, 28, 36, 23]],   // R
    &[&[0, 33, 43, 14], &[1, 12, 42, 35], &[13, 21, 34, 22]],   // F
    &[&[0, 4, 11, 7], &[1, 9, 10, 2], &[3, 6, 8, 5]],           // D
    &[&[4, 35, 51, 20], &[9, 14, 46, 41], &[17, 25, 38, 30]],   // L
    &[&[10, 20, 53, 39], &[11, 41, 52, 18], &[19, 32, 40, 31]], // B
];

/// Whole-cube orientation cycles (Y rotation, Z rotation, L<->R mirror).
const ORIENTATION_CYCLES: [&[&[u8]]; 3] = [
    &[
        &[0, 4, 11, 7],
        &[1, 9, 10, 2],
        &[3, 6, 8, 5],
        &[12, 14, 20, 18],
        &[13, 17, 19, 15],
        &[21, 25, 32, 28],
        &[22, 30, 31, 23],
        &[24, 27, 29, 26],
        &[33, 35, 41, 39],
        &[34, 38, 40, 36],
        &[42, 46, 53, 49],
        &[43, 51, 52, 44],
        &[45, 48, 50, 47],
    ],
    &[
        &[0, 14, 43, 33],
        &[1, 35, 42, 12],
        &[2, 4, 46, 44],
        &[3, 25, 45, 23],
        &[5, 17, 48, 36],
        &[6, 38, 47, 15],
        &[7, 9, 51, 49],
        &[8, 30, 50, 28],
        &[10, 20, 53, 39],
        &[11, 41, 52, 18],
        &[13, 22, 34, 21],
        &[16, 27, 37, 26],
        &[19, 32, 40, 31],
    ],
    &[
        &[0, 1],
        &[2, 4],
        &[5, 6],
        &[7, 9],
        &[10, 11],
        &[12, 14],
        &[15, 17],
        &[18, 20],
        &[21, 22],
        &[23, 25],
        &[26, 27],
        &[28, 30],
        &[31, 32],
        &[33, 35],
        &[36, 38],
        &[39, 41],
        &[42, 43],
        &[44, 46],
        &[47, 48],
        &[49, 51],
        &[52, 53],
    ],
];

/// Precompiled 6 x 9-bit lookup table for applying any 54-bit permutation in 6 lookups.
struct PermLut {
    chunks: Box<[[u64; 512]]>,
}

impl PermLut {
    /// Builds a lookup table from a 54-element destination map (`src -> dest[src]`).
    fn from_dest_map(dest: [u8; NUM_BONDS]) -> Self {
        let mut chunks = vec![[0u64; 512]; 6].into_boxed_slice();
        for (chunk_idx, table) in chunks.iter_mut().enumerate() {
            let base = chunk_idx * 9;
            let mut single_bit = [0u64; 9];
            for (j, slot) in single_bit.iter_mut().enumerate() {
                *slot = 1u64 << dest[base + j];
            }
            for v in 1usize..512 {
                let bit = v.trailing_zeros() as usize;
                table[v] = table[v & (v - 1)] | single_bit[bit];
            }
        }
        Self { chunks }
    }

    /// Applies this bit permutation to a 54-bit cube signature.
    #[inline]
    fn apply(&self, cube: u64) -> u64 {
        let c0 = (cube & 0x1ff) as usize;
        let c1 = ((cube >> 9) & 0x1ff) as usize;
        let c2 = ((cube >> 18) & 0x1ff) as usize;
        let c3 = ((cube >> 27) & 0x1ff) as usize;
        let c4 = ((cube >> 36) & 0x1ff) as usize;
        let c5 = ((cube >> 45) & 0x1ff) as usize;
        self.chunks[0][c0]
            | self.chunks[1][c1]
            | self.chunks[2][c2]
            | self.chunks[3][c3]
            | self.chunks[4][c4]
            | self.chunks[5][c5]
    }
}

/// Converts cycle notation into a 54-element destination map (`src -> dst`).
fn cycles_to_dest_map(cycles: &[&[u8]]) -> [u8; NUM_BONDS] {
    let mut dest = [0u8; NUM_BONDS];
    for (i, slot) in dest.iter_mut().enumerate() {
        *slot = u8::try_from(i).expect("bond index fits in u8");
    }
    for &cycle in cycles {
        if cycle.len() < 2 {
            continue;
        }
        dest[usize::from(cycle[0])] = cycle[cycle.len() - 1];
        for pair in cycle.windows(2) {
            dest[usize::from(pair[1])] = pair[0];
        }
    }
    dest
}

/// Composes two 54-element destination maps (`first`, then `second`).
fn compose_dest_maps(first: [u8; NUM_BONDS], second: [u8; NUM_BONDS]) -> [u8; NUM_BONDS] {
    let mut out = [0u8; NUM_BONDS];
    for i in 0..NUM_BONDS {
        out[i] = second[usize::from(first[i])];
    }
    out
}

/// Inverts a 54-element destination map.
fn invert_dest_map(dest: [u8; NUM_BONDS]) -> [u8; NUM_BONDS] {
    let mut inv = [0u8; NUM_BONDS];
    for (i, &dst) in dest.iter().enumerate() {
        inv[usize::from(dst)] = u8::try_from(i).expect("bond index fits in u8");
    }
    inv
}

/// Precompiled lookup tables for all 18 face turns and cube symmetries.
struct Tables {
    turns: [[PermLut; 3]; 6],
    rot_y: PermLut,
    rot_z: PermLut,
    rot_y2: PermLut,
    rot_z2: PermLut,
    mirror: PermLut,
}

static TABLES: LazyLock<Tables> = LazyLock::new(|| {
    let turns = std::array::from_fn(|face_idx| {
        let fwd = cycles_to_dest_map(FORWARD_TURN_CYCLES[face_idx]);
        let bwd = invert_dest_map(fwd);
        let dbl = compose_dest_maps(fwd, fwd);
        [
            PermLut::from_dest_map(fwd),
            PermLut::from_dest_map(bwd),
            PermLut::from_dest_map(dbl),
        ]
    });

    let y_map = cycles_to_dest_map(ORIENTATION_CYCLES[Orientation::Y as usize]);
    let z_map = cycles_to_dest_map(ORIENTATION_CYCLES[Orientation::Z as usize]);
    let mirror_map = cycles_to_dest_map(ORIENTATION_CYCLES[Orientation::Mirror as usize]);

    Tables {
        turns,
        rot_y: PermLut::from_dest_map(y_map),
        rot_z: PermLut::from_dest_map(z_map),
        rot_y2: PermLut::from_dest_map(compose_dest_maps(y_map, y_map)),
        rot_z2: PermLut::from_dest_map(compose_dest_maps(z_map, z_map)),
        mirror: PermLut::from_dest_map(mirror_map),
    }
});

/// Returns whether `face` is unblocked and free to turn on `cube`.
#[inline]
const fn can_turn_face(cube: u64, face: Face) -> bool {
    cube & BLOCKERS[face as usize] == 0
}

/// Returns the bitset after turning `face` by `turn_type`.
/// Caller must verify `can_turn_face(cube, face)` first.
#[inline]
fn do_turn(cube: u64, face: Face, turn_type: TurnType) -> u64 {
    TABLES.turns[face as usize][turn_type as usize].apply(cube)
}

/// Returns the bitset after applying a whole-cube orientation generator.
#[inline]
fn do_orientation(cube: u64, orientation: Orientation) -> u64 {
    match orientation {
        Orientation::Y => TABLES.rot_y.apply(cube),
        Orientation::Z => TABLES.rot_z.apply(cube),
        Orientation::Mirror => TABLES.mirror.apply(cube),
    }
}

/// Checks the 6-element orbit `{I, Y, YZ, YZY, YZYZ, YZYZY}` since `(YZ)^3 = I`.
#[inline]
fn min_over_corner(mut cube: u64, mut best: u64) -> u64 {
    best = best.min(cube);
    for i in 0..3 {
        cube = do_orientation(cube, Orientation::Y);
        best = best.min(cube);
        if i < 2 {
            cube = do_orientation(cube, Orientation::Z);
            best = best.min(cube);
        }
    }
    best
}

/// Checks all 24 proper rotational orientations of `cube`.
#[inline]
fn min_over_24(cube: u64, mut best: u64) -> u64 {
    best = min_over_corner(cube, best);
    best = min_over_corner(TABLES.rot_y2.apply(cube), best);
    let z2 = TABLES.rot_z2.apply(cube);
    best = min_over_corner(z2, best);
    min_over_corner(TABLES.rot_y2.apply(z2), best)
}

/// Returns the smallest bitset across all 48 cube symmetries (rotations + mirrors).
fn normalize_orientation(cube: u64) -> u64 {
    let best = min_over_24(cube, cube);
    min_over_24(do_orientation(cube, Orientation::Mirror), best)
}

/// Queue entry during breadth-first search.
struct BfsNode {
    cube: u64,
    depth: u16,
    last_face: Option<Face>,
}

/// Returns true if turning `face` right after `last_face` is redundant under `metric`.
const fn is_wasteful(
    face: Face,
    last_face: Option<Face>,
    metric: Metric,
    ignore_orientation: bool,
) -> bool {
    if ignore_orientation {
        return false;
    }
    matches!((metric, last_face), (Metric::Half, Some(prev)) if prev as usize == face as usize)
}

/// Computes shortest-path distances from `initial` to every reachable configuration.
fn breadth_first_search(
    initial: u64,
    metric: Metric,
    ignore_orientation: bool,
) -> HashMap<u64, u16> {
    let start = if ignore_orientation {
        normalize_orientation(initial)
    } else {
        initial
    };
    let mut seen_nodes = HashMap::from([(start, 0u16)]);
    let mut queue = VecDeque::from([BfsNode {
        cube: start,
        depth: 0,
        last_face: None,
    }]);

    while let Some(BfsNode {
        cube,
        depth,
        last_face,
    }) = queue.pop_front()
    {
        for face in FACES {
            if !can_turn_face(cube, face)
                || is_wasteful(face, last_face, metric, ignore_orientation)
            {
                continue;
            }
            for &turn_type in metric.turns() {
                let raw = do_turn(cube, face, turn_type);
                let turned = if ignore_orientation {
                    normalize_orientation(raw)
                } else {
                    raw
                };
                seen_nodes.entry(turned).or_insert_with(|| {
                    queue.push_back(BfsNode {
                        cube: turned,
                        depth: depth + 1,
                        last_face: Some(face),
                    });
                    depth + 1
                });
            }
        }
    }

    seen_nodes
}

/// Aggregated diameter, radius, antipodes, and center for a cube's state graph.
#[derive(Clone, Debug, Eq, PartialEq)]
struct Analysis {
    cube: u64,
    graph_size: usize,
    diameter: u16,
    max_start: u64,
    max_end: u64,
    radius: u16,
    center: u64,
}

#[derive(Clone, Copy, Debug)]
struct EccentricityStats {
    max_dist: u16,
    max_start: u64,
    max_end: u64,
    radius: u16,
    center: u64,
}

impl EccentricityStats {
    fn from_bfs(start: u64, dist_map: &HashMap<u64, u16>) -> Self {
        let (&dest, &length) = dist_map
            .iter()
            .max_by_key(|&(&state, &dist)| (dist, std::cmp::Reverse(state)))
            .expect("BFS map always contains at least the starting state");
        Self {
            max_dist: length,
            max_start: start,
            max_end: dest,
            radius: length,
            center: start,
        }
    }

    fn merge(self, other: Self) -> Self {
        let (max_dist, max_start, max_end) = if other.max_dist > self.max_dist {
            (other.max_dist, other.max_start, other.max_end)
        } else {
            (self.max_dist, self.max_start, self.max_end)
        };
        let (radius, center) = if other.radius < self.radius {
            (other.radius, other.center)
        } else {
            (self.radius, self.center)
        };
        Self {
            max_dist,
            max_start,
            max_end,
            radius,
            center,
        }
    }
}

/// Analyzes a cube's state graph and computes its size, diameter, antipodes, radius, and center.
fn analyze(cube: u64, metric: Metric, ignore_orientation: bool) -> Analysis {
    // Initial exploration to find all reachable configurations.
    let graph = breadth_first_search(cube, Metric::Half, ignore_orientation);
    let graph_size = graph.len();

    // Deduplicate configurations that are rotations/mirrors of one another.
    let canonical_states: Vec<u64> = if ignore_orientation {
        graph.keys().copied().collect()
    } else {
        let mut seen_canon = HashSet::with_capacity(graph.len());
        let mut reps = Vec::new();
        for &state in graph.keys() {
            if seen_canon.insert(normalize_orientation(state)) {
                reps.push(state);
            }
        }
        reps
    };

    // Run all-pairs BFS in parallel across available CPU cores using work-stealing.
    let workers = thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .unwrap_or(1)
        .min(canonical_states.len().max(1));
    let next_idx = AtomicUsize::new(0);

    let combined = thread::scope(|scope| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                let states = &canonical_states;
                let counter = &next_idx;
                scope.spawn(move || {
                    let mut local: Option<EccentricityStats> = None;
                    loop {
                        let idx = counter.fetch_add(1, Ordering::Relaxed);
                        if idx >= states.len() {
                            break;
                        }
                        let start = states[idx];
                        let dist_map = breadth_first_search(start, metric, ignore_orientation);
                        let ecc = EccentricityStats::from_bfs(start, &dist_map);
                        local = Some(match local {
                            Some(acc) => acc.merge(ecc),
                            None => ecc,
                        });
                    }
                    local
                })
            })
            .collect();

        handles
            .into_iter()
            .filter_map(|h| h.join().expect("worker thread panicked"))
            .reduce(EccentricityStats::merge)
            .expect("graph always contains at least one state")
    });

    Analysis {
        cube,
        graph_size,
        diameter: combined.max_dist,
        max_start: combined.max_start,
        max_end: combined.max_end,
        radius: combined.radius,
        center: combined.center,
    }
}

/// Parses a cube signature from a hex (`0x...`) or decimal CLI string.
fn parse_cube_id(raw: &str) -> Result<u64, String> {
    let trimmed = raw.trim();
    let parsed = if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        u64::from_str_radix(hex, 16)
    } else {
        trimmed.parse::<u64>()
    }
    .map_err(|_| format!("Invalid cube ID '{trimmed}' (expected hex like 0x108BF0846005A1 or decimal)"))?;

    if parsed > MAX_CUBE_ID {
        return Err(format!(
            "Cube ID 0x{parsed:x} exceeds maximum 54-bit value 0x{MAX_CUBE_ID:x}"
        ));
    }
    Ok(parsed)
}

const DEFAULT_CUBES: [u64; 5] = [
    0x8401_8C20_0860,
    0x10_8400_8020_07BD,
    0x2_3000_8080_002D,
    0x10_0580_842D_8421,
    0x1_0801_88C0_9C46,
];

fn main() -> ExitCode {
    let mut metric = Metric::Half;
    let mut ignore_orientation = false;
    let mut cubes = Vec::new();

    for arg in env::args().skip(1) {
        match arg.as_str() {
            "--qtm" => metric = Metric::Quarter,
            "--htm" => metric = Metric::Half,
            "--ignore-orientation" => ignore_orientation = true,
            "-h" | "--help" => {
                println!(
                    "Usage: bandaged_cube_rs [--htm | --qtm] [--ignore-orientation] [CUBE_ID ...]"
                );
                println!("  CUBE_ID: 54-bit bandaged cube signature in hex (0x...) or decimal.");
                println!("  If omitted, analyzes a default showcase set of 5 puzzles.");
                return ExitCode::SUCCESS;
            }
            _ => match parse_cube_id(&arg) {
                Ok(id) => cubes.push(id),
                Err(err) => {
                    eprintln!("Error: {err}");
                    return ExitCode::FAILURE;
                }
            },
        }
    }

    if cubes.is_empty() {
        cubes.extend_from_slice(&DEFAULT_CUBES);
    }

    for cube in cubes {
        let res = analyze(cube, metric, ignore_orientation);
        println!(
            "0x{:x} ({} states) :: 0x{:x} to 0x{:x} in {}. center 0x{:x} with radius {}",
            res.cube,
            res.graph_size,
            res.max_start,
            res.max_end,
            res.diameter,
            res.center,
            res.radius,
        );
    }

    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_make_bitset() {
        assert_eq!(1, make_bitset(&[0]));
        assert_eq!(8, make_bitset(&[3]));
        assert_eq!(9, make_bitset(&[0, 3]));
    }

    #[test]
    fn test_can_turn_face() {
        assert!(can_turn_face(1, Face::U));
        assert!(!can_turn_face(1, Face::R));
    }

    #[test]
    fn test_do_turn() {
        assert_eq!(0x20, do_turn(0x8, Face::D, TurnType::Forward));
        assert_eq!(0x40, do_turn(0x8, Face::D, TurnType::Backward));
        assert_eq!(0x100, do_turn(0x8, Face::D, TurnType::Double));
    }

    #[test]
    fn test_do_turn_invariants() {
        let samples = [0u64, MAX_CUBE_ID, 0x10_8BF0_8460_05A1, 0x2A_AAAA_AAAA_AAAA];
        for cube in samples {
            for face in FACES {
                let f1 = do_turn(cube, face, TurnType::Forward);
                let f2 = do_turn(f1, face, TurnType::Forward);
                let f3 = do_turn(f2, face, TurnType::Forward);
                let f4 = do_turn(f3, face, TurnType::Forward);
                assert_eq!(cube, f4);
                assert_eq!(f2, do_turn(cube, face, TurnType::Double));
                assert_eq!(f3, do_turn(cube, face, TurnType::Backward));
            }
        }
    }

    #[test]
    fn test_do_orientation() {
        assert_eq!(0x8, do_orientation(0x8, Orientation::Mirror));
        assert_eq!(0x20, do_orientation(0x40, Orientation::Mirror));
        assert_eq!(0x20, do_orientation(0x8, Orientation::Y));
        assert_eq!(0x80_0000, do_orientation(0x8, Orientation::Z));
    }

    #[test]
    fn test_normalize_orientation() {
        assert_eq!(0x23, normalize_orientation(0x8c));
        let asymmetric = make_bitset(&[0, 2, 12, 33, 53]);
        let canon = normalize_orientation(asymmetric);
        assert_eq!(canon, normalize_orientation(do_orientation(asymmetric, Orientation::Y)));
        assert_eq!(canon, normalize_orientation(do_orientation(asymmetric, Orientation::Z)));
        assert_eq!(canon, normalize_orientation(do_orientation(asymmetric, Orientation::Mirror)));
    }

    #[test]
    fn test_breadth_first_search() {
        assert_eq!(1, *breadth_first_search(0x8, Metric::Half, false).values().max().unwrap());
        assert_eq!(2, *breadth_first_search(0x8, Metric::Quarter, false).values().max().unwrap());
    }

    #[test]
    fn test_analyze_single_state_graph() {
        let res = analyze(0xB5AD_B5AD, Metric::Half, false);
        assert_eq!(res.graph_size, 1);
        assert_eq!(res.diameter, 0);
        assert_eq!(res.radius, 0);
        assert_eq!(res.max_start, 0xB5AD_B5AD);
        assert_eq!(res.max_end, 0xB5AD_B5AD);
        assert_eq!(res.center, 0xB5AD_B5AD);
    }

    #[test]
    fn test_analyze_small_graph() {
        let half_turn = analyze(0x10_8BF0_8460_05A1, Metric::Half, false);
        assert_eq!(half_turn.graph_size, 28);
        assert_eq!(half_turn.diameter, 7);
        assert_eq!(half_turn.radius, 4);

        let quarter_turn = analyze(0x10_8BF0_8460_05A1, Metric::Quarter, false);
        assert_eq!(quarter_turn.graph_size, 28);
        assert!(quarter_turn.diameter >= half_turn.diameter);
    }

    #[test]
    fn test_parse_cube_id() {
        assert_eq!(parse_cube_id("0x108BF0846005A1").unwrap(), 0x10_8BF0_8460_05A1);
        assert_eq!(parse_cube_id("32").unwrap(), 32);
        assert!(parse_cube_id("not-hex").is_err());
        assert!(parse_cube_id("0x40000000000000").is_err());
    }
}
