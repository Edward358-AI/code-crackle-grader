import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clueMatchesCode,
  evaluateGuess,
  findSolutions,
  matchesVaultRule,
  solvePuzzle,
} from '../src/index.ts';

test('evaluateGuess handles placed, wrongPos, and repeated digits', () => {
  assert.deepEqual(evaluateGuess([2, 1, 8, 5], [3, 9, 6, 5]), { placed: 1, wrongPos: 0 });
  assert.deepEqual(evaluateGuess([2, 1, 8, 5], [2, 7, 1, 4]), { placed: 1, wrongPos: 1 });
  assert.deepEqual(evaluateGuess([1, 1, 2, 3], [1, 2, 1, 1]), { placed: 1, wrongPos: 2 });
  assert.deepEqual(evaluateGuess([1, 1, 1, 4], [1, 2, 3, 4]), { placed: 2, wrongPos: 0 });
});

test('clueMatchesCode supports 0/1/2 ? redactions and ambiguous X-right clues', () => {
  assert.equal(
    clueMatchesCode([5, 0, 9, 1], { digits: [0, 3, 0, 9], placed: 0, wrongPos: 1, redactedIndices: [0, 2] }, false),
    true
  );
  assert.equal(
    clueMatchesCode([5, 0, 9, 1], { digits: [0, 1, 8, 0], placed: 0, wrongPos: 3, redactedIndices: [0, 3] }, false),
    true
  );
  assert.equal(
    clueMatchesCode([3, 4, 8, 9], { digits: [8, 9, 2, 1], placed: 0, wrongPos: 1, ambiguous: true }, false),
    false
  );
  assert.equal(
    clueMatchesCode([3, 4, 8, 9], { digits: [8, 9, 2, 1], placed: 0, wrongPos: 2, ambiguous: true }, false),
    true
  );

  // 3+ redactions, duplicate indices, non-ambiguous total, repeats + ?, and validation
  assert.equal(
    clueMatchesCode([0, 1, 2, 4], { digits: [5, 6, 2, 3], placed: 0, wrongPos: 0, redactedIndices: [0, 1, 2] }, false),
    true
  );
  assert.equal(
    clueMatchesCode([1, 2, 3, 4], { digits: [9, 8, 3, 4], placed: 4, wrongPos: 0, redactedIndices: [0, 0] }, false),
    false
  );
  assert.equal(
    clueMatchesCode([1, 2, 3, 4], { digits: [9, 2, 3, 4], placed: 3, wrongPos: 0, total: 9, redactedIndices: [0] }, false),
    true
  );
  assert.equal(
    clueMatchesCode([1, 1, 2, 3], { digits: [1, 9, 4, 5], placed: 2, wrongPos: 0, redactedIndices: [1] }, true),
    true
  );
  assert.equal(
    clueMatchesCode([1, 1, 2, 3], { digits: [1, 9, 4, 5], placed: 2, wrongPos: 0, redactedIndices: [1] }, false),
    false
  );
  assert.throws(
    () => clueMatchesCode([1, 2, 3, 4], { digits: [1, 2, 3], placed: 1, wrongPos: 0, redactedIndices: [0] }, false),
    /Length mismatch/
  );
  assert.throws(
    () => clueMatchesCode([1, 2, 3, 4], { digits: [1, 2, 3, 4], placed: 1, wrongPos: 0, redactedIndices: [4] }, false),
    /Invalid redacted index/
  );
});

test('matchesVaultRule covers all 11 rule kinds accurately', () => {
  assert.equal(matchesVaultRule([1, 2, 3, 4], { kind: 'none' }), true);
  assert.equal(matchesVaultRule([3, 5, 4, 6], { kind: 'sum', param: 18 }), true);
  assert.equal(matchesVaultRule([2, 4, 1, 3], { kind: 'parity' }), true);
  assert.equal(matchesVaultRule([2, 7, 1, 5], { kind: 'bookends', param: 7 }), true);
  assert.equal(matchesVaultRule([1, 4, 7, 2], { kind: 'noconsec' }), true);
  assert.equal(matchesVaultRule([1, 4, 5, 2], { kind: 'noconsec' }), false);
  assert.equal(matchesVaultRule([1, 4, 2, 3], { kind: 'splitbalance' }), true);
  assert.equal(matchesVaultRule([0, 4, 6, 2], { kind: 'div11' }), true);
  assert.equal(matchesVaultRule([0, 4, 6, 2], { kind: 'div6' }), true);
  assert.equal(matchesVaultRule([2, 5, 7, 3], { kind: 'span', param: 5 }), true);
  assert.equal(matchesVaultRule([5, 5, 0, 8], { kind: 'twin' }), true);
  assert.equal(matchesVaultRule([3, 4, 8, 9], { kind: 'ascending' }), true);
});

test('solvePuzzle proves uniqueness across Blackout, Liar, AMC Rule Lock, and Repeats', () => {
  const blackout = solvePuzzle({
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
  assert.deepEqual(blackout, { unique: true, solution: [5, 0, 9, 1], solutionsCount: 1 });

  const liar = solvePuzzle({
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
  assert.deepEqual(liar, { unique: true, solution: [2, 9, 3, 6], solutionsCount: 1 });

  const div11 = solvePuzzle({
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
  assert.deepEqual(div11, { unique: true, solution: [5, 3, 2, 4], solutionsCount: 1 });

  // Repeats & Twin Lock (even with allowRepeats omitted)
  const twinSecret = [5, 5, 0, 8];
  const twinClues = [
    [5, 0, 1, 2],
    [5, 5, 8, 9],
    [3, 4, 0, 8],
    [0, 5, 5, 8],
  ].map((digits) => ({ digits, ...evaluateGuess(twinSecret, digits) }));
  assert.deepEqual(
    solvePuzzle({ length: 4, rule: { kind: 'twin' }, clues: twinClues }),
    { unique: true, solution: [5, 5, 0, 8], solutionsCount: 1 }
  );

  const repeatSecret = [2, 2, 7, 2];
  const repeatClues = [
    [2, 0, 1, 3],
    [4, 2, 5, 2],
    [2, 2, 2, 7],
    [6, 8, 7, 9],
  ].map((digits) => ({ digits, ...evaluateGuess(repeatSecret, digits) }));
  assert.deepEqual(
    solvePuzzle({ length: 4, allowRepeats: true, clues: repeatClues }),
    { unique: true, solution: [2, 2, 7, 2], solutionsCount: 1 }
  );

  // Underdetermined puzzle reports non-unique solution count
  const under = findSolutions({
    length: 4,
    allowRepeats: false,
    clues: [{ digits: [1, 2, 3, 4], placed: 0, wrongPos: 1 }],
  });
  assert.ok(under.length > 1);
  assert.equal(solvePuzzle({ length: 4, allowRepeats: false, clues: [{ digits: [1, 2, 3, 4], placed: 0, wrongPos: 1 }] }).unique, false);
});
