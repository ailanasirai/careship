import { z } from "zod";
import { fingerprint } from "../causalship/fingerprint.js";

export const approvalDecision = z.enum(["APPROVED", "REJECTED"]);
export type ApprovalDecision = z.infer<typeof approvalDecision>;

export const approvalRecordSchema = z.strictObject({
  format: z.literal(1),
  approvalId: z.string().trim().min(1).max(256),
  contentDigest: z.string().regex(/^[a-f0-9]{64}$/),
  proposalId: z.string().trim().min(1).max(256),
  proposalVersion: z.number().int().positive(),
  proposalDigest: z.string().regex(/^[a-f0-9]{64}$/),
  verificationRecordId: z.string().trim().min(1).max(256),
  decision: approvalDecision,
  actor: z.string().regex(/^[a-f0-9]{64}$/),
  note: z.string().trim().max(512),
  decidedAt: z.iso.datetime(),
});
export type ApprovalRecord = z.infer<typeof approvalRecordSchema>;

type ApprovalBody = Omit<ApprovalRecord, "approvalId" | "contentDigest">;

// One decision per verified proposal version. The digest covers the proposal,
// scenario and policy, so a re-verified or edited proposal needs a new decision.
export function approvalId(proposalId: string, proposalVersion: number, proposalDigest: string) {
  return `approval:${fingerprint({ proposalId, proposalVersion, proposalDigest })}`;
}

/** Seal the body so storage cannot flip a rejection into an approval. */
export function sealApproval(body: ApprovalBody): ApprovalRecord {
  const approvalIdValue = approvalId(body.proposalId, body.proposalVersion, body.proposalDigest);
  return { ...body, approvalId: approvalIdValue, contentDigest: fingerprint(body) };
}

/** Recompute the seal before trusting a stored record. */
export function readApproval(raw: unknown) {
  const parsed = approvalRecordSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { approvalId: stored, contentDigest, ...body } = parsed.data;
  if (stored !== approvalId(body.proposalId, body.proposalVersion, body.proposalDigest)) return null;
  if (contentDigest !== fingerprint(body)) return null;
  return parsed.data;
}

export const taskRefSchema = z.strictObject({
  key: z.string().trim().min(1).max(128),
  id: z.string().trim().max(128).optional(),
  createdAt: z.iso.datetime(),
});
export type TaskRef = z.infer<typeof taskRefSchema>;
