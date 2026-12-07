[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zziayindu/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zziayindu/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver — make.fun 6 December 2026

A from-scratch solver for the [make.fun Build the best Rubik's Cube solver, 6 December 2026 bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) ($150 prize pool).

One program (`main.ts`, Node 22, no dependencies) solves all 10 cubes of a set
in a single run: it reads `/input/<id>/cube.txt` (a 54-letter facelet string)
and writes `/output/<id>/solution.txt` (a space-separated move string in the
half-turn metric).

## How it works

Kociemba's two-phase algorithm, implemented from scratch:

- **Cubie model** — corners and edges with orientations, face turns derived
  from the cube's geometry.
- **Coordinates** — corner twist (3^7), edge flip (2^11), and permutation
  coordinates for the slice edges, the URF–DLF corners, and the two
  three-edge groups that merge into the phase-2 edge coordinate.
- **Pruning tables built by breadth-first search** — slice×twist,
  slice×flip, the joint twist×flip table, and two phase-2 tables over
  (coordinate, within-slice permutation, corner parity).
- **Search** — iterative deepening on the phase-1 depth, then phase 2 inside
  the subgroup. The search keeps the shortest solution found, finishes the
  phase-1 level it is on once a solution of 19 moves or fewer appears, and
  budgets everything by a fixed count of visited nodes — never by the wall
  clock — so two runs write identical bytes.

## Practice-set result (kit scorer, new practice set)

- **Score 661,694 / 1,000,000** (10/10 solved; house baseline 585,405)
- Per-instance points: i001 712, i002 592, i003 650, i004 592, i005 767,
  i006 592, i007 664, i008 698, i009 698, i010 650
- Local wall time about 9 seconds for the whole set of 10 (table build
  included), well inside the 60-second budget; two runs produce
  byte-identical output.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is the whole entry: it builds its tables at start-up and needs
nothing but Node 22.
