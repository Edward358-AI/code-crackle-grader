# code-crackle-grader

Exact CSP solver and layered **human-difficulty grader** (HoDoKu-style) for padlock logic puzzles, built as a zero-dependency TypeScript companion to [`code-crackle`](../code-crackle).

## Why a Human-Difficulty Grader?

A backtracking CSP solver cracks any 4-digit code puzzle in under a millisecond—even if a human needs nested casework or 3-row liar contradiction proofs to find the first digit. Rather than scoring puzzles with static mode bonuses, `gradePuzzleHuman(puzzle)` simulates how a careful player actually solves the board using a Smart Scratchpad and records every deduction step:

1. **Layer 1 — Direct Single-Clue & Rule Propagation:** `0 placed` slot bans, `0 right` digit kills, visible hit bounds (including 1–2 `?` redactions and `"X right"` ambiguous rows), `wrongPos === 0` cross-position locks, naked/hidden singles, ascending bounds, and human-sized endgame rule filtering (`<= 24` candidates).
2. **Layer 2 — Pairwise & Budget Partitioning:** Exact clue set differences (`remA - remB = |A \ B|`), disjoint saturation, and multi-clue budget partitions (`B + C` covering `A`'s visible hits, even across `?` redactions).
3. **Layer 3 — Liar Contradiction Detection:** Minimal `k = 2` direct row clashes, `k = 3` triple-row intersections (narrowing liar suspects to 1–2 rows), and hypothesis elimination on remaining suspects.
4. **Layer 4 — Bounded Human Branching (up to depth 3):** Splits the most-constrained undecided digit (`IN`/`OUT`), slot domain, or small candidate list, propagating Layers 1–2 on each branch, refuting dead ends, and intersecting survivors.

## Quick Start

```bash
npm install
npm run typecheck
npm test
npm run build
npm run bench -- --per-specialty 25 --trace
```

## Library Usage

```ts
import { gradePuzzleHuman, solvePuzzle } from 'code-crackle-grader';

const result = solvePuzzle({
  length: 4,
  allowRepeats: false,
  clues: [
    { digits: [3, 5, 0, 7], placed: 0, wrongPos: 2 },
    { digits: [8, 9, 2, 0], placed: 0, wrongPos: 2, redactedIndices: [3] },
    // ...
  ],
});

const grade = gradePuzzleHuman({ length: 4, allowRepeats: false, clues });
console.log(grade.score, grade.tier, grade.label, grade.hardestTechnique);
```
