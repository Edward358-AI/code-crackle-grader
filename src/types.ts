export type VaultRuleKind =
  | 'none'
  | 'sum'
  | 'parity'
  | 'bookends'
  | 'noconsec'
  | 'splitbalance'
  | 'div11'
  | 'div6'
  | 'span'
  | 'twin'
  | 'ascending';

export interface VaultRule {
  id?: string;
  kind: VaultRuleKind;
  param?: number | null;
  summary?: string;
}

export interface Clue {
  digits: readonly number[];
  placed: number;
  wrongPos: number;
  total?: number;
  ambiguous?: boolean;
  redactedIndex?: number | null;
  redactedIndices?: readonly number[] | null;
  isLiar?: boolean;
  isBonus?: boolean;
  verified?: boolean;
}

export interface PuzzleInput {
  length?: number;
  clues: readonly Clue[];
  allowRepeats?: boolean;
  hasLiar?: boolean;
  liarCount?: number;
  rule?: VaultRule | null;
  dailyRule?: VaultRule | null;
}

export interface SolveResult {
  unique: boolean;
  solution: number[] | null;
  solutionsCount: number;
}

export type TechniqueId =
  | 'zero_placed_slot_ban'
  | 'zero_hit_kill'
  | 'visible_budget_bounds'
  | 'placed_and_wrongpos_slot_logic'
  | 'global_count_closure'
  | 'rule_propagation'
  | 'rule_endgame_filter'
  | 'pairwise_diff'
  | 'budget_partition'
  | 'liar_direct_clash'
  | 'liar_triple_clash'
  | 'liar_hypothesis_test'
  | 'branch_assumption'
  | 'fallback_enumeration';

export interface DeductionStep {
  layer: 1 | 2 | 3 | 4;
  technique: TechniqueId;
  summary: string;
}

export interface HumanGradeMetrics {
  steps: number;
  directSteps: number;
  pairwiseSteps: number;
  budgetPartitionSteps: number;
  ruleFilterSteps: number;
  liarClashOrder: number; // 0 = no liar, 2 = pair clash, 3 = triple clash, 4 = 4+-way hypothesis
  liarHypotheses: number;
  maxBranchDepth: number;
  branchesTested: number;
  deadEnds: number;
  redactedEncountered: number;
  ambiguousEncountered: number;
  allowRepeats: boolean;
  ruleEliminations: number;
  unsolvedShallow: boolean;
}

export type DifficultyLabel = 'Easy' | 'Medium' | 'Hard' | 'Expert' | 'Brutal';

export interface HumanGrade {
  unique: boolean;
  solution: number[] | null;
  solutionsCount: number;
  score: number;
  tier: 1 | 2 | 3 | 4 | 5;
  label: DifficultyLabel;
  hardestTechnique: TechniqueId;
  metrics: HumanGradeMetrics;
  trace: DeductionStep[];
}
