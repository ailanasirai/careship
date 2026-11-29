import { analyzeDischarge } from "../causalship/analysis.js";
import { proposalSchema, requestSchema, sameContext, scenarioSchema, stages } from "../causalship/contracts.js";
import { fingerprint } from "../causalship/fingerprint.js";

// Use the installation ID from Forge and read all four records together.
export interface VerificationSource {
  loadCurrent(installationId: string, proposalId: string): Promise<{
    proposal: unknown; scenario: unknown; baseline: unknown; option: unknown;
  } | null>;
}

export const dischargePolicy = Object.freeze({
  version: "discharge-capacity-v2",
  minPairs: 5,
  minMeanMinutesSaved: 2,
});

type Analysis = ReturnType<typeof analyzeDischarge>;
type Comparison = Extract<Analysis, { ok: true }>["comparisons"][number];
type BlockReason = Extract<Analysis | Comparison, { ok: false }>["reason"]
  | "INVALID_REQUEST" | "SOURCE_UNAVAILABLE" | "MISSING_RECORDS" | "INVALID_RECORDS"
  | "SCOPE_MISMATCH" | "STALE_PROPOSAL" | "STALE_SCENARIO" | "RUN_BINDING_MISMATCH"
  | "STALE_EVIDENCE" | "CAPACITY_LIMIT" | "VERIFICATION_RECORD_UNAVAILABLE";
type ReviewReason = "TOO_FEW_PAIRS" | "NO_MEAN_BENEFIT" | "SMALL_MEAN_BENEFIT" | "INCONSISTENT_BENEFIT";

export function block(reason: BlockReason) {
  return {
    status: "BLOCK", reasons: [reason], policyVersion: dischargePolicy.version,
    verifiedProposal: null, evidenceIds: [], humanApprovalRequired: true,
  } as const;
}

/** Check the saved evidence before sending a proposal for human review. */
export async function verifyProposal(
  source: VerificationSource, installationId: string, request: unknown,
) {
  const query = requestSchema.safeParse(request);
  if (!query.success || typeof installationId !== "string" || !installationId.trim()) {
    return block("INVALID_REQUEST");
  }
  const { proposalId } = query.data;
  let snapshot;
  try {
    snapshot = await source.loadCurrent(installationId, proposalId);
  } catch {
    return block("SOURCE_UNAVAILABLE");
  }
  return evaluateSnapshot(installationId, query.data, snapshot);
}

/** The gateway and the comparison page both check the same snapshot. */
export function evaluateSnapshot(
  installationId: string, { proposalId, proposalVersion }: { proposalId: string; proposalVersion: number },
  snapshot: Awaited<ReturnType<VerificationSource["loadCurrent"]>>,
) {
  if (!snapshot) return block("MISSING_RECORDS");
  const proposalRecord = proposalSchema.safeParse(snapshot.proposal);
  const scenarioRecord = scenarioSchema.safeParse(snapshot.scenario);
  if (!proposalRecord.success || !scenarioRecord.success) return block("INVALID_RECORDS");
  const proposal = proposalRecord.data;
  const scenario = scenarioRecord.data;
  if (installationId !== proposal.installationId || installationId !== scenario.installationId) {
    return block("SCOPE_MISMATCH");
  }
  if (proposal.id !== proposalId || proposal.version !== proposalVersion) return block("STALE_PROPOSAL");
  if (!sameContext(proposal, scenario) || proposal.baselineRunId !== scenario.baselineRunId) {
    return block("STALE_SCENARIO");
  }

  const analysis = analyzeDischarge(snapshot.baseline, [{
    run: snapshot.option, intervention: proposal.intervention,
  }]);
  if (!analysis.ok) return block(analysis.reason);
  const comparison = analysis.comparisons[0];
  if (!comparison.ok) return block(comparison.reason);
  if (!sameContext(analysis.context, scenario) || comparison.baselineRunId !== scenario.baselineRunId
    || comparison.optionRunId !== proposal.optionRunId
    || stages.some(stage => analysis.baselineCapacity[stage] !== scenario.baselineCapacity[stage])) {
    return block("RUN_BINDING_MISMATCH");
  }
  if (proposal.evidenceId !== comparison.evidenceId) return block("STALE_EVIDENCE");
  if (stages.some(stage => {
    const extra = stage === proposal.intervention.stage ? proposal.intervention.additionalSlots : 0;
    return extra > scenario.capacityLimits[stage] - scenario.baselineCapacity[stage];
  })) return block("CAPACITY_LIMIT");

  const reasons: ReviewReason[] = [];
  if (comparison.uncertainty.seedCount < dischargePolicy.minPairs) reasons.push("TOO_FEW_PAIRS");
  if (comparison.meanMinutesSaved <= 0) reasons.push("NO_MEAN_BENEFIT");
  else {
    if (comparison.meanMinutesSaved < dischargePolicy.minMeanMinutesSaved) {
      reasons.push("SMALL_MEAN_BENEFIT");
    }
    if (comparison.uncertainty.minMinutesSaved <= 0) reasons.push("INCONSISTENT_BENEFIT");
  }
  return {
    status: reasons.length ? "REVIEW_REQUIRED" as const : "PASS" as const,
    reasons, policyVersion: dischargePolicy.version, humanApprovalRequired: true,
    verifiedProposal: {
      id: proposal.id, version: proposal.version,
      digest: fingerprint({ proposal, scenario, policy: dischargePolicy }),
    },
    evidenceIds: [...analysis.bottlenecks.evidence.map(row => row.evidenceId), comparison.evidenceId],
    bottlenecks: analysis.bottlenecks, comparison,
  };
}
