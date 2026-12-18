import { getRulePool, matchesVaultRule } from './rules.ts';
import { clueMatchesCode, getRedactedIndices, solvePuzzle } from './solver.ts';
import type {
  Clue,
  DeductionStep,
  DifficultyLabel,
  HumanGrade,
  HumanGradeMetrics,
  PuzzleInput,
  TechniqueId,
  VaultRule,
} from './types.ts';

interface BoardState {
  length: number;
  allowRepeats: boolean;
  rule: VaultRule | null;
  slotAllowed: boolean[][];
  minCount: number[];
  maxCount: number[];
  suspectLiars: Set<number>;
}

const TECHNIQUE_RANK: Record<TechniqueId, number> = {
  zero_placed_slot_ban: 1,
  zero_hit_kill: 1,
  visible_budget_bounds: 2,
  placed_and_wrongpos_slot_logic: 2,
  global_count_closure: 2,
  rule_propagation: 3,
  rule_endgame_filter: 4,
  pairwise_diff: 5,
  budget_partition: 6,
  liar_direct_clash: 7,
  liar_triple_clash: 8,
  liar_hypothesis_test: 9,
  branch_assumption: 10,
  fallback_enumeration: 11,
};

function createInitialState(
  length: number,
  allowRepeats: boolean,
  rule: VaultRule | null,
  clues: readonly Clue[],
  hasLiar: boolean
): BoardState {
  const maxPerDigit = !allowRepeats ? 1 : rule?.kind === 'twin' ? 2 : length;
  const slotAllowed: boolean[][] = Array.from({ length }, () =>
    Array.from({ length: 10 }, () => true)
  );
  const minCount = Array.from({ length: 10 }, () => 0);
  const maxCount = Array.from({ length: 10 }, () => maxPerDigit);
  const suspectLiars = new Set<number>();
  if (hasLiar) {
    for (let i = 0; i < clues.length; i++) {
      const c = clues[i]!;
      if (!c.isBonus && !c.verified) suspectLiars.add(i);
    }
  }
  return { length, allowRepeats, rule, slotAllowed, minCount, maxCount, suspectLiars };
}

function cloneState(s: BoardState): BoardState {
  return {
    length: s.length,
    allowRepeats: s.allowRepeats,
    rule: s.rule,
    slotAllowed: s.slotAllowed.map((row) => row.slice()),
    minCount: s.minCount.slice(),
    maxCount: s.maxCount.slice(),
    suspectLiars: new Set(s.suspectLiars),
  };
}

function getSlotCandidates(s: BoardState, pos: number): number[] {
  const out: number[] = [];
  const row = s.slotAllowed[pos]!;
  for (let d = 0; d <= 9; d++) {
    if (row[d]) out.push(d);
  }
  return out;
}

function getAvailableSlotsForDigit(s: BoardState, d: number): number[] {
  const out: number[] = [];
  for (let pos = 0; pos < s.length; pos++) {
    if (s.slotAllowed[pos]![d]) out.push(pos);
  }
  return out;
}

function isSolvedState(s: BoardState): boolean {
  for (let pos = 0; pos < s.length; pos++) {
    let count = 0;
    for (let d = 0; d <= 9; d++) {
      if (s.slotAllowed[pos]![d]) count++;
    }
    if (count !== 1) return false;
  }
  return true;
}

function extractSolution(s: BoardState): number[] | null {
  if (!isSolvedState(s)) return null;
  const code: number[] = [];
  for (let pos = 0; pos < s.length; pos++) {
    const row = s.slotAllowed[pos]!;
    let chosen = -1;
    for (let d = 0; d <= 9; d++) {
      if (row[d]) {
        chosen = d;
        break;
      }
    }
    if (chosen < 0) return null;
    code.push(chosen);
  }
  return code;
}

function banSlotDigit(s: BoardState, pos: number, d: number): boolean {
  if (!s.slotAllowed[pos]![d]) return false;
  s.slotAllowed[pos]![d] = false;
  return true;
}

function fixSlotDigit(s: BoardState, pos: number, d: number): { changed: boolean; contradiction: boolean } {
  const row = s.slotAllowed[pos]!;
  if (!row[d]) return { changed: false, contradiction: true };
  let changed = false;
  for (let x = 0; x <= 9; x++) {
    if (x !== d && row[x]) {
      row[x] = false;
      changed = true;
    }
  }
  return { changed, contradiction: false };
}

function setMinCount(s: BoardState, d: number, val: number): { changed: boolean; contradiction: boolean } {
  if (val > s.maxCount[d]!) return { changed: false, contradiction: true };
  if (val > s.minCount[d]!) {
    s.minCount[d] = val;
    return { changed: true, contradiction: false };
  }
  return { changed: false, contradiction: false };
}

function setMaxCount(s: BoardState, d: number, val: number): { changed: boolean; contradiction: boolean } {
  if (val < s.minCount[d]!) return { changed: false, contradiction: true };
  let changed = false;
  if (val < s.maxCount[d]!) {
    s.maxCount[d] = val;
    changed = true;
  }
  if (s.maxCount[d] === 0) {
    for (let pos = 0; pos < s.length; pos++) {
      if (banSlotDigit(s, pos, d)) changed = true;
    }
  }
  return { changed, contradiction: false };
}

function codeFitsBoard(code: readonly number[], s: BoardState): boolean {
  const freq = new Uint8Array(10);
  for (let pos = 0; pos < s.length; pos++) {
    const d = code[pos]!;
    if (!s.slotAllowed[pos]![d]) return false;
    freq[d]!++;
  }
  for (let d = 0; d <= 9; d++) {
    if (freq[d]! < s.minCount[d]! || freq[d]! > s.maxCount[d]!) return false;
  }
  return true;
}

function enumerateBoardCandidates(
  s: BoardState,
  limit: number
): { list: number[][]; exceeded: boolean; ruleRejected: number } {
  const list: number[][] = [];
  const current = new Array<number>(s.length);
  const used = new Uint8Array(10);
  let exceeded = false;
  let ruleRejected = 0;

  // Quick lower/upper count feasibility bound
  let sumMin = 0;
  for (let d = 0; d <= 9; d++) sumMin += s.minCount[d]!;
  if (sumMin > s.length) return { list, exceeded: false, ruleRejected: 0 };

  function dfs(pos: number, remSlots: number, neededMinSum: number): void {
    if (exceeded) return;
    if (pos === s.length) {
      if (neededMinSum !== 0) return;
      const candidate = current.slice();
      if (s.rule && s.rule.kind !== 'none' && !matchesVaultRule(candidate, s.rule)) {
        ruleRejected++;
        return;
      }
      list.push(candidate);
      if (list.length > limit) exceeded = true;
      return;
    }
    if (neededMinSum > remSlots) return;
    const row = s.slotAllowed[pos]!;
    for (let d = 0; d <= 9; d++) {
      if (!row[d]) continue;
      if (used[d]! >= s.maxCount[d]!) continue;
      const wasBelowMin = used[d]! < s.minCount[d]!;
      used[d]!++;
      current[pos] = d;
      dfs(pos + 1, remSlots - 1, neededMinSum - (wasBelowMin ? 1 : 0));
      used[d]!--;
      if (exceeded) return;
    }
  }

  dfs(0, s.length, sumMin);
  return { list, exceeded, ruleRejected };
}

function intersectCandidatesIntoBoard(
  s: BoardState,
  candidates: readonly number[][]
): { changed: boolean; contradiction: boolean } {
  if (candidates.length === 0) return { changed: false, contradiction: true };
  let changed = false;

  const allowedPos: boolean[][] = Array.from({ length: s.length }, () =>
    Array.from({ length: 10 }, () => false)
  );
  const minSeen = Array.from({ length: 10 }, () => s.length);
  const maxSeen = Array.from({ length: 10 }, () => 0);
  const freq = new Uint8Array(10);

  for (let c = 0; c < candidates.length; c++) {
    const code = candidates[c]!;
    freq.fill(0);
    for (let pos = 0; pos < s.length; pos++) {
      const d = code[pos]!;
      allowedPos[pos]![d] = true;
      freq[d]!++;
    }
    for (let d = 0; d <= 9; d++) {
      if (freq[d]! < minSeen[d]!) minSeen[d] = freq[d]!;
      if (freq[d]! > maxSeen[d]!) maxSeen[d] = freq[d]!;
    }
  }

  for (let pos = 0; pos < s.length; pos++) {
    for (let d = 0; d <= 9; d++) {
      if (s.slotAllowed[pos]![d] && !allowedPos[pos]![d]) {
        s.slotAllowed[pos]![d] = false;
        changed = true;
      }
    }
  }
  for (let d = 0; d <= 9; d++) {
    const rMin = setMinCount(s, d, minSeen[d]!);
    if (rMin.contradiction) return { changed, contradiction: true };
    if (rMin.changed) changed = true;
    const rMax = setMaxCount(s, d, maxSeen[d]!);
    if (rMax.contradiction) return { changed, contradiction: true };
    if (rMax.changed) changed = true;
  }

  return { changed, contradiction: false };
}

function getHonestClueIndices(s: BoardState, clues: readonly Clue[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < clues.length; i++) {
    if (!s.suspectLiars.has(i)) indices.push(i);
  }
  return indices;
}

function recordStep(
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics | null,
  layer: 1 | 2 | 3 | 4,
  technique: TechniqueId,
  summary: string
): void {
  if (trace) trace.push({ layer, technique, summary });
  if (!metrics) return;
  metrics.steps++;
  if (layer === 1) metrics.directSteps++;
  if (technique === 'pairwise_diff') metrics.pairwiseSteps++;
  if (technique === 'budget_partition') metrics.budgetPartitionSteps++;
  if (technique === 'rule_endgame_filter') metrics.ruleFilterSteps++;
}

/**
 * Layer 1: Direct single-clue, global scratchpad closure, and vault rule propagation.
 */
function runLayer1(
  s: BoardState,
  clues: readonly Clue[],
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics | null
): { contradiction: boolean } {
  const len = s.length;
  let changed = true;
  let guard = 0;

  while (changed && guard < 40) {
    changed = false;
    guard++;

    // 1A. Global domain / count invariants
    let sumMin = 0;
    let sumMax = 0;
    for (let pos = 0; pos < len; pos++) {
      const cands = getSlotCandidates(s, pos);
      if (cands.length === 0) return { contradiction: true };
    }

    const lockedCounts = Array.from({ length: 10 }, () => 0);
    for (let pos = 0; pos < len; pos++) {
      const cands = getSlotCandidates(s, pos);
      if (cands.length === 1) lockedCounts[cands[0]!]!++;
    }

    for (let d = 0; d <= 9; d++) {
      if (lockedCounts[d]! > s.minCount[d]!) {
        const res = setMinCount(s, d, lockedCounts[d]!);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) {
          changed = true;
          recordStep(trace, metrics, 1, 'global_count_closure', `Naked single forces ${d}`);
        }
      }
      const avail = getAvailableSlotsForDigit(s, d);
      if (avail.length < s.minCount[d]!) return { contradiction: true };
      if (avail.length < s.maxCount[d]!) {
        const res = setMaxCount(s, d, avail.length);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) changed = true;
      }
      if (avail.length === s.minCount[d]! && s.minCount[d]! > 0) {
        let lockedAny = false;
        for (const pos of avail) {
          const res = fixSlotDigit(s, pos, d);
          if (res.contradiction) return { contradiction: true };
          if (res.changed) lockedAny = true;
        }
        if (lockedAny) {
          changed = true;
          recordStep(
            trace,
            metrics,
            1,
            'global_count_closure',
            `Hidden single locks digit ${d} into ${avail.map((p) => `D${p + 1}`).join(', ')}`
          );
        }
      }
      sumMin += s.minCount[d]!;
      sumMax += s.maxCount[d]!;
    }

    if (sumMin > len || sumMax < len) return { contradiction: true };
    if (sumMin === len) {
      let clamped = false;
      for (let d = 0; d <= 9; d++) {
        const res = setMaxCount(s, d, s.minCount[d]!);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) clamped = true;
      }
      if (clamped) {
        changed = true;
        recordStep(trace, metrics, 1, 'global_count_closure', 'All digit counts accounted for; remaining digits ruled out');
      }
    }
    if (sumMax === len) {
      let clamped = false;
      for (let d = 0; d <= 9; d++) {
        const res = setMinCount(s, d, s.maxCount[d]!);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) clamped = true;
      }
      if (clamped) {
        changed = true;
        recordStep(trace, metrics, 1, 'global_count_closure', 'Only exact remaining digits can fill the lock');
      }
    }

    // 1B. Rule-specific direct propagation (Twin & Ascending)
    if (s.rule?.kind === 'twin') {
      let pairDigit = -1;
      let distinctIn = 0;
      for (let d = 0; d <= 9; d++) {
        if (s.minCount[d]! >= 2) {
          if (pairDigit >= 0 || s.minCount[d]! > 2) return { contradiction: true };
          pairDigit = d;
        }
        if (s.minCount[d]! >= 1) distinctIn++;
      }
      if (distinctIn > len - 1) return { contradiction: true };
      if (pairDigit >= 0) {
        for (let d = 0; d <= 9; d++) {
          if (d !== pairDigit) {
            const res = setMaxCount(s, d, 1);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) {
              changed = true;
              recordStep(trace, metrics, 1, 'rule_propagation', `Twin pair ${pairDigit} found; all other digits capped at 1`);
            }
          }
        }
      }
      if (distinctIn === len - 1) {
        let pruned = false;
        for (let d = 0; d <= 9; d++) {
          if (s.minCount[d]! === 0) {
            const res = setMaxCount(s, d, 0);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) pruned = true;
          }
        }
        if (pruned) {
          changed = true;
          recordStep(trace, metrics, 1, 'rule_propagation', `${len - 1} distinct Twin Lock digits found; all others eliminated`);
        }
      }
    } else if (s.rule?.kind === 'ascending') {
      for (let pos = 1; pos < len; pos++) {
        const prev = getSlotCandidates(s, pos - 1);
        const cur = getSlotCandidates(s, pos);
        if (prev.length === 0 || cur.length === 0) return { contradiction: true };
        const minPrev = prev[0]!;
        let pruned = false;
        for (const d of cur) {
          if (d <= minPrev && banSlotDigit(s, pos, d)) pruned = true;
        }
        if (pruned) changed = true;
      }
      for (let pos = len - 2; pos >= 0; pos--) {
        const next = getSlotCandidates(s, pos + 1);
        const cur = getSlotCandidates(s, pos);
        if (next.length === 0 || cur.length === 0) return { contradiction: true };
        const maxNext = next[next.length - 1]!;
        let pruned = false;
        for (const d of cur) {
          if (d >= maxNext && banSlotDigit(s, pos, d)) pruned = true;
        }
        if (pruned) changed = true;
      }
      const definiteDigits: number[] = [];
      for (let d = 0; d <= 9; d++) {
        if (s.minCount[d]! >= 1) definiteDigits.push(d);
      }
      if (definiteDigits.length === len) {
        let lockedOrder = false;
        for (let pos = 0; pos < len; pos++) {
          const res = fixSlotDigit(s, pos, definiteDigits[pos]!);
          if (res.contradiction) return { contradiction: true };
          if (res.changed) lockedOrder = true;
        }
        if (lockedOrder) {
          changed = true;
          recordStep(
            trace,
            metrics,
            1,
            'rule_propagation',
            `Ascending rule orders digits {${definiteDigits.join(',')}} -> ${definiteDigits.join('')}`
          );
        }
      }
    }

    // 1C. Single-clue propagation over all currently honest clues
    const honestIndices = getHonestClueIndices(s, clues);
    for (const cIdx of honestIndices) {
      const clue = clues[cIdx]!;
      const rIndices = getRedactedIndices(clue);
      const q = rIndices.length;
      const rSet = new Set(rIndices);
      const total = clue.ambiguous ? (clue.total ?? clue.placed + clue.wrongPos) : clue.placed + clue.wrongPos;

      const visCount = Array.from({ length: 10 }, () => 0);
      for (let pos = 0; pos < len; pos++) {
        if (!rSet.has(pos)) visCount[clue.digits[pos]!]!++;
      }

      // 0 placed -> ban every visible digit from its shown slot
      if (!clue.ambiguous && clue.placed === 0) {
        let bannedAny = false;
        for (let pos = 0; pos < len; pos++) {
          if (rSet.has(pos)) continue;
          const g = clue.digits[pos]!;
          if (banSlotDigit(s, pos, g)) bannedAny = true;
        }
        if (bannedAny) {
          changed = true;
          recordStep(
            trace,
            metrics,
            1,
            'zero_placed_slot_ban',
            `Clue ${cIdx + 1} (0 placed) bans visible digits from shown slots`
          );
        }
      }

      // Exact wrongPos === 0 without '?' allows cross-position bans when maxCount[g] <= visCount[g]
      if (!clue.ambiguous && clue.wrongPos === 0 && q === 0) {
        let crossBanned = false;
        for (let d = 0; d <= 9; d++) {
          if (visCount[d]! === 0 || s.maxCount[d]! > visCount[d]!) continue;
          for (let pos = 0; pos < len; pos++) {
            if (clue.digits[pos] !== d && banSlotDigit(s, pos, d)) {
              crossBanned = true;
            }
          }
        }
        if (crossBanned) {
          changed = true;
          recordStep(
            trace,
            metrics,
            1,
            'placed_and_wrongpos_slot_logic',
            `Clue ${cIdx + 1} (0 wrong pos) restricts visible digits to shown slots`
          );
        }
      }

      // Placed-slot upper/lower saturation (non-ambiguous)
      if (!clue.ambiguous) {
        const candVisSlots: number[] = [];
        let lockedVisPlaced = 0;
        for (let pos = 0; pos < len; pos++) {
          if (rSet.has(pos)) continue;
          const g = clue.digits[pos]!;
          if (s.slotAllowed[pos]![g]) {
            candVisSlots.push(pos);
            if (getSlotCandidates(s, pos).length === 1) lockedVisPlaced++;
          }
        }
        if (lockedVisPlaced > clue.placed || candVisSlots.length + q < clue.placed) {
          return { contradiction: true };
        }
        if (lockedVisPlaced === clue.placed && candVisSlots.length > lockedVisPlaced) {
          let bannedAny = false;
          for (const pos of candVisSlots) {
            if (getSlotCandidates(s, pos).length > 1 && banSlotDigit(s, pos, clue.digits[pos]!)) {
              bannedAny = true;
            }
          }
          if (bannedAny) {
            changed = true;
            recordStep(
              trace,
              metrics,
              1,
              'placed_and_wrongpos_slot_logic',
              `Clue ${cIdx + 1} (${clue.placed} placed) already satisfied; bans other positions`
            );
          }
        } else if (candVisSlots.length === clue.placed - q && candVisSlots.length > lockedVisPlaced) {
          let fixedAny = false;
          for (const pos of candVisSlots) {
            const res = fixSlotDigit(s, pos, clue.digits[pos]!);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) fixedAny = true;
          }
          if (fixedAny) {
            changed = true;
            recordStep(
              trace,
              metrics,
              1,
              'placed_and_wrongpos_slot_logic',
              `Clue ${cIdx + 1} forces placed digit(s) at ${candVisSlots.map((p) => `D${p + 1}`).join(', ')}`
            );
          }
        }
      }

      // Universal visible hit budget bounds (handles distinct, repeats, ambiguous, and 0/1/2 '?')
      let visMinSum = 0;
      let visMaxSum = 0;
      for (let d = 0; d <= 9; d++) {
        const vc = visCount[d]!;
        if (vc === 0) continue;
        visMinSum += vc < s.minCount[d]! ? vc : s.minCount[d]!;
        visMaxSum += vc < s.maxCount[d]! ? vc : s.maxCount[d]!;
      }

      if (visMinSum > total || visMaxSum + q < total) {
        return { contradiction: true };
      }

      if (total === 0 && q === 0) {
        let killed = false;
        for (let d = 0; d <= 9; d++) {
          if (visCount[d]! > 0) {
            const res = setMaxCount(s, d, 0);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) killed = true;
          }
        }
        if (killed) {
          changed = true;
          recordStep(trace, metrics, 1, 'zero_hit_kill', `Clue ${cIdx + 1} (None right) eliminates all digits`);
        }
      } else {
        for (let d = 0; d <= 9; d++) {
          const vc = visCount[d]!;
          if (vc === 0) continue;

          const selfMin = vc < s.minCount[d]! ? vc : s.minCount[d]!;
          const selfMax = vc < s.maxCount[d]! ? vc : s.maxCount[d]!;
          const otherVisMin = visMinSum - selfMin;
          const otherVisMax = visMaxSum - selfMax;

          const forcedMin = total - q - otherVisMax;
          if (forcedMin > s.minCount[d]!) {
            const res = setMinCount(s, d, forcedMin);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) {
              changed = true;
              recordStep(
                trace,
                metrics,
                1,
                'visible_budget_bounds',
                `Clue ${cIdx + 1} hit budget forces minCount[${d}] >= ${forcedMin}`
              );
            }
          }

          const capMax = total - otherVisMin;
          if (capMax < vc && capMax < s.maxCount[d]!) {
            const res = setMaxCount(s, d, capMax);
            if (res.contradiction) return { contradiction: true };
            if (res.changed) {
              changed = true;
              const tech: TechniqueId = total === 0 ? 'zero_hit_kill' : 'visible_budget_bounds';
              recordStep(
                trace,
                metrics,
                1,
                tech,
                `Clue ${cIdx + 1} hit saturation caps maxCount[${d}] <= ${capMax}`
              );
            }
          }
        }
      }
    }

    // 1D. Honest full-clue check & Vault Rule endgame filtering on small candidate sets (<= 64)
    if (!changed && !isSolvedState(s)) {
      const hasActiveRule = Boolean(s.rule && s.rule.kind !== 'none');
      const enumRes = enumerateBoardCandidates(s, 64);
      if (!enumRes.exceeded) {
        if (enumRes.list.length === 0) return { contradiction: true };

        // Filter candidates against all honest clues + rule
        const survivors: number[][] = [];
        for (const cand of enumRes.list) {
          let ok = true;
          for (const cIdx of honestIndices) {
            if (!clueMatchesCode(cand, clues[cIdx]!, s.allowRepeats)) {
              ok = false;
              break;
            }
          }
          if (ok) survivors.push(cand);
        }
        if (survivors.length === 0) return { contradiction: true };

        if (survivors.length < enumRes.list.length || hasActiveRule) {
          const inter = intersectCandidatesIntoBoard(s, survivors);
          if (inter.contradiction) return { contradiction: true };
          if (inter.changed) {
            changed = true;
            if (hasActiveRule && metrics) {
              metrics.ruleEliminations += enumRes.ruleRejected;
            }
            recordStep(
              trace,
              metrics,
              1,
              hasActiveRule ? 'rule_endgame_filter' : 'global_count_closure',
              `${hasActiveRule ? 'Rule + clue endgame' : 'Clue endgame'} narrows ${enumRes.list.length} candidates -> ${survivors.length}`
            );
          }
        }
      }
    }
  }

  return { contradiction: false };
}

interface UndecidedSummary {
  clueIndex: number;
  clue: Clue;
  q: number;
  undecided: number[];
  undecidedSet: Set<number>;
  minRem: number;
  maxRem: number;
}

function buildDistinctClueSummaries(
  s: BoardState,
  clues: readonly Clue[]
): UndecidedSummary[] {
  const summaries: UndecidedSummary[] = [];
  const honest = getHonestClueIndices(s, clues);

  for (const cIdx of honest) {
    const clue = clues[cIdx]!;
    const rIndices = getRedactedIndices(clue);
    const rSet = new Set(rIndices);
    const visibleDigits: number[] = [];
    for (let pos = 0; pos < s.length; pos++) {
      if (!rSet.has(pos)) visibleDigits.push(clue.digits[pos]!);
    }
    // Pairwise set reasoning requires distinct visible digits and boolean IN/OUT (allowRepeats=false)
    if (new Set(visibleDigits).size !== visibleDigits.length) continue;

    let defCount = 0;
    const undecided: number[] = [];
    for (const d of visibleDigits) {
      if (s.minCount[d]! === 1) defCount++;
      else if (s.maxCount[d]! === 1 && s.minCount[d]! === 0) undecided.push(d);
    }
    const total = clue.ambiguous ? (clue.total ?? clue.placed + clue.wrongPos) : clue.placed + clue.wrongPos;
    const maxRem = total - defCount;
    const minRem = total - rIndices.length - defCount;
    if (undecided.length === 0) continue;

    summaries.push({
      clueIndex: cIdx,
      clue,
      q: rIndices.length,
      undecided,
      undecidedSet: new Set(undecided),
      minRem,
      maxRem,
    });
  }

  return summaries;
}

/**
 * Layer 2: Pairwise differences, disjoint saturation, and 2-clue budget partitions.
 */
function runLayer2Once(
  s: BoardState,
  clues: readonly Clue[],
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics | null
): { changed: boolean; contradiction: boolean } {
  if (s.allowRepeats) return { changed: false, contradiction: false };

  const summaries = buildDistinctClueSummaries(s, clues);
  const allUndecided: number[] = [];
  let decidedCount = 0;
  for (let d = 0; d <= 9; d++) {
    if (s.minCount[d]! === 1) decidedCount++;
    else if (s.maxCount[d]! === 1 && s.minCount[d]! === 0) allUndecided.push(d);
  }
  const remNeeded = s.length - decidedCount;

  // 2.0 Single-clue complement pigeonhole (exact q=0 clue leaves exact deficit outside)
  for (let a = 0; a < summaries.length; a++) {
    const A = summaries[a]!;
    if (A.q > 0) continue;
    const deficit = remNeeded - A.maxRem;
    if (deficit <= 0) continue;
    const outside = allUndecided.filter((d) => !A.undecidedSet.has(d));
    if (outside.length < deficit) return { changed: false, contradiction: true };
    if (outside.length === deficit) {
      let forced = false;
      for (const d of outside) {
        const res = setMinCount(s, d, 1);
        if (res.contradiction) return { changed: true, contradiction: true };
        if (res.changed) forced = true;
      }
      if (forced) {
        recordStep(
          trace,
          metrics,
          2,
          'pairwise_diff',
          `Clue ${A.clueIndex + 1} leaves only {${outside.join(',')}} outside for ${deficit} remaining digit(s)`
        );
        return { changed: true, contradiction: false };
      }
    }
  }

  // 2A. Pairwise set diff + disjoint pair saturation + disjoint complement pigeonhole
  const applyPairDiff = (
    winner: UndecidedSummary,
    loser: UndecidedSummary,
    onlyWinner: number[],
    onlyLoser: number[]
  ): { changed: boolean; contradiction: boolean } | null => {
    if (onlyWinner.length === 0 || winner.minRem - loser.maxRem !== onlyWinner.length) {
      return null;
    }
    let mutated = false;
    for (const d of onlyWinner) {
      const res = setMinCount(s, d, 1);
      if (res.contradiction) return { changed: true, contradiction: true };
      if (res.changed) mutated = true;
    }
    for (const d of onlyLoser) {
      const res = setMaxCount(s, d, 0);
      if (res.contradiction) return { changed: true, contradiction: true };
      if (res.changed) mutated = true;
    }
    if (mutated) {
      recordStep(
        trace,
        metrics,
        2,
        'pairwise_diff',
        `Clue ${winner.clueIndex + 1} vs ${loser.clueIndex + 1} forces {${onlyWinner.join(',')}} IN${onlyLoser.length ? ` and {${onlyLoser.join(',')}} OUT` : ''}`
      );
      return { changed: true, contradiction: false };
    }
    return null;
  };

  for (let a = 0; a < summaries.length; a++) {
    const A = summaries[a]!;
    for (let b = a + 1; b < summaries.length; b++) {
      const B = summaries[b]!;
      const onlyA = A.undecided.filter((d) => !B.undecidedSet.has(d));
      const onlyB = B.undecided.filter((d) => !A.undecidedSet.has(d));
      const interCount = A.undecided.length - onlyA.length;

      // Disjoint pair hits fill entire remaining secret budget -> all outside undecided digits OUT
      if (interCount === 0 && A.minRem + B.minRem === remNeeded && A.minRem > 0 && B.minRem > 0) {
        let killed = false;
        for (let d = 0; d <= 9; d++) {
          if (
            s.minCount[d]! === 0 &&
            s.maxCount[d]! > 0 &&
            !A.undecidedSet.has(d) &&
            !B.undecidedSet.has(d)
          ) {
            const res = setMaxCount(s, d, 0);
            if (res.contradiction) return { changed: true, contradiction: true };
            if (res.changed) killed = true;
          }
        }
        if (killed) {
          recordStep(
            trace,
            metrics,
            2,
            'pairwise_diff',
            `Disjoint Clues ${A.clueIndex + 1} + ${B.clueIndex + 1} fill remaining ${remNeeded} digits; outside digits eliminated`
          );
          return { changed: true, contradiction: false };
        }
      }

      // Disjoint q=0 pair leaves exact deficit outside -> all outside undecided digits IN
      if (interCount === 0 && A.q === 0 && B.q === 0) {
        const deficit = remNeeded - (A.maxRem + B.maxRem);
        if (deficit > 0) {
          const outside = allUndecided.filter((d) => !A.undecidedSet.has(d) && !B.undecidedSet.has(d));
          if (outside.length < deficit) return { changed: false, contradiction: true };
          if (outside.length === deficit) {
            let forced = false;
            for (const d of outside) {
              const res = setMinCount(s, d, 1);
              if (res.contradiction) return { changed: true, contradiction: true };
              if (res.changed) forced = true;
            }
            if (forced) {
              recordStep(
                trace,
                metrics,
                2,
                'pairwise_diff',
                `Disjoint Clues ${A.clueIndex + 1} + ${B.clueIndex + 1} cap at ${A.maxRem + B.maxRem} hits, forcing outside {${outside.join(',')}} IN`
              );
              return { changed: true, contradiction: false };
            }
          }
        }
      }

      // Difference saturation (works even with '?' via minRemA - maxRemB === |onlyA|)
      const diffAB = applyPairDiff(A, B, onlyA, onlyB);
      if (diffAB) return diffAB;
      const diffBA = applyPairDiff(B, A, onlyB, onlyA);
      if (diffBA) return diffBA;
    }
  }

  // 2B. Budget Partition: U_A covered by disjoint intersections with B and C whose maxRem sum equals minRemA
  for (let a = 0; a < summaries.length; a++) {
    const A = summaries[a]!;
    if (A.undecided.length < 2 || A.minRem <= 0) continue;

    for (let b = 0; b < summaries.length; b++) {
      if (b === a) continue;
      const B = summaries[b]!;
      const inB = A.undecided.filter((d) => B.undecidedSet.has(d));
      if (inB.length === 0 || inB.length === A.undecided.length) continue;

      for (let c = b + 1; c < summaries.length; c++) {
        if (c === a) continue;
        const C = summaries[c]!;
        const inC = A.undecided.filter((d) => C.undecidedSet.has(d));
        if (inC.length === 0) continue;

        // Soundness requirement: inB and inC partition A.undecided without overlap
        if (inB.length + inC.length !== A.undecided.length) continue;
        const inBSet = new Set(inB);
        if (inC.some((d) => inBSet.has(d))) continue;

        if (B.maxRem + C.maxRem < A.minRem) {
          return { changed: false, contradiction: true };
        }
        if (B.maxRem + C.maxRem !== A.minRem) continue;

        // Tight equality forces every digit outside A inside B and C to be OUT
        const outB = B.undecided.filter((d) => !A.undecidedSet.has(d));
        const outC = C.undecided.filter((d) => !A.undecidedSet.has(d));
        const toKill = [...new Set([...outB, ...outC])];
        if (toKill.length === 0) continue;

        let mutated = false;
        for (const d of toKill) {
          const res = setMaxCount(s, d, 0);
          if (res.contradiction) return { changed: true, contradiction: true };
          if (res.changed) mutated = true;
        }
        if (mutated) {
          recordStep(
            trace,
            metrics,
            2,
            'budget_partition',
            `Clue ${A.clueIndex + 1} (${A.minRem} hits) splits cleanly across Clues ${B.clueIndex + 1} & ${C.clueIndex + 1}, eliminating {${toKill.join(',')}}`
          );
          return { changed: true, contradiction: false };
        }
      }
    }
  }

  return { changed: false, contradiction: false };
}

function propagateLayers1And2(
  s: BoardState,
  clues: readonly Clue[],
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics | null
): { contradiction: boolean } {
  let guard = 0;
  while (guard < 30) {
    guard++;
    const l1 = runLayer1(s, clues, trace, metrics);
    if (l1.contradiction) return { contradiction: true };
    if (isSolvedState(s)) return { contradiction: false };

    const l2 = runLayer2Once(s, clues, trace, metrics);
    if (l2.contradiction) return { contradiction: true };
    if (!l2.changed) break;
  }
  return { contradiction: false };
}

function filterPoolForClueSubset(
  pool: readonly number[][],
  clues: readonly Clue[],
  allowRepeats: boolean
): number[][] {
  let cur = pool;
  for (let i = 0; i < clues.length; i++) {
    const clue = clues[i]!;
    const next: number[][] = [];
    for (let j = 0; j < cur.length; j++) {
      const code = cur[j]!;
      if (clueMatchesCode(code, clue, allowRepeats)) next.push(code);
    }
    cur = next;
    if (cur.length === 0) break;
  }
  return cur as number[][];
}

/**
 * Layer 3: Contradiction-driven liar unmasking (2-row, 3-row intersection, then suspect hypothesis testing).
 */
function runLayer3LiarDetection(
  s: BoardState,
  clues: readonly Clue[],
  pool: readonly number[][],
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics
): { contradiction: boolean } {
  if (s.suspectLiars.size <= 1) return { contradiction: false };

  const verifiedIndices: number[] = [];
  for (let i = 0; i < clues.length; i++) {
    if (clues[i]!.isBonus || clues[i]!.verified) verifiedIndices.push(i);
  }
  const verifiedClues = verifiedIndices.map((i) => clues[i]!);
  const basePool = verifiedClues.length > 0 ? filterPoolForClueSubset(pool, verifiedClues, s.allowRepeats) : pool;

  const suspects = [...s.suspectLiars];

  // 3A. Direct 2-row contradictions (k = 2)
  const pairSurvivors = new Map<string, number[][]>();
  let recordedPair = false;
  for (let a = 0; a < suspects.length; a++) {
    const i = suspects[a]!;
    const remI = filterPoolForClueSubset(basePool, [clues[i]!], s.allowRepeats);
    for (let b = a + 1; b < suspects.length; b++) {
      const j = suspects[b]!;
      const remIJ = filterPoolForClueSubset(remI, [clues[j]!], s.allowRepeats);
      pairSurvivors.set(`${i},${j}`, remIJ);
      if (remIJ.length === 0) {
        const prevSize = s.suspectLiars.size;
        for (const x of [...s.suspectLiars]) {
          if (x !== i && x !== j) s.suspectLiars.delete(x);
        }
        metrics.liarClashOrder = metrics.liarClashOrder === 0 ? 2 : Math.min(metrics.liarClashOrder, 2);
        if (s.suspectLiars.size < prevSize || (prevSize === 2 && !recordedPair)) {
          recordedPair = true;
          recordStep(
            trace,
            metrics,
            3,
            'liar_direct_clash',
            `Clues ${i + 1} & ${j + 1} directly contradict each other; liar isolated to {${[...s.suspectLiars].map((x) => x + 1).join(', ')}}`
          );
        }
      }
    }
  }

  // 3B. Minimal 3-row contradictions (k = 3) if still > 1 suspect
  if (s.suspectLiars.size > 1) {
    const curSuspects = [...s.suspectLiars];
    let recordedTriple = false;
    for (let a = 0; a < curSuspects.length; a++) {
      const i = curSuspects[a]!;
      for (let b = a + 1; b < curSuspects.length; b++) {
        const j = curSuspects[b]!;
        const remIJ =
          pairSurvivors.get(`${i},${j}`) ??
          filterPoolForClueSubset(basePool, [clues[i]!, clues[j]!], s.allowRepeats);
        if (remIJ.length === 0) continue;

        for (let c = b + 1; c < curSuspects.length; c++) {
          const k = curSuspects[c]!;
          const remIJK = filterPoolForClueSubset(remIJ, [clues[k]!], s.allowRepeats);
          if (remIJK.length === 0) {
            const keep = new Set([i, j, k]);
            const before = s.suspectLiars.size;
            for (const x of [...s.suspectLiars]) {
              if (!keep.has(x)) s.suspectLiars.delete(x);
            }
            if (metrics.liarClashOrder === 0 || metrics.liarClashOrder > 3) {
              metrics.liarClashOrder = 3;
            }
            if (s.suspectLiars.size < before || (before <= 3 && !recordedTriple)) {
              recordedTriple = true;
              recordStep(
                trace,
                metrics,
                3,
                'liar_triple_clash',
                `Clues ${i + 1}, ${j + 1}, ${k + 1} cannot all be honest; suspects narrowed to {${[...s.suspectLiars].map((x) => x + 1).join(', ')}}`
              );
            }
          }
        }
      }
    }
  }

  // 3C. Hypothesis test remaining suspects as "assume row i is the liar"
  if (s.suspectLiars.size > 1) {
    const remaining = [...s.suspectLiars];
    if (metrics.liarClashOrder === 0) metrics.liarClashOrder = Math.min(4, remaining.length);

    for (const suspect of remaining) {
      if (s.suspectLiars.size <= 1) break;
      metrics.liarHypotheses++;

      const hypState = cloneState(s);
      // Assume `suspect` is the ONLY liar -> all other rows are honest
      hypState.suspectLiars = new Set([suspect]);

      const prop = propagateLayers1And2(hypState, clues, null, null);
      let refutes = prop.contradiction;

      if (!refutes) {
        const honestClues = clues.filter((_, idx) => idx !== suspect);
        const rem = filterPoolForClueSubset(
          pool.filter((c) => codeFitsBoard(c, hypState)),
          honestClues,
          s.allowRepeats
        );
        if (rem.length === 0) refutes = true;
      }

      if (refutes) {
        s.suspectLiars.delete(suspect);
        recordStep(
          trace,
          metrics,
          3,
          'liar_hypothesis_test',
          `Assuming Clue ${suspect + 1} is the liar breaks the remaining clues -> Clue ${suspect + 1} is honest`
        );
      }
    }
  }

  if (s.suspectLiars.size === 0) return { contradiction: true };

  if (s.suspectLiars.size === 1) {
    // Re-propagate now that all other clues are confirmed honest
    return propagateLayers1And2(s, clues, trace, metrics);
  }

  return { contradiction: false };
}

function intersectBranchBoards(target: BoardState, branches: readonly BoardState[]): boolean {
  if (branches.length === 0) return false;
  let changed = false;

  for (let pos = 0; pos < target.length; pos++) {
    for (let d = 0; d <= 9; d++) {
      if (!target.slotAllowed[pos]![d]) continue;
      if (branches.every((b) => !b.slotAllowed[pos]![d])) {
        target.slotAllowed[pos]![d] = false;
        changed = true;
      }
    }
  }

  for (let d = 0; d <= 9; d++) {
    let minAcross = target.length;
    let maxAcross = 0;
    for (const b of branches) {
      if (b.minCount[d]! < minAcross) minAcross = b.minCount[d]!;
      if (b.maxCount[d]! > maxAcross) maxAcross = b.maxCount[d]!;
    }
    if (minAcross > target.minCount[d]!) {
      target.minCount[d] = minAcross;
      changed = true;
    }
    if (maxAcross < target.maxCount[d]!) {
      target.maxCount[d] = maxAcross;
      changed = true;
    }
  }

  return changed;
}

interface BranchChoice {
  label: string;
  children: { label: string; state: BoardState }[];
}

function pickBestHumanBranch(s: BoardState, clues: readonly Clue[]): BranchChoice | null {
  const honest = getHonestClueIndices(s, clues);

  // Prefer binary digit split (IN vs OUT, or min vs >= min+1) ranked by appearance in honest clues
  const digitWeight = Array.from({ length: 10 }, () => 0);
  for (const idx of honest) {
    const clue = clues[idx]!;
    const rSet = new Set(getRedactedIndices(clue));
    const seen = new Set<number>();
    for (let pos = 0; pos < s.length; pos++) {
      if (!rSet.has(pos)) seen.add(clue.digits[pos]!);
    }
    for (const d of seen) digitWeight[d]!++;
  }

  let bestDigit = -1;
  let bestScore = -Infinity;
  for (let d = 0; d <= 9; d++) {
    if (s.minCount[d]! < s.maxCount[d]!) {
      const avail = getAvailableSlotsForDigit(s, d).length;
      const score = digitWeight[d]! * 10 - avail;
      if (score > bestScore) {
        bestScore = score;
        bestDigit = d;
      }
    }
  }

  // Prefer smallest unresolved slot if it has <= 2 choices vs binary digit split when digit counts are already settled
  let bestSlot = -1;
  let bestSlotSize = 99;
  for (let pos = 0; pos < s.length; pos++) {
    const cands = getSlotCandidates(s, pos);
    if (cands.length >= 2 && cands.length < bestSlotSize) {
      bestSlotSize = cands.length;
      bestSlot = pos;
    }
  }

  if (bestSlot >= 0 && (bestSlotSize === 2 || bestDigit < 0)) {
    const cands = getSlotCandidates(s, bestSlot);
    return {
      label: `Split D${bestSlot + 1} in {${cands.join(',')}}`,
      children: cands.map((d) => {
        const child = cloneState(s);
        fixSlotDigit(child, bestSlot, d);
        return { label: `D${bestSlot + 1}=${d}`, state: child };
      }),
    };
  }

  if (bestDigit >= 0) {
    const curMin = s.minCount[bestDigit]!;
    const bLow = cloneState(s);
    setMaxCount(bLow, bestDigit, curMin);
    const bHigh = cloneState(s);
    setMinCount(bHigh, bestDigit, curMin + 1);
    return {
      label: curMin === 0 ? `Test digit ${bestDigit} OUT vs IN` : `Test count[${bestDigit}] = ${curMin} vs >= ${curMin + 1}`,
      children: [
        { label: curMin === 0 ? `${bestDigit} OUT` : `count[${bestDigit}]=${curMin}`, state: bLow },
        { label: curMin === 0 ? `${bestDigit} IN` : `count[${bestDigit}]>=${curMin + 1}`, state: bHigh },
      ],
    };
  }

  return null;
}

const MAX_BRANCH_DEPTH = 3;
const MAX_TOTAL_BRANCHES = 28;

function solveBranchRec(
  s: BoardState,
  clues: readonly Clue[],
  depth: number,
  trace: DeductionStep[] | null,
  metrics: HumanGradeMetrics
): { status: 'solved' | 'contradiction' | 'incomplete'; solution?: number[] } {
  const prop = propagateLayers1And2(s, clues, depth === 0 ? trace : null, depth === 0 ? metrics : null);
  if (prop.contradiction) return { status: 'contradiction' };

  const directSol = extractSolution(s);
  if (directSol) {
    const allHonestOk = getHonestClueIndices(s, clues).every((idx) =>
      clueMatchesCode(directSol, clues[idx]!, s.allowRepeats)
    );
    const ruleOk = !s.rule || s.rule.kind === 'none' || matchesVaultRule(directSol, s.rule);
    if (allHonestOk && ruleOk) return { status: 'solved', solution: directSol };
    return { status: 'contradiction' };
  }

  if (depth >= MAX_BRANCH_DEPTH || metrics.branchesTested >= MAX_TOTAL_BRANCHES) {
    return { status: 'incomplete' };
  }

  // If multiple suspects remain in a liar board, branch on suspect liar identity
  if (s.suspectLiars.size > 1) {
    const suspects = [...s.suspectLiars];
    const survivors: number[][] = [];
    let brokeEarly = false;
    for (const sup of suspects) {
      if (metrics.branchesTested >= MAX_TOTAL_BRANCHES) {
        brokeEarly = true;
        break;
      }
      metrics.branchesTested++;
      const child = cloneState(s);
      child.suspectLiars = new Set([sup]);
      const res = solveBranchRec(child, clues, depth + 1, trace, metrics);
      if (res.status === 'contradiction') {
        metrics.deadEnds++;
      } else if (res.status === 'solved' && res.solution) {
        survivors.push(res.solution);
      } else {
        return { status: 'incomplete' };
      }
    }
    if (brokeEarly) return { status: 'incomplete' };
    if (survivors.length === 0) return { status: 'contradiction' };
    if (survivors.length === 1) {
      metrics.maxBranchDepth = Math.max(metrics.maxBranchDepth, depth + 1);
      recordStep(trace, metrics, 4, 'branch_assumption', `Liar assumption resolves uniquely to ${survivors[0]!.join('')}`);
      return { status: 'solved', solution: survivors[0]! };
    }
    return { status: 'incomplete' };
  }

  const choice = pickBestHumanBranch(s, clues);
  if (!choice) return { status: 'incomplete' };

  const nextDepth = depth + 1;
  metrics.maxBranchDepth = Math.max(metrics.maxBranchDepth, nextDepth);
  if (depth === 0) {
    recordStep(trace, metrics, 4, 'branch_assumption', choice.label);
  }

  const survivingStates: BoardState[] = [];
  let foundSolution: number[] | null = null;
  let multipleSols = false;
  let incomplete = false;
  let brokeEarly = false;

  for (const child of choice.children) {
    if (metrics.branchesTested >= MAX_TOTAL_BRANCHES) {
      incomplete = true;
      brokeEarly = true;
      break;
    }
    metrics.branchesTested++;
    const res = solveBranchRec(child.state, clues, nextDepth, trace, metrics);
    if (res.status === 'contradiction') {
      metrics.deadEnds++;
    } else if (res.status === 'solved' && res.solution) {
      if (!foundSolution) {
        foundSolution = res.solution;
      } else if (foundSolution.join('') !== res.solution.join('')) {
        multipleSols = true;
      }
      survivingStates.push(child.state);
    } else {
      incomplete = true;
      survivingStates.push(child.state);
    }
  }

  if (survivingStates.length === 0) {
    return brokeEarly ? { status: 'incomplete' } : { status: 'contradiction' };
  }
  if (!incomplete && !multipleSols && foundSolution) {
    return { status: 'solved', solution: foundSolution };
  }

  if (!brokeEarly && depth === 0 && survivingStates.length > 0) {
    // Commit any intersection forced by surviving branches and continue at root if helpful
    const mutated = intersectBranchBoards(s, survivingStates);
    if (mutated) {
      const again = solveBranchRec(s, clues, depth, trace, metrics);
      if (again.status === 'solved') return again;
    }
  }

  return { status: 'incomplete' };
}

function hardestTechniqueFromTrace(
  trace: readonly DeductionStep[],
  metrics: HumanGradeMetrics
): TechniqueId {
  let best: TechniqueId = trace[0]?.technique ?? 'zero_placed_slot_ban';
  let bestRank = TECHNIQUE_RANK[best];
  for (const step of trace) {
    const r = TECHNIQUE_RANK[step.technique];
    if (r > bestRank) {
      bestRank = r;
      best = step.technique;
    }
  }
  if (metrics.unsolvedShallow && bestRank < TECHNIQUE_RANK.fallback_enumeration) {
    return 'fallback_enumeration';
  }
  return best;
}

function computeHumanScore(
  hardest: TechniqueId,
  trace: readonly DeductionStep[],
  m: HumanGradeMetrics
): { score: number; tier: 1 | 2 | 3 | 4 | 5; label: DifficultyLabel } {
  const tierBase: Record<TechniqueId, number> = {
    zero_placed_slot_ban: 12,
    zero_hit_kill: 14,
    visible_budget_bounds: 18,
    placed_and_wrongpos_slot_logic: 20,
    global_count_closure: 22,
    rule_propagation: 26,
    rule_endgame_filter: 34,
    pairwise_diff: 36,
    budget_partition: 48,
    liar_direct_clash: 54,
    liar_triple_clash: 60,
    liar_hypothesis_test: 64,
    branch_assumption: 42,
    fallback_enumeration: 92,
  };

  let score = tierBase[hardest];
  for (const step of trace) {
    if (tierBase[step.technique] > score) score = tierBase[step.technique];
  }

  // Cognitive work & search friction
  score += Math.min(10, Math.round(Math.log2(Math.max(1, m.steps)) * 2.0));
  score += Math.min(6, m.pairwiseSteps * 2);
  score += Math.min(8, m.budgetPartitionSteps * 5);

  if (m.liarClashOrder > 0) {
    score += m.liarClashOrder >= 3 ? 5 : 2;
    score += Math.min(7, m.liarHypotheses * 1.5);
  }

  if (m.maxBranchDepth > 0) {
    score += m.maxBranchDepth === 1 ? 8 : m.maxBranchDepth === 2 ? 16 : 24;
    score += Math.min(10, m.branchesTested * 0.7);
    score += Math.min(5, m.deadEnds * 1.0);
  }

  // Genuine cognitive friction from uncertainty actually encountered while solving
  if (m.redactedEncountered > 0) {
    score += Math.min(8, m.redactedEncountered * 1.0);
  }
  if (m.ambiguousEncountered > 0) {
    score += Math.min(5, m.ambiguousEncountered * 1.0);
  }
  if (m.allowRepeats) {
    score += 4;
  }
  if (m.unsolvedShallow) {
    score = Math.max(score, 92);
  }

  const clamped = Math.max(8, Math.min(100, Math.round(score)));
  let tier: 1 | 2 | 3 | 4 | 5 = 1;
  let label: DifficultyLabel = 'Easy';
  if (clamped >= 80) {
    tier = 5;
    label = 'Brutal';
  } else if (clamped >= 64) {
    tier = 4;
    label = 'Expert';
  } else if (clamped >= 46) {
    tier = 3;
    label = 'Hard';
  } else if (clamped >= 28) {
    tier = 2;
    label = 'Medium';
  }

  return { score: clamped, tier, label };
}

/**
 * Grade a puzzle by simulating human Smart Scratchpad reasoning across 4 layered deduction tiers.
 */
export function gradePuzzleHuman(puzzle: PuzzleInput): HumanGrade {
  const clues = puzzle.clues;
  const length = puzzle.length ?? clues[0]?.digits.length ?? 4;
  const rule = puzzle.rule ?? puzzle.dailyRule ?? null;
  const allowRepeats = Boolean(puzzle.allowRepeats) || rule?.kind === 'twin';
  const liarCount = puzzle.liarCount ?? (puzzle.hasLiar ? 1 : 0);
  const hasLiar = liarCount === 1;

  const exact = solvePuzzle(puzzle);

  const trace: DeductionStep[] = [];
  const metrics: HumanGradeMetrics = {
    steps: 0,
    directSteps: 0,
    pairwiseSteps: 0,
    budgetPartitionSteps: 0,
    ruleFilterSteps: 0,
    liarClashOrder: 0,
    liarHypotheses: 0,
    maxBranchDepth: 0,
    branchesTested: 0,
    deadEnds: 0,
    redactedEncountered: clues.reduce((acc, c) => acc + getRedactedIndices(c).length, 0),
    ambiguousEncountered: clues.filter((c) => c.ambiguous).length,
    allowRepeats,
    ruleEliminations: 0,
    unsolvedShallow: false,
  };

  if (!exact.unique || !exact.solution) {
    return {
      unique: false,
      solution: null,
      solutionsCount: exact.solutionsCount,
      score: 100,
      tier: 5,
      label: 'Brutal',
      hardestTechnique: 'fallback_enumeration',
      metrics: { ...metrics, unsolvedShallow: true },
      trace,
    };
  }

  const state = createInitialState(length, allowRepeats, rule, clues, hasLiar);

  if (liarCount > 1) {
    metrics.unsolvedShallow = true;
    recordStep(trace, metrics, 4, 'fallback_enumeration', `Multi-liar (${liarCount}) fallback to exact CSP`);
  } else {
    if (hasLiar) {
      // Run any pre-verified bonus clues first via Layer 1-2, then unmask liar in Layer 3
      const pool = getRulePool(length, rule, allowRepeats);
      propagateLayers1And2(state, clues, trace, metrics);
      runLayer3LiarDetection(state, clues, pool, trace, metrics);
    }

    const res = solveBranchRec(state, clues, 0, trace, metrics);
    if (res.status !== 'solved' || res.solution?.join('') !== exact.solution.join('')) {
      metrics.unsolvedShallow = true;
      recordStep(
        trace,
        metrics,
        4,
        'fallback_enumeration',
        `Requires >${MAX_BRANCH_DEPTH}-ply search; resolved exact solution ${exact.solution.join('')}`
      );
    }
  }

  const hardestTechnique = hardestTechniqueFromTrace(trace, metrics);
  const { score, tier, label } = computeHumanScore(hardestTechnique, trace, metrics);

  return {
    unique: true,
    solution: exact.solution,
    solutionsCount: 1,
    score,
    tier,
    label,
    hardestTechnique,
    metrics,
    trace,
  };
}
