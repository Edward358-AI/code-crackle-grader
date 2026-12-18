import { getBaseCodes, getRulePool } from './rules.ts';
import type { Clue, PuzzleInput, SolveResult } from './types.ts';

const SECRET_FREQ = new Uint8Array(10);
const GUESS_FREQ = new Uint8Array(10);
const REDACT_CODE_FREQ = new Uint8Array(10);
const REDACT_VIS_FREQ = new Uint8Array(10);

export function getAllCodes(length: number, allowRepeats = false): number[][] {
  return getBaseCodes(length, allowRepeats);
}

export function evaluateGuess(
  secret: readonly number[],
  guess: readonly number[]
): { placed: number; wrongPos: number } {
  if (secret.length !== guess.length) {
    throw new Error(`Length mismatch: secret=${secret.length}, guess=${guess.length}`);
  }
  SECRET_FREQ.fill(0);
  GUESS_FREQ.fill(0);
  let placed = 0;
  for (let i = 0; i < secret.length; i++) {
    const s = secret[i]!;
    const g = guess[i]!;
    if (s === g) {
      placed++;
    } else {
      SECRET_FREQ[s]!++;
      GUESS_FREQ[g]!++;
    }
  }
  let wrongPos = 0;
  for (let d = 0; d < 10; d++) {
    const a = SECRET_FREQ[d]!;
    const b = GUESS_FREQ[d]!;
    wrongPos += a < b ? a : b;
  }
  return { placed, wrongPos };
}

export function getRedactedIndices(clue: Clue): number[] {
  if (Array.isArray(clue.redactedIndices) && clue.redactedIndices.length > 0) {
    return clue.redactedIndices.slice();
  }
  return Number.isInteger(clue.redactedIndex) ? [clue.redactedIndex as number] : [];
}

function clueMatchesFeedback(placed: number, wrongPos: number, clue: Clue): boolean {
  if (clue.ambiguous) {
    const target = clue.total ?? clue.placed + clue.wrongPos;
    return placed + wrongPos === target;
  }
  return placed === clue.placed && wrongPos === clue.wrongPos;
}

/**
 * Exact clue match supporting normal, ambiguous ("X right"), repeated digits, and 0/1/2 '?' slots.
 */
export function clueMatchesCode(
  code: readonly number[],
  clue: Clue,
  allowRepeats = false
): boolean {
  const rIndices = getRedactedIndices(clue);
  if (rIndices.length === 0) {
    const fb = evaluateGuess(code, clue.digits);
    return clueMatchesFeedback(fb.placed, fb.wrongPos, clue);
  }

  const len = code.length;
  const targetP = clue.placed;
  const targetW = clue.wrongPos;
  const targetT = clue.total ?? targetP + targetW;
  const amb = Boolean(clue.ambiguous);

  const r0 = rIndices[0]!;
  const r1 = rIndices.length > 1 ? rIndices[1]! : -1;

  let basePlaced = 0;
  REDACT_CODE_FREQ.fill(0);
  REDACT_VIS_FREQ.fill(0);
  for (let i = 0; i < len; i++) {
    REDACT_CODE_FREQ[code[i]!]!++;
    if (i !== r0 && i !== r1) {
      const g = clue.digits[i]!;
      REDACT_VIS_FREQ[g]!++;
      if (code[i] === g) basePlaced++;
    }
  }

  let baseTotal = 0;
  for (let d = 0; d < 10; d++) {
    const a = REDACT_CODE_FREQ[d]!;
    const b = REDACT_VIS_FREQ[d]!;
    baseTotal += a < b ? a : b;
  }

  if (rIndices.length >= 2) {
    if (targetT < baseTotal || targetT > baseTotal + 2) return false;
    if (!amb && (targetP < basePlaced || targetP > basePlaced + 2)) return false;

    for (let d0 = 0; d0 < 10; d0++) {
      if (!allowRepeats && REDACT_VIS_FREQ[d0]! > 0) continue;
      const p0 = basePlaced + (d0 === code[r0] ? 1 : 0);
      const t0 = baseTotal + (REDACT_VIS_FREQ[d0]! < REDACT_CODE_FREQ[d0]! ? 1 : 0);
      for (let d1 = 0; d1 < 10; d1++) {
        if (!allowRepeats && (d1 === d0 || REDACT_VIS_FREQ[d1]! > 0)) continue;
        const p1 = p0 + (d1 === code[r1] ? 1 : 0);
        const vis1 = REDACT_VIS_FREQ[d1]! + (d1 === d0 ? 1 : 0);
        const t1 = t0 + (vis1 < REDACT_CODE_FREQ[d1]! ? 1 : 0);
        if (amb ? t1 === targetT : p1 === targetP && t1 - p1 === targetW) {
          return true;
        }
      }
    }
    return false;
  }

  if (targetT < baseTotal || targetT > baseTotal + 1) return false;
  if (!amb && (targetP < basePlaced || targetP > basePlaced + 1)) return false;

  const rDigit = code[r0]!;
  const canUseRDigit = allowRepeats || REDACT_VIS_FREQ[rDigit]! === 0;

  // Match '?' to secret[r0] for +1 placed (+1 total if unused digit matches remaining budget)
  if (canUseRDigit) {
    const p1 = basePlaced + 1;
    const t1 = baseTotal + (REDACT_VIS_FREQ[rDigit]! < REDACT_CODE_FREQ[rDigit]! ? 1 : 0);
    if (amb ? t1 === targetT : p1 === targetP && t1 - p1 === targetW) {
      return true;
    }
  }

  // Match '?' to another present digit (wrongPos +1)
  if (baseTotal < len) {
    for (let d = 0; d < 10; d++) {
      if (d === rDigit || REDACT_CODE_FREQ[d]! === 0) continue;
      if (!allowRepeats && REDACT_VIS_FREQ[d]! > 0) continue;
      if (REDACT_VIS_FREQ[d]! < REDACT_CODE_FREQ[d]!) {
        const t1 = baseTotal + 1;
        if (amb ? t1 === targetT : basePlaced === targetP && t1 - basePlaced === targetW) {
          return true;
        }
        break;
      }
    }
  }

  // Match '?' to an out digit (+0 placed, +0 total)
  for (let d = 0; d < 10; d++) {
    if (!allowRepeats && REDACT_VIS_FREQ[d]! > 0) continue;
    if (REDACT_VIS_FREQ[d]! >= REDACT_CODE_FREQ[d]!) {
      if (amb ? baseTotal === targetT : basePlaced === targetP && baseTotal - basePlaced === targetW) {
        return true;
      }
      break;
    }
  }

  return false;
}

export function findSolutions(puzzle: PuzzleInput): number[][] {
  const clues = puzzle.clues;
  const firstClue = clues[0];
  const length = puzzle.length ?? firstClue?.digits.length ?? 4;
  const allowRepeats = Boolean(puzzle.allowRepeats);
  const liarCount = puzzle.liarCount ?? (puzzle.hasLiar ? 1 : 0);
  const rule = puzzle.rule ?? puzzle.dailyRule ?? null;

  const pool = getRulePool(length, rule, allowRepeats);
  const results: number[][] = [];

  for (let i = 0; i < pool.length; i++) {
    const code = pool[i]!;
    let mismatches = 0;
    let verifiedFail = false;

    for (let c = 0; c < clues.length; c++) {
      const clue = clues[c]!;
      if (!clueMatchesCode(code, clue, allowRepeats)) {
        if (clue.isBonus || clue.verified) {
          verifiedFail = true;
          break;
        }
        mismatches++;
        if (mismatches > liarCount) break;
      }
    }

    if (!verifiedFail && mismatches === liarCount) {
      results.push(code.slice());
    }
  }

  return results;
}

export function solvePuzzle(puzzle: PuzzleInput): SolveResult {
  const solutions = findSolutions(puzzle);
  return {
    unique: solutions.length === 1,
    solution: solutions.length === 1 ? solutions[0]! : null,
    solutionsCount: solutions.length,
  };
}
