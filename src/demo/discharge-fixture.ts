import { createHash } from "node:crypto";
import type { Intervention, Run, Scenario } from "../causalship/contracts.js";

// Sample results for an eight-hour shift. Each row uses the same seed across options.
// Columns are discharge time, pharmacy wait, transport wait and paperwork wait, all in minutes.
const baselineRows = [[75, 28, 8, 5], [81, 33, 7, 6], [76, 30, 6, 4], [80, 31, 8, 5], [78, 29, 9, 4]];
const pharmacyRows = [[63, 16, 8, 5], [65, 17, 7, 6], [62, 16, 6, 4], [65, 16, 8, 5], [65, 16, 9, 4]];
const transportRows = [[71, 28, 4, 5], [78, 33, 4, 6], [77, 32, 5, 4], [77, 31, 5, 5], [75, 29, 6, 4]];

export function dischargeFixture(installationId = "demo-site", scenarioId = "discharge-shift") {
  const shared = {
    installationId, scenarioId, scenarioVersion: 1,
    modelVersion: "demo-fixture-v1",
    inputHash: createHash("sha256").update('{"admissionsMultiplier":1.2,"shiftHours":8}').digest("hex"),
  };
  const baselineCapacity = { pharmacy: 2, transport: 2, paperwork: 1 };
  const scenario = {
    ...shared, baselineRunId: "baseline", baselineCapacity,
    capacityLimits: { pharmacy: 3, transport: 3, paperwork: 1 },
  };
  function run(id: string, rows: number[][], capacity: Scenario["baselineCapacity"],
    utilization: number[], extraAssumptions: string[] = []): Run {
    return {
      ...shared, id, capacity, status: "COMPLETED", dataKind: "SYNTHETIC",
      assumptions: ["Admissions are 20% above the reference shift.", ...extraAssumptions],
      replications: rows.map(([dischargeMinutes, pharmacy, transport, paperwork], i) => ({
        seed: 101 + i, dischargeMinutes,
        stages: {
          pharmacy: { waitMinutes: pharmacy, utilization: utilization[0] },
          transport: { waitMinutes: transport, utilization: utilization[1] },
          paperwork: { waitMinutes: paperwork, utilization: utilization[2] },
        },
      })),
    };
  }
  const baseline = run("baseline", baselineRows, baselineCapacity, [0.96, 0.61, 0.42]);
  const options: { intervention: Intervention; run: Run }[] = [
    {
      intervention: { stage: "pharmacy", additionalSlots: 1 },
      run: run("extra-pharmacy", pharmacyRows, { ...baselineCapacity, pharmacy: 3 },
        [0.78, 0.61, 0.42], ["One additional pharmacy slot is available for the entire shift."]),
    },
    {
      intervention: { stage: "transport", additionalSlots: 1 },
      run: run("extra-transport", transportRows, { ...baselineCapacity, transport: 3 },
        [0.96, 0.48, 0.42], ["One additional transport slot is available for the entire shift."]),
    },
  ];
  return { shared, scenario, baseline, options };
}
