import { contextSchema, interventionSchema, runSchema, sameContext, stages } from "./contracts.js";
import type { Intervention, Run } from "./contracts.js";
import { fingerprint } from "./fingerprint.js";

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function hasRepeatedSeed(run: Run) {
  return run.replications.some((row, i, all) => i > 0 && row.seed === all[i - 1].seed);
}

function diagnostics(run: Run, resultHash: string) {
  const evidence = stages.map(stage => {
    const observations = run.replications.map(row => row.stages[stage]);
    return {
      evidenceId: `wait:${resultHash}:${stage}`,
      runId: run.id,
      stage,
      meanWaitMinutes: mean(observations.map(row => row.waitMinutes)),
      meanUtilization: mean(observations.map(row => row.utilization)),
      seedCount: observations.length,
    };
  }).sort((a, b) => b.meanWaitMinutes - a.meanWaitMinutes);
  const peak = evidence[0].meanWaitMinutes;
  return {
    method: "Highest mean stage wait across baseline replications; utilization is supporting context.",
    assumptions: run.assumptions,
    candidates: evidence.filter(row => peak > 0 && row.meanWaitMinutes === peak).map(row => row.stage),
    evidence,
  };
}

function compare(baseline: Run, baselineHash: string, option: Run, intervention: Intervention) {
  if (baseline.id === option.id || !sameContext(baseline, option)) {
    return { ok: false, reason: "INCOMPARABLE_RUNS" } as const;
  }
  if (stages.some(stage => option.capacity[stage] - baseline.capacity[stage]
    !== (stage === intervention.stage ? intervention.additionalSlots : 0))) {
    return { ok: false, reason: "INTERVENTION_MISMATCH" } as const;
  }
  if (hasRepeatedSeed(option) || baseline.replications.length !== option.replications.length
    || baseline.replications.some((row, i) => row.seed !== option.replications[i].seed)) {
    return { ok: false, reason: "UNPAIRED_SEEDS" } as const;
  }
  const pairs = baseline.replications.map((row, i) => ({
    seed: row.seed, baselineMinutes: row.dischargeMinutes,
    optionMinutes: option.replications[i].dischargeMinutes,
    minutesSaved: row.dischargeMinutes - option.replications[i].dischargeMinutes,
  }));
  const gains = pairs.map(pair => pair.minutesSaved);
  const stageWaitChanges = stages.map(stage => {
    const before = baseline.replications.map(row => row.stages[stage].waitMinutes);
    const after = option.replications.map(row => row.stages[stage].waitMinutes);
    return {
      stage, baselineMeanMinutes: mean(before), optionMeanMinutes: mean(after),
      meanMinutesSaved: mean(before.map((minutes, i) => minutes - after[i])),
    };
  });
  const optionHash = fingerprint(option);
  return {
    ok: true, intervention, baselineRunId: baseline.id, optionRunId: option.id,
    evidenceId: `discharge:${fingerprint([baselineHash, optionHash, intervention])}`,
    baselineHash, optionHash, pairs, stageWaitChanges,
    assumptions: { baseline: baseline.assumptions, option: option.assumptions },
    metric: "mean discharge minutes saved per paired seed",
    meanMinutesSaved: mean(gains),
    outcomes: {
      improved: gains.filter(gain => gain > 0).length,
      unchanged: gains.filter(gain => gain === 0).length,
      worsened: gains.filter(gain => gain < 0).length,
    },
    uncertainty: {
      method: "observed range of paired differences",
      minMinutesSaved: Math.min(...gains), maxMinutesSaved: Math.max(...gains),
      seedCount: gains.length,
    },
  } as const;
}

export interface OptionInput { run: unknown; intervention: unknown }

/** Compare each option separately so one bad run doesn't hide the others. */
export function analyzeDischarge(rawBaseline: unknown, options: readonly OptionInput[]) {
  const parsed = runSchema.safeParse(rawBaseline);
  if (!parsed.success) return { ok: false, reason: "INVALID_BASELINE" } as const;
  const baseline = parsed.data;
  baseline.replications.sort((a, b) => a.seed - b.seed);
  if (hasRepeatedSeed(baseline)) return { ok: false, reason: "DUPLICATE_BASELINE_SEED" } as const;
  const baselineHash = fingerprint(baseline);
  const comparisons = options.map(input => {
    const change = interventionSchema.safeParse(input?.intervention);
    const candidate = runSchema.safeParse(input?.run);
    if (!change.success || !candidate.success) return { ok: false, reason: "INVALID_OPTION" } as const;
    candidate.data.replications.sort((a, b) => a.seed - b.seed);
    return compare(baseline, baselineHash, candidate.data, change.data);
  });
  return {
    ok: true, context: contextSchema.parse(baseline), baselineCapacity: baseline.capacity,
    bottlenecks: diagnostics(baseline, baselineHash), comparisons,
  } as const;
}
