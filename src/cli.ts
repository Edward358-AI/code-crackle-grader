import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gradePuzzleHuman } from './human-grader.ts';
import type { PuzzleInput, TechniqueId } from './types.ts';

interface DailyModule {
  DAILY_SPECIALTIES: Record<string, { id: string; title: string }>;
  DAILY_STAR_CALIBRATION_START: string;
  getScheduleForDate: (dateKey: string) => { id: string; title: string };
  generateDailyPuzzle: (dateKey: string) => {
    dateKey: string;
    stars: number;
    complexityScore: number;
    schedule: { id: string; title: string };
    rule: PuzzleInput['rule'];
    puzzle: PuzzleInput & { secret: number[] };
  };
  parseDateKeyUtcMs: (dateKey: string) => number;
}

function parseArgs(argv: readonly string[]): { perSpecialty: number; showTrace: boolean } {
  let perSpecialty = 30;
  let showTrace = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--trace') {
      showTrace = true;
    } else if (arg === '--per-specialty' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) perSpecialty = Math.floor(parsed);
      i++;
    }
  }
  return { perSpecialty, showTrace };
}

function formatUtcDateKey(utcMs: number): string {
  const dt = new Date(utcMs);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function median(values: readonly number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function sampleSd(values: readonly number[], mean: number): number {
  if (values.length <= 1) return 0;
  let sumSq = 0;
  for (const v of values) sumSq += (v - mean) ** 2;
  return Math.sqrt(sumSq / (values.length - 1));
}

function topMode<T extends string>(items: readonly T[]): T {
  const counts = new Map<T, number>();
  let best = items[0]!;
  let bestCount = 0;
  for (const item of items) {
    const next = (counts.get(item) ?? 0) + 1;
    counts.set(item, next);
    if (next > bestCount) {
      bestCount = next;
      best = item;
    }
  }
  return best;
}

function printTrace(title: string, puzzle: PuzzleInput): void {
  const grade = gradePuzzleHuman(puzzle);
  console.log(`\n=== ${title} ===`);
  console.log(
    `Solved: ${grade.unique ? grade.solution?.join('') : 'NON-UNIQUE'} | Human Score: ${grade.score}/100 (Tier ${grade.tier} ${grade.label}) | Hardest: ${grade.hardestTechnique}`
  );
  console.log(
    `Metrics: steps=${grade.metrics.steps}, depth=${grade.metrics.maxBranchDepth}, branches=${grade.metrics.branchesTested}, deadEnds=${grade.metrics.deadEnds}, budgetSplits=${grade.metrics.budgetPartitionSteps}, liarOrder=${grade.metrics.liarClashOrder}`
  );
  for (let i = 0; i < grade.trace.length; i++) {
    const s = grade.trace[i]!;
    console.log(`  ${String(i + 1).padStart(2)}. [L${s.layer} ${s.technique}] ${s.summary}`);
  }
}

async function main(): Promise<void> {
  const { perSpecialty, showTrace } = parseArgs(process.argv.slice(2));
  const dailyFileUrl = new URL('../../code-crackle/src/daily.js', import.meta.url);
  const dailyPath = fileURLToPath(dailyFileUrl);
  if (!fs.existsSync(dailyPath)) {
    throw new Error(`Sibling repo not found at ${dailyPath}. Expected ../code-crackle next to this repo.`);
  }

  const dailyMod = (await import(pathToFileURL(dailyPath).href)) as DailyModule;
  const specialtyIds = Object.keys(dailyMod.DAILY_SPECIALTIES);
  const buckets = new Map<string, string[]>(specialtyIds.map((id) => [id, []]));

  let utcMs = dailyMod.parseDateKeyUtcMs(dailyMod.DAILY_STAR_CALIBRATION_START);
  while ([...buckets.values()].some((list) => list.length < perSpecialty)) {
    const dk = formatUtcDateKey(utcMs);
    const sched = dailyMod.getScheduleForDate(dk);
    const list = buckets.get(sched.id);
    if (list && list.length < perSpecialty) {
      list.push(dk);
    }
    utcMs += 86400000;
  }

  const rows: {
    id: string;
    title: string;
    n: number;
    humanMean: number;
    humanSd: number;
    humanMed: number;
    humanMax: number;
    legacyMean: number;
    delta: number;
    avgDepth: number;
    avgBranches: number;
    avgMs: number;
    fallbackPct: number;
    topTech: TechniqueId;
  }[] = [];

  let mismatches = 0;

  for (const id of specialtyIds) {
    const dates = buckets.get(id)!;
    const title = dailyMod.DAILY_SPECIALTIES[id]!.title;
    const humanScores: number[] = [];
    const legacyScores: number[] = [];
    const depths: number[] = [];
    const branches: number[] = [];
    const techs: TechniqueId[] = [];
    let fallbacks = 0;
    const generatedList = dates.map((dk) => dailyMod.generateDailyPuzzle(dk));
    const t0 = performance.now();

    for (const generated of generatedList) {
      const grade = gradePuzzleHuman({
        ...generated.puzzle,
        rule: generated.rule,
      });
      if (!grade.unique || grade.solution?.join('') !== generated.puzzle.secret.join('')) {
        mismatches++;
      }
      humanScores.push(grade.score);
      legacyScores.push(generated.complexityScore);
      depths.push(grade.metrics.maxBranchDepth);
      branches.push(grade.metrics.branchesTested);
      techs.push(grade.hardestTechnique);
      if (grade.metrics.unsolvedShallow) fallbacks++;
    }

    const elapsed = performance.now() - t0;
    const humanMean = humanScores.reduce((a, b) => a + b, 0) / dates.length;
    const legacyMean = legacyScores.reduce((a, b) => a + b, 0) / dates.length;

    rows.push({
      id,
      title,
      n: dates.length,
      humanMean,
      humanSd: sampleSd(humanScores, humanMean),
      humanMed: median(humanScores),
      humanMax: Math.max(...humanScores),
      legacyMean,
      delta: humanMean - legacyMean,
      avgDepth: depths.reduce((a, b) => a + b, 0) / dates.length,
      avgBranches: branches.reduce((a, b) => a + b, 0) / dates.length,
      avgMs: elapsed / dates.length,
      fallbackPct: (100 * fallbacks) / dates.length,
      topTech: topMode(techs),
    });
  }

  rows.sort((a, b) => b.humanMean - a.humanMean);

  console.log(
    `Human Difficulty Grader Benchmark (${perSpecialty} calibrated Daily Vaults/specialty, ${perSpecialty * specialtyIds.length} total, mismatches=${mismatches})`
  );
  console.log(
    'Specialty         |  n | Human  SD | Med | Max | Legacy |  Delta | Depth | Brnch | FB% | ms/pz | Top Hardest Technique'
  );
  console.log(
    '------------------+----+-----------+-----+-----+--------+--------+-------+-------+-----+-------+---------------------------'
  );
  for (const r of rows) {
    const sign = r.delta >= 0 ? '+' : '';
    console.log(
      `${r.title.padEnd(17)} | ${String(r.n).padStart(2)} | ${r.humanMean.toFixed(1).padStart(5)} ${r.humanSd.toFixed(1).padStart(3)} | ${r.humanMed.toFixed(0).padStart(3)} | ${String(r.humanMax).padStart(3)} | ${r.legacyMean.toFixed(1).padStart(6)} | ${(sign + r.delta.toFixed(1)).padStart(6)} | ${r.avgDepth.toFixed(2).padStart(5)} | ${r.avgBranches.toFixed(1).padStart(5)} | ${r.fallbackPct.toFixed(0).padStart(3)} | ${r.avgMs.toFixed(1).padStart(5)} | ${r.topTech}`
    );
  }

  if (showTrace) {
    printTrace('5* Blackout Vault (5091)', {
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

    printTrace('Thu Liar Vault (2936)', {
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
  }

  if (mismatches > 0) {
    process.exitCode = 1;
  }
}

await main();
