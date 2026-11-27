# Bandaged Cube Explorer

An interactive D3.js tool for exploring the state-space graph of bandaged 3×3×3 Rubik's cubes, plus a zero-dependency Rust CLI ([`diameter_analysis/`](diameter_analysis/)) for computing graph diameter, radius, antipodes, and centers.

- **Live explorer:** https://joshmermelstein.com/bandaged-cube-explorer/
- **Looking to solve a bandaged cube?** Try the companion app, [**Bandaged Cube Studio**](https://joshmermelstein.com/bandaged-cube-studio/), for shortest-path cubeshape restoration and auto-synthesized stage-by-stage solving guides.

## Bandaging

Bandaging is a way of modifying a twisty puzzle to create a new challenge. Here
is a nice video about it that also sets up the idea of a graph of bandaged
states: https://www.youtube.com/watch?v=7ke6momBndU

## Prior Art

When I started this project, I quickly ran into
https://github.com/paulnasca/paul_cube_bandaged_graph/ . I'm especially thankful
to Paul for the csv he collected.

## Understanding the Bandaged Signatures

When I started this project I wanted it to be compatible with the existing
naming scheme for bandaged cubes that was used by others — but I had a hard time
finding documentation for it. The big idea is that there are
54 bonds (bits `0..53`) that could be present which bind together two adjacent
cubies (or a center to the core). We can store those 54 bits of information in a
bit-set and then use bitwise operations to quickly check or update the state of
the cube. But which bits go with which bonds?

<img src="./bitset_guide.png">

The bottom two images contain the same information but from different
perspectives. I found both useful while writing this program.

The second one shows what I call the "pin model". In this model, we imagine
shoving a pin through a sticker until it binds one cube to the one below it.
This is useful for checking if a face can be turned. A face is turnable when
none of the stickers on it have a pin in them.

The lowest image is what I call the "cuts model". In this model, we think of
every split between pieces on the cube as being able to be invalidated by a bond. When a
bond is present, the corresponding line segments go away. This model was handy
for drawing legends showing what a bandaged signature should look like.

## Running Locally & Testing

The web app uses zero-build ES modules — serve the repository root with any
static HTTP server:

```bash
python3 -m http.server 8000
```

Run the JavaScript unit tests (requires Node.js 20+):

```bash
node --test test/cube.test.mjs
```

Run the Rust diameter analyzer and its tests/lints (see [`diameter_analysis/README.md`](diameter_analysis/README.md)):

```bash
cd diameter_analysis
cargo test
cargo clippy --all-targets -- -D warnings
cargo run --release -- 0x108BF0846005A1
```
