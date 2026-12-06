# Deterministic two-phase Rubik's Cube solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jembot21/rubik-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jembot21/rubik-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

**Competition** Build the best Rubik's Cube solver, 6 December 2026  
**Runtime** Node 22 with the standard library  
**License** MIT

The entry reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt`. It replays each candidate in the original cube
orientation before keeping it.

The solver builds its pruning tables at startup and assembles its integer
WebAssembly kernel from the source in `main.ts`. The phase-one table uses 16
spatial symmetries, including reflections, and covers three axis views. A
breadth-first search through distance nine and a reverse scan distinguish
distance ten from the remaining states, which have a lower bound of 11.
An exact corner bound and four paired phase-two bounds supplement that table.

The initial search tries all six axis and inverse views. The improvement
scheduler visits the longest answers first. Its searches resume across
deterministic slices and share a budget of 430,000,000 attempted edges.
The program uses only fixed work counts to make search decisions. On alternating rounds, 19-move answers
get a dedicated probe for 18 moves.

## Local verification

The kit scorer ran on Node 22.23.5. Cold solver runs used one CPU and a
scratch-only filesystem adapter for local test inputs and outputs.

Practice scored **781,649**. The move counts for i001 through
i010 were **19, 18, 18, 19, 18, 15, 18, 18, 18, 16**. The two practice runs took 44.678
and 44.590 seconds and produced byte-identical solution files.

| Fresh set | Score | Wall seconds | Solved |
| --- | ---: | ---: | ---: |
| 1 | 815,001 | 46.132 | 10/10 |
| 2 | 840,122 | 45.473 | 10/10 |
| 3 | 806,294 | 49.060 | 10/10 |
| 4 | 806,643 | 44.072 | 10/10 |
| 5 | 815,788 | 47.988 | 10/10 |

The fresh mean was **816,769.6** and the slowest run took **49.060 s**.
The verification report with seeds and output SHA-256 hashes is at
`/tmp/rubik-solver-dev/v5/verification.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=8vr38xr3&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
