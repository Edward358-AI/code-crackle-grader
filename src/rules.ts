import type { VaultRule } from './types.ts';

let cachedDistinct4: number[][] | null = null;
let cachedRepeat4: number[][] | null = null;
let cachedTwin4: number[][] | null = null;
let cachedAscending4: number[][] | null = null;

function generateAllCodesUncached(length: number, allowRepeats: boolean): number[][] {
  const codes: number[][] = [];
  const used = allowRepeats ? null : new Uint8Array(10);
  const current = new Array<number>(length);

  function backtrack(depth: number): void {
    if (depth === length) {
      codes.push(current.slice());
      return;
    }
    for (let d = 0; d <= 9; d++) {
      if (used && used[d]) continue;
      if (used) used[d] = 1;
      current[depth] = d;
      backtrack(depth + 1);
      if (used) used[d] = 0;
    }
  }

  backtrack(0);
  return codes;
}

export function getBaseCodes(length: number, allowRepeats = false): number[][] {
  if (length === 4) {
    if (allowRepeats) {
      if (!cachedRepeat4) cachedRepeat4 = generateAllCodesUncached(4, true);
      return cachedRepeat4;
    }
    if (!cachedDistinct4) cachedDistinct4 = generateAllCodesUncached(4, false);
    return cachedDistinct4;
  }
  return generateAllCodesUncached(length, allowRepeats);
}

/**
 * Pure predicate matching all 11 Code Crackle Daily Vault constraint kinds.
 */
export function matchesVaultRule(code: readonly number[], rule?: VaultRule | null): boolean {
  if (!rule || !rule.kind || rule.kind === 'none') return true;
  const len = code.length;

  switch (rule.kind) {
    case 'sum': {
      let s = 0;
      for (let i = 0; i < len; i++) s += code[i]!;
      return s === rule.param;
    }
    case 'parity': {
      let evens = 0;
      for (let i = 0; i < len; i++) {
        if (code[i]! % 2 === 0) evens++;
      }
      return evens === Math.floor(len / 2);
    }
    case 'bookends': {
      return code[0]! + code[len - 1]! === rule.param;
    }
    case 'noconsec': {
      for (let i = 0; i < len - 1; i++) {
        if (Math.abs(code[i]! - code[i + 1]!) === 1) return false;
      }
      return true;
    }
    case 'splitbalance': {
      const half = Math.floor(len / 2);
      let left = 0;
      let right = 0;
      for (let i = 0; i < half; i++) left += code[i]!;
      for (let i = half; i < len; i++) right += code[i]!;
      return left === right;
    }
    case 'div11': {
      let val = 0;
      for (let i = 0; i < len; i++) val = val * 10 + code[i]!;
      return val % 11 === 0;
    }
    case 'div6': {
      let val = 0;
      for (let i = 0; i < len; i++) val = val * 10 + code[i]!;
      return val % 6 === 0;
    }
    case 'span': {
      let lo = 9;
      let hi = 0;
      for (let i = 0; i < len; i++) {
        const d = code[i]!;
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
      return hi - lo === rule.param;
    }
    case 'twin': {
      return new Set(code).size === len - 1;
    }
    case 'ascending': {
      for (let i = 0; i < len - 1; i++) {
        if (code[i]! >= code[i + 1]!) return false;
      }
      return true;
    }
    default:
      return true;
  }
}

export function getRulePool(
  length: number,
  rule?: VaultRule | null,
  allowRepeats = false
): number[][] {
  const effectiveRepeats = Boolean(allowRepeats) || rule?.kind === 'twin';
  if (length === 4 && rule?.kind === 'twin') {
    if (!cachedTwin4) {
      cachedTwin4 = getBaseCodes(4, true).filter((c) => new Set(c).size === 3);
    }
    return cachedTwin4;
  }
  if (length === 4 && rule?.kind === 'ascending') {
    if (!cachedAscending4) {
      cachedAscending4 = getBaseCodes(4, false).filter(
        (c) => c[0]! < c[1]! && c[1]! < c[2]! && c[2]! < c[3]!
      );
    }
    return cachedAscending4;
  }
  const base = getBaseCodes(length, effectiveRepeats);
  if (!rule || !rule.kind || rule.kind === 'none') return base;
  return base.filter((c) => matchesVaultRule(c, rule));
}
