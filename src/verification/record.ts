import { z } from "zod";
import { fingerprint } from "../causalship/fingerprint.js";
import type { evaluateSnapshot } from "./gateway.js";

type CheckedDecision = Exclude<ReturnType<typeof evaluateSnapshot>, { status: "BLOCK" }>;

// The same user, proposal, evidence and verdict produce the same record ID.
export function verificationRecord(actor: string, decision: CheckedDecision) {
  const fields = {
    format: 1, actor, proposalId: decision.verifiedProposal.id,
    proposalVersion: decision.verifiedProposal.version, proposalDigest: decision.verifiedProposal.digest,
    policyVersion: decision.policyVersion, status: decision.status, reasons: decision.reasons,
    evidenceIds: decision.evidenceIds, outcomes: decision.comparison.outcomes,
    humanApprovalRequired: true,
  };
  return { ...fields, recordId: `verification:${fingerprint(fields)}` };
}

export function readVerificationRecord(expected: ReturnType<typeof verificationRecord>, raw: unknown) {
  const parsed = z.object({ recordedAt: z.iso.datetime() }).catchall(z.unknown()).safeParse(raw);
  if (!parsed.success) return null;
  const { recordedAt, ...content } = parsed.data;
  if (fingerprint(content) !== fingerprint(expected)) return null;
  return { ...expected, recordedAt };
}
