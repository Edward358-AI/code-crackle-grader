import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateGuess, gradePuzzleHuman } from '../src/index.ts';

test('3-digit Easy Classic solves purely via Layer 1 with low human score', () => {
  const grade = gradePuzzleHuman({
    length: 3,
    allowRepeats: false,
    clues: [
      { digits: [6, 8, 2], placed: 1, wrongPos: 0 },
      { digits: [6, 1, 4], placed: 0, wrongPos: 1 },
      { digits: [2, 0, 6], placed: 0, wrongPos: 2 },
      { digits: [7, 3, 8], placed: 0, wrongPos: 0 },
      { digits: [7, 8, 0], placed: 0, wrongPos: 1 },
    ],
  });
  assert.equal(grade.unique, true);
  assert.deepEqual(grade.solution, [0, 4, 2]);
  assert.equal(grade.metrics.maxBranchDepth, 0);
  assert.ok(grade.score < 35, `expected Easy score < 35, got ${grade.score}`);
});

test('5* Blackout Vault (5091) solves with 0 guesswork via budget_partition', () => {
  const grade = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    clues: [
      { digits: [3, 5, 0, 7], placed: 0, wrongPos: 2 },
      { digits: [8, 9, 2, 0], placed: 0, wrongPos: 2, redactedIndices: [3] },
      { digits: [0, 8, 5, 3], placed: 0, wrongPos: 1, redactedIndices: [0] },
      { digits: [2, 7, 0, 0], placed: 0, wrongPos: 1, redactedIndices: [3] },
      { digits: [0, 3, 0, 9], placed: 0, wrongPos: 1, redactedIndices: [0, 2] },
      { digits: [0, 1, 8, 0], placed: 0, wrongPos: 3, redactedIndices: [0, 3] },
      { digits: [0, 3, 0, 5], placed: 0, wrongPos: 2, redactedIndices: [0, 2] },
    ],
  });
  assert.equal(grade.unique, true);
  assert.deepEqual(grade.solution, [5, 0, 9, 1]);
  assert.equal(grade.metrics.maxBranchDepth, 0);
  assert.ok(grade.metrics.budgetPartitionSteps >= 1);
  assert.equal(grade.hardestTechnique, 'budget_partition');
  assert.ok(grade.score >= 55 && grade.score <= 80, `got ${grade.score}`);
});

test('Thu Liar Vault (2936) unmasks liar via triple clash and outranks Easy Classic', () => {
  const grade = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    hasLiar: true,
    clues: [
      { digits: [4, 9, 2, 3], placed: 1, wrongPos: 2 },
      { digits: [9, 2, 8, 5], placed: 0, wrongPos: 2 },
      { digits: [3, 0, 9, 2], placed: 0, wrongPos: 3 },
      { digits: [4, 6, 0, 9], placed: 0, wrongPos: 2 },
      { digits: [9, 6, 8, 1], placed: 1, wrongPos: 0 },
    ],
  });
  assert.equal(grade.unique, true);
  assert.deepEqual(grade.solution, [2, 9, 3, 6]);
  assert.equal(grade.metrics.liarClashOrder, 3);
  assert.ok(grade.trace.some((s) => s.technique === 'liar_triple_clash'));
  assert.ok(grade.score >= 65);
});

test('AMC Rule Lock (div11 -> 5324) triggers rule_endgame_filter and solves uniquely', () => {
  const grade = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    rule: { kind: 'div11' },
    clues: [
      { digits: [1, 6, 5, 0], placed: 0, wrongPos: 1 },
      { digits: [7, 2, 8, 9], placed: 0, wrongPos: 1 },
      { digits: [0, 6, 3, 1], placed: 0, wrongPos: 1 },
      { digits: [3, 4, 8, 9], placed: 0, wrongPos: 2 },
    ],
  });
  assert.equal(grade.unique, true);
  assert.deepEqual(grade.solution, [5, 3, 2, 4]);
  assert.ok(grade.metrics.ruleFilterSteps >= 1);
  assert.ok(grade.metrics.ruleEliminations > 0);
  assert.equal(grade.metrics.maxBranchDepth, 0);
});

test('Twin Lock normalizes allowRepeats when omitted and solves without fallback', () => {
  const secret = [5, 5, 0, 8];
  const clues = [
    [5, 0, 1, 2],
    [5, 5, 8, 9],
    [3, 4, 0, 8],
    [0, 5, 5, 8],
  ].map((digits) => ({ digits, ...evaluateGuess(secret, digits) }));

  const omitted = gradePuzzleHuman({ length: 4, rule: { kind: 'twin' }, clues });
  const explicit = gradePuzzleHuman({ length: 4, allowRepeats: true, rule: { kind: 'twin' }, clues });
  assert.equal(omitted.unique, true);
  assert.deepEqual(omitted.solution, secret);
  assert.equal(omitted.metrics.unsolvedShallow, false);
  assert.equal(omitted.score, explicit.score);
  assert.ok(omitted.score < 40, `expected low twin score, got ${omitted.score}`);
});

test('Liar + Layer 4 branching keeps liar tierBase without downward score inversion', () => {
  const grade = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    hasLiar: true,
    clues: [
      { digits: [5, 3, 9, 2], placed: 0, wrongPos: 2 },
      { digits: [1, 0, 2, 6], placed: 0, wrongPos: 2 },
      { digits: [9, 0, 1, 2], placed: 1, wrongPos: 0 },
      { digits: [9, 6, 7, 1], placed: 0, wrongPos: 3 },
      { digits: [2, 5, 4, 9], placed: 0, wrongPos: 2 },
    ],
  });
  assert.equal(grade.unique, true);
  assert.deepEqual(grade.solution, [6, 9, 1, 5]);
  assert.equal(grade.metrics.maxBranchDepth, 1);
  assert.ok(grade.metrics.branchesTested >= 2);
  assert.ok(grade.metrics.deadEnds >= 1);
  assert.ok(grade.trace.some((s) => s.technique === 'liar_hypothesis_test'));
  assert.ok(grade.score >= 79, `expected Liar+branch score >= 79, got ${grade.score}`);
});

test('handles liar_direct_clash, ascending rule, allowRepeats, and non-unique boards', () => {
  const directClash = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    hasLiar: true,
    clues: [
      { digits: [1, 2, 3, 4], placed: 0, wrongPos: 0 },
      { digits: [1, 2, 3, 4], placed: 4, wrongPos: 0 },
      { digits: [5, 6, 7, 8], placed: 0, wrongPos: 0 },
    ],
  });
  assert.equal(directClash.unique, true);
  assert.deepEqual(directClash.solution, [1, 2, 3, 4]);
  assert.equal(directClash.metrics.liarClashOrder, 2);
  assert.ok(directClash.trace.some((s) => s.technique === 'liar_direct_clash'));

  const asc = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    rule: { kind: 'ascending' },
    clues: [
      { digits: [0, 1, 2, 3], placed: 0, wrongPos: 0 },
      { digits: [4, 8, 9, 0], placed: 1, wrongPos: 1 },
      { digits: [5, 4, 9, 8], placed: 0, wrongPos: 2 },
      { digits: [9, 5, 8, 4], placed: 0, wrongPos: 2 },
    ],
  });
  assert.equal(asc.unique, true);
  assert.deepEqual(asc.solution, [4, 6, 7, 9]);

  const repeatSecret = [2, 2, 7, 2];
  const repeats = gradePuzzleHuman({
    length: 4,
    allowRepeats: true,
    clues: [
      [2, 0, 1, 3],
      [4, 2, 5, 2],
      [2, 2, 2, 7],
      [6, 8, 7, 9],
    ].map((digits) => ({ digits, ...evaluateGuess(repeatSecret, digits) })),
  });
  assert.equal(repeats.unique, true);
  assert.deepEqual(repeats.solution, repeatSecret);

  const nonUnique = gradePuzzleHuman({
    length: 4,
    allowRepeats: false,
    clues: [{ digits: [1, 2, 3, 4], placed: 0, wrongPos: 1 }],
  });
  assert.equal(nonUnique.unique, false);
  assert.equal(nonUnique.solution, null);
  assert.ok(nonUnique.solutionsCount > 1);
  assert.equal(nonUnique.hardestTechnique, 'fallback_enumeration');
});

test('integration: grades 20 calibrated Daily Vaults from sibling code-crackle repo', async (t) => {
  const dailyFileUrl = new URL('../../code-crackle/src/daily.js', import.meta.url);
  const dailyPath = fileURLToPath(dailyFileUrl);
  if (!fs.existsSync(dailyPath)) {
    t.skip('Sibling ../code-crackle repo not present');
    return;
  }

  const dailyMod = (await import(pathToFileURL(dailyPath).href)) as {
    DAILY_STAR_CALIBRATION_START: string;
    parseDateKeyUtcMs: (k: string) => number;
    generateDailyPuzzle: (k: string) => {
      rule: Record<string, unknown>;
      puzzle: Record<string, unknown> & { secret: number[] };
    };
  };

  let ms = dailyMod.parseDateKeyUtcMs(dailyMod.DAILY_STAR_CALIBRATION_START);
  for (let i = 0; i < 20; i++) {
    const dk = new Date(ms).toISOString().slice(0, 10);
    const daily = dailyMod.generateDailyPuzzle(dk);
    const grade = gradePuzzleHuman({
      ...(daily.puzzle as Record<string, unknown>),
      rule: daily.rule,
    } as Parameters<typeof gradePuzzleHuman>[0]);
    assert.equal(grade.unique, true, `expected unique human grade on ${dk}`);
    assert.deepEqual(grade.solution, daily.puzzle.secret, `wrong human grade solution on ${dk}`);
    assert.ok(grade.score >= 8 && grade.score <= 100);
    ms += 86400000;
  }
});
