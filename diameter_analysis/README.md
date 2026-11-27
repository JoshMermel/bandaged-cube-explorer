# Diameter Analysis

Zero-dependency Rust CLI for computing the graph size, diameter, antipodes,
radius, and center of bandaged 3×3×3 Rubik's cube state-space graphs.

## Usage

Analyze the default showcase puzzles (in HTM):

```bash
cargo run --release
```

Analyze specific puzzle IDs (hex `0x...` or decimal), optionally with `--qtm`
or `--ignore-orientation`:

```bash
cargo run --release -- 0x108BF0846005A1
cargo run --release -- --qtm --ignore-orientation 0x88000B42FB5A1
```

## Testing & Linting

```bash
cargo test
cargo clippy --all-targets -- -D warnings
```

For more background, see https://joshmermelstein.com/bandaged-cube-diameter/
