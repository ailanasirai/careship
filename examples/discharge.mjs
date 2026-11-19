import { analyzeDischarge } from "../dist/causalship/analysis.js";
import { verifyProposal } from "../dist/verification/gateway.js";
import { dischargeFixture } from "../dist/demo/discharge-fixture.js";

const { shared, scenario, baseline, options } = dischargeFixture();
const analysis = analyzeDischarge(baseline, options);
if (!analysis.ok) throw new Error(analysis.reason);
console.log("Modeled bottleneck candidates:", analysis.bottlenecks.candidates.join(", "));
console.table(analysis.bottlenecks.evidence.map(({ stage, meanWaitMinutes, meanUtilization }) =>
  ({ stage, meanWaitMinutes, utilizationPercent: Number((meanUtilization * 100).toFixed(1)) })));

for (const [i, comparison] of analysis.comparisons.entries()) {
  if (!comparison.ok) throw new Error(comparison.reason);
  const option = options[i].run;
  const proposal = {
    ...shared, id: `proposal-${option.id}`, version: 1,
    baselineRunId: baseline.id, optionRunId: option.id,
    intervention: comparison.intervention, evidenceId: comparison.evidenceId,
  };
  const source = {
    async loadCurrent(installationId, proposalId) {
      return installationId === shared.installationId && proposalId === proposal.id
        ? { proposal, scenario, baseline, option } : null;
    },
  };
  const result = await verifyProposal(source, shared.installationId, {
    proposalId: proposal.id, proposalVersion: proposal.version,
  });
  console.log(option.id, result.status, result.reasons);
  console.log("Mean discharge minutes saved:", comparison.meanMinutesSaved, comparison.uncertainty);
  console.log("Assumptions:", comparison.assumptions);
}
