import { createHash } from "node:crypto";
import type { Intervention, Run, Scenario } from "../causalship/contracts.js";

type StageName = "pharmacy" | "transport" | "paperwork";
type Capacity = Record<StageName, number>;
type StageStats = Record<StageName, { waitMinutes: number; utilization: number }>;

export const engineModelVersion = "des-engine-v0.1";
const STAGES: StageName[] = ["pharmacy", "transport", "paperwork"];

// ASSUMED settings (synthetic data, not from a real hospital).
const SHIFT_MINUTES = 480;
const ADMISSIONS_MULTIPLIER = 1.2;
const REFERENCE_ARRIVAL_MEAN = 4.5;
const SERVICE_MEAN: Record<StageName, number> = { pharmacy: 7, transport: 4.5, paperwork: 1.6 };
const SEEDS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];

const BASE_ASSUMPTIONS = [
  "Admissions are 20% above the reference shift.",
  "Assumed: arrivals and service times are random (exponential) with fixed synthetic averages.",
  "Assumed: patients are served first come, first served at each stage.",
];

function makeRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function expo(random: () => number, mean: number) {
  return -mean * Math.log(1 - random());
}

function makeWorkload(seed: number) {
  const random = makeRandom(seed);
  const arrivals: number[] = [];
  const service: Record<StageName, number[]> = { pharmacy: [], transport: [], paperwork: [] };
  const mean = REFERENCE_ARRIVAL_MEAN / ADMISSIONS_MULTIPLIER;
  let t = 0;
  for (;;) {
    t += expo(random, mean);
    if (t > SHIFT_MINUTES) break;
    arrivals.push(t);
    for (const s of STAGES) service[s].push(expo(random, SERVICE_MEAN[s]));
  }
  return { arrivals, service };
}

type Workload = ReturnType<typeof makeWorkload>;

function round2(x: number) {
  return Math.round(x * 100) / 100;
}

function simulateOnce(workload: Workload, capacity: Capacity) {
  let ready = workload.arrivals.slice();
  const n = ready.length;
  const stages = {} as StageStats;
  for (const s of STAGES) {
    const current = ready;
    const order = current.map((_, i) => i).sort((a, b) => current[a] - current[b] || a - b);
    const free: number[] = new Array(capacity[s]).fill(0);
    const done: number[] = new Array(n).fill(0);
    let waitSum = 0;
    let busy = 0;
    for (const i of order) {
      let k = 0;
      for (let j = 1; j < free.length; j++) if (free[j] < free[k]) k = j;
      const start = Math.max(current[i], free[k]);
      const svc = workload.service[s][i];
      waitSum += start - current[i];
      busy += svc;
      free[k] = start + svc;
      done[i] = start + svc;
    }
    stages[s] = {
      waitMinutes: round2(waitSum / n),
      utilization: round2(Math.min(1, busy / (capacity[s] * SHIFT_MINUTES))),
    };
    ready = done;
  }
  const total = ready.reduce((sum, finish, i) => sum + finish - workload.arrivals[i], 0) / n;
  return { dischargeMinutes: round2(total), stages };
}

export function runEngine(installationId = "demo-site", scenarioId = "discharge-shift") {
  const inputs = {
    admissionsMultiplier: ADMISSIONS_MULTIPLIER,
    shiftHours: SHIFT_MINUTES / 60,
    referenceArrivalMeanMinutes: REFERENCE_ARRIVAL_MEAN,
    serviceMeanMinutes: SERVICE_MEAN,
  };
  const shared = {
    installationId,
    scenarioId,
    scenarioVersion: 1,
    modelVersion: engineModelVersion,
    inputHash: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
  };
  const baselineCapacity: Capacity = { pharmacy: 2, transport: 2, paperwork: 1 };
  const scenario: Scenario = {
    ...shared,
    baselineRunId: "baseline",
    baselineCapacity,
    capacityLimits: { pharmacy: 3, transport: 3, paperwork: 1 },
  };
  const workloads = SEEDS.map(makeWorkload);

  function build(id: string, capacity: Capacity, extra: string[] = []): Run {
    return {
      ...shared,
      id,
      capacity,
      status: "COMPLETED",
      dataKind: "SYNTHETIC",
      assumptions: [...BASE_ASSUMPTIONS, ...extra],
      replications: SEEDS.map((seed, i) => ({ seed, ...simulateOnce(workloads[i], capacity) })),
    };
  }

  const baseline = build("baseline", baselineCapacity);
  const options: { intervention: Intervention; run: Run }[] = [
    {
      intervention: { stage: "pharmacy", additionalSlots: 1 },
      run: build("extra-pharmacy", { ...baselineCapacity, pharmacy: 3 },
        ["One additional pharmacy slot is available for the entire shift."]),
    },
    {
      intervention: { stage: "transport", additionalSlots: 1 },
      run: build("extra-transport", { ...baselineCapacity, transport: 3 },
        ["One additional transport slot is available for the entire shift."]),
    },
  ];
  return { shared, scenario, baseline, options };
}