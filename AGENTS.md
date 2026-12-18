# AGENTS.md

Engineering guide for agents working on **code-crackle-grader**.

## Overview & Stack
- **Role:** Standalone TypeScript exact CSP solver and HoDoKu-style human-difficulty grader for padlock deduction puzzles (including all 10 **Code Crackle** Daily Vault specialties).
- **Runtime:** Zero runtime dependencies. Uses erasable TypeScript (`erasableSyntaxOnly` + `rewriteRelativeImportExtensions`) so Node 26+ executes `src/*.ts` and `tests/*.ts` natively without a build step, while `tsc` compiles clean ESM + `.d.ts` files into `dist/`.
- **Sibling repo:** `../code-crackle` (optional peer for live Daily Vault benchmarking in `src/cli.ts` and integration tests; never modify `../code-crackle` unless explicitly requested).

## Commands
- `npm run typecheck` — run `tsc --noEmit`.
- `npm run build` — emit ESM JS + declarations to `dist/`.
- `npm test` — run `node --test tests/solver.test.ts tests/grader.test.ts`.
- `npm run bench -- --per-specialty 30 --trace` — benchmark Human Score vs. `code-crackle` legacy `complexityScore` across calibrated Daily Vaults.

## Module Map
- `src/types.ts` — puzzle input, clue, rule, deduction trace, and grade output types.
- `src/rules.ts` — `matchesVaultRule` and `getRulePool` supporting all 11 rule kinds.
- `src/solver.ts` — exact `evaluateGuess`, `clueMatchesCode` (0/1/2 `?`, ambiguous, repeats), `findSolutions`, and `solvePuzzle`.
- `src/human-grader.ts` — 4-layer human deduction simulator (Direct propagation -> Pairwise & budget partitions -> Liar contradiction detection -> Bounded human branching) + explainable proof trace & calibrated 0-100 score.
- `src/index.ts` — public library exports.
- `src/cli.ts` — live benchmark & proof trace printer against `../code-crackle/src/daily.js`.

## Verification
Run `npm run typecheck`, `npm test`, and `npm run build` before committing. Commit locally without pushing unless explicitly asked.
