// STAGE-ROTATE v1 — rubiks-cube-solver-01-run-20261206 (safety net)
//
// The house baseline (two-phase 1.0.0) stops at its FIRST solution of at most
// 22 moves. This entry never accepts the first <=22 solution. Per cube, in
// order (all budgets are node counts, never the clock):
//
//   Pass 1 (every cube, in order):
//   S1  first-hit <=19 @ 30M nodes, identity orientation.
//   S2  rotations <=19 @ 2M in three trial orientations (R-up, F-up, L-up,
//       U in front) for cubes still without a <=19.
//   S3  guarantee <=20 @ 25M, fallback <=22 @ 5M (baseline territory).
//   Pass 2 (only after every cube has a Pass-1 answer):
//   S4  opportunistic first-hit <=18 in the three trial orientations
//       @ 2M nodes each, for cubes sitting at 19.
//
//   HARDENED (Step 1b, 6 Dec): budgets cut from the v1 values (S1 50M, S3 45M,
//   rotations 3M, S4 5M) after per-stage measurement showed the cuts cost
//   nothing on the practice set: the five S1 failures fail at 50M too, the
//   four S1 successes all land under 30M, S3 20s land under ~7M, and S4
//   found nothing in 7x5M on this set. Practice score unchanged at 666,665;
//   total nodes 402.6M -> 250.6M, wall ~27s -> ~18s.
//
//   WHY TWO PASSES: running S4 inside the per-cube loop burns ~60M nodes on
//   every 19-cube for zero gain and starves the later cubes. S4 must never
//   run before Pass 1 is done for all cubes.
//
// Engine: Kociemba's two-phase algorithm as the kit's MIT baseline implements
// it (twophase.mjs, derived from cubejs 1.3.2; see NOTICE), PLUS the third
// phase-1 pruning table twistFlip that the kit's port dropped (Kociemba's
// Cube Explorer ships it): exact distance to (twist=0 AND flip=0), built at
// runtime by queue BFS in ~0.5 s. The driver, the staged budgets, the rotation
// search and the replay verification are this entry's own. Every candidate is
// replayed on the original cube and only a verified solving sequence is ever
// written.
//
// Determinism: every search is bounded by a NODE count, never by the clock.
// No randomness, no environment reads, no network. Two runs write identical
// bytes. A global node governor (also node-counted) sheds load when the
// cumulative spend passes a threshold, so the worst case stays inside the
// 60 s wall even if the grader is 2x slower than this VM. A clock cutoff
// would break the two-run determinism gate, so there is deliberately none.
//
//   node /bot/main.ts   (Node 22; /input/<id>/cube.txt -> /output/<id>/solution.txt)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';
import { rotations, rotateString, unrotateMove } from './rotate.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search budgets in nodes (deterministic; the grader's two runs must agree).
// Hardened Step 1b values: total ~250M nodes, ~18s local (~3x margin vs 60s wall).
const N19 = 30000000; // S1: first-hit <=19 (19s land under 30M on practice; failures fail at 50M too)
const N19_SMALL = 10000000; // S1 when the global budget is nearly spent
const N20 = 25000000; // S3: guarantee <=20 (lands within ~7M nodes on practice)
const N20_SMALL = 15000000; // S3 when the global budget is nearly spent
const N22 = 5000000; // S3 fallback <=22 (baseline territory, ~1.2M nodes max seen)
const ROT18_N = 2000000; // S4: <=18 hunt per trial orientation
const ROT_N = 2000000; // S2: rotation hunts <=19

// Global node governor (node-counted, deterministic). Worst case stays bounded:
// once spent passes 200M, S1/S3 shrink; past 220M rotations are skipped;
// past 250M Pass 2 is gated; hard cap 290M nodes total. Worst case by
// overshoot arithmetic (a call already started runs to its budget) is ~352M
// nodes, ~22s local, ~44s on a 2x-slower grader — inside the 60s wall.
let spent = 0; // cumulative solve() nodes across the whole run
const GOV_S1_SHRINK = 200000000;
const GOV_ROT_SKIP = 220000000;
const GOV_S3_SHRINK = 200000000;
const GOV_S4 = 250000000;
const HARD_CAP = 290000000;

initTables();
const ROTS = rotations();
// Trial orientations: (up, front) pairs — R-up, F-up, L-up, each with U in front.
const TRIAL = [[1, 0], [2, 0], [4, 0]]
  .map(([u, f]) => ROTS.find((r) => r.up === u && r.front === f))
  .filter((r) => r !== undefined);

/** Map solved move numbers back to the original frame (identity when invFace is null). */
function mapMoves(moves, invFace) {
  return invFace === null ? moves : moves.map((m) => unrotateMove(m, invFace));
}

/** Replay a candidate on the original cube; return it only if it solves it. */
function verified(origFacelets, moves) {
  if (moves === null) return null;
  const cube = Cube.fromFacelets(origFacelets);
  if (cube === null) return null;
  return cube.apply(moves).isSolved() ? moves : null;
}

/** Pass 1 for one cube: S1 (<=19 hunt) -> S2 (rotations) -> S3 (<=20 guarantee,
 *  <=22 fallback). Returns the shortest verified move list found, or null
 *  (malformed input only). */
function solvePass1(facelets) {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) return null;
  let best = null;

  // S1: first-hit <=19 in the identity orientation.
  if (spent <= HARD_CAP) {
    const n19 = spent > GOV_S1_SHRINK ? N19_SMALL : N19;
    const r = solve(cube, { maxLength: 19, nodes: n19, first: true });
    spent += r.nodes;
    if (r.moves !== null) best = verified(facelets, r.moves);
  }

  // S2: second chance in other orientations when still without a <=19.
  if ((best === null || best.length >= 20) && spent <= GOV_ROT_SKIP) {
    for (const R of TRIAL) {
      if (spent > GOV_ROT_SKIP) break; // governor: stop spending on orientations
      const { str, invFace } = rotateString(facelets, R);
      const rcube = Cube.fromFacelets(str);
      if (rcube === null) continue; // a rotation must always be valid; skip if not
      const r = solve(rcube, { maxLength: 19, nodes: ROT_N, first: true });
      spent += r.nodes;
      if (r.moves === null) continue;
      const m = verified(facelets, mapMoves(r.moves, invFace));
      if (m !== null && (best === null || m.length < best.length)) {
        best = m;
        if (best.length <= 18) break; // an 18 needs no further orientations
      }
    }
  }

  // S3: guarantee <=20, else fallback <=22.
  if (best === null) {
    if (spent <= HARD_CAP) {
      const n20 = spent > GOV_S3_SHRINK ? N20_SMALL : N20;
      const r = solve(cube, { maxLength: 20, nodes: n20, first: true });
      spent += r.nodes;
      if (r.moves !== null) best = verified(facelets, r.moves);
    }
    if (best === null || best.length >= 21) {
      const r = solve(cube, { maxLength: 22, nodes: N22, first: true });
      spent += r.nodes;
      if (r.moves !== null) {
        const m = verified(facelets, r.moves);
        if (m !== null && (best === null || m.length < best.length)) best = m;
      }
    }
  }

  return best;
}

/** Pass 2: opportunistic <=18 hunt in the trial orientations, only for cubes
 *  sitting at 19 and only while the global node budget still allows it.
 *  Runs after Pass 1 for ALL cubes, so it can never starve a later cube's
 *  S1/S2/S3. The identity <=18 hunt is deliberately NOT tried: it cost 56M
 *  nodes for one practice 18, while a rotated orientation finds the same
 *  18 in ~354k nodes. */
function tryShorten(facelets, best) {
  if (best === null || best.length !== 19 || spent >= GOV_S4) return best;
  for (const R of TRIAL) {
    if (spent >= GOV_S4) break;
    const { str, invFace } = rotateString(facelets, R);
    const rcube = Cube.fromFacelets(str);
    if (rcube === null) continue;
    const r = solve(rcube, { maxLength: 18, nodes: ROT18_N, first: true });
    spent += r.nodes;
    if (r.moves === null) continue;
    const m = verified(facelets, mapMoves(r.moves, invFace));
    if (m !== null && m.length < best.length) return m;
  }
  return best;
}

const results = [];
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  // A malformed instance cannot happen on a drawn set; if it ever did, answer
  // it empty (valid format, 0 points) instead of failing the whole run.
  results.push({ id, facelets, best: solvePass1(facelets) });
}
for (const r of results) r.best = tryShorten(r.facelets, r.best);
for (const { id, best } of results) {
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (best ?? []).map(moveName).join(' ') + '\n');
}
