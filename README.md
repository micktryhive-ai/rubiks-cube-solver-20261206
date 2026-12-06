# STAGE-ROTATE v1 — Rubik's Cube solver, rubiks-cube-solver-01-run-20261206

One program, `main.ts` (Node 22), answers 10 scrambled cubes in one run:
`/input/<id>/cube.txt` → `/output/<id>/solution.txt`. Safety-net entry: it
beats the house baseline decisively but does not reach the 838,982 leader.

## Approach

The house baseline (two-phase 1.0.0) stops at its **first** solution of at most
22 moves. This entry never accepts the first ≤22 solution. Per cube, in order:

1. Hunt a **≤19-move** solution (node budget 30,000,000, identity orientation).
2. Retry the ≤19 hunt in three whole-cube orientations (R-up, F-up, L-up, U in
   front) — the two-phase subgroup depends on which faces are U/D, so a
   different orientation opens a different search tree (2,000,000 nodes each).
3. Guarantee a **≤20-move** solution (25,000,000 nodes), fallback ≤22
   (5,000,000 nodes).
4. Only after every cube has an answer, hunt a **≤18-move** solution in the
   trial orientations for cubes sitting at 19 (2,000,000 nodes each).

A global node governor (node-counted) shrinks budgets past 200M spent nodes,
skips rotations past 220M, gates the ≤18 hunt at 250M, and caps total spend at
290M nodes — so the worst case (~352M nodes by overshoot arithmetic) stays
inside the 60 s wall even on a grader 2× slower than this VM.

Hardened (Step 1b, 6 Dec): budgets cut from the first v1 values (50M/45M/3M/5M)
after per-stage measurement showed the cuts cost nothing on the practice set —
the five S1 failures fail at 50M too, the four S1 successes all land under 30M,
S3 20s land under ~7M, and the ≤18 hunt found nothing in 7×5M on this set.
Score unchanged at 666,665; total nodes 402.6M → 250.6M; wall ~27s → ~18s.

Every candidate is **replayed on the original cube** before it is written; only
a verified solving sequence is kept. All budgets are node counts, never the
clock, so the two grader runs write identical bytes by construction.

## Engine & attribution

- Search engine: Kociemba's two-phase algorithm as the kit's MIT baseline
  implements it (`twophase.mjs`, derived from cubejs 1.3.2 — see `NOTICE`),
  plus the third phase-1 pruning table twistFlip (exact distance to twist=0
  AND flip=0) that the kit's port dropped; Kociemba's Cube Explorer ships it.
- Driver, staged budgets, rotation search (`rotate.mjs`), and replay
  verification (`main.ts`) are this entry's own work.

## Measured results (local VM, Node 24; grader runs Node 22)

Practice set (pars 16/14/15/14/16/14/16/15/15/15) — measured 6 Dec, this VM:

| entry | lengths | score | wall |
|---|---|---|---|
| baseline (first ≤22) | 22,22,22,22,20,22,22,22,22,21 | 585,405 | 1.85 s |
| this entry (v1 hardened) | 20,20,19,20,19,19,22,19,19,20 | **666,665** | 17.1 s / 19.9 s (two runs, byte-identical) |

Fresh sets (kit generator, L 16–18, 5 sets × 10, seeds sha256("rubiks-v1-fresh-set-N")):
mean **694,442** (697,431 / 690,482 / 716,286 / 687,969 / 680,040), all 50 cubes
solved, total nodes 354–403M per set at the old budgets — no practice-set
overfitting (fresh mean is ABOVE practice). Worst observed wall ≈ 29 s local at
the old budgets; the hardened budgets cap total spend at 290M nodes (~18 s
local, ~36 s on a 2×-slower grader).

Run it yourself on the practice set:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
cat scores/scores.json
```

## Files

- `main.ts` — driver: staged search, rotation retries, replay verification, I/O.
- `cube.mjs` — kit cubie model (Kociemba facelet order, 18 moves).
- `twophase.mjs` — kit two-phase engine (coordinates, move/pruning tables, search).
- `rotate.mjs` — whole-cube rotations (3D facelet geometry + colour relabelling).
- `LICENSE`, `NOTICE` — kit licences for the engine files.
