import { z } from "zod";
import { approvalId, readApproval, sealApproval } from "../approval/decision.js";
import { auditLog } from "../audit/log.js";
import { issueFields, type IssueDraft } from "../jira/task.js";
import { planning, type PlanningPorts } from "./planning.js";

const requestSchema = z.strictObject({
  proposalId: z.string().trim().min(1).max(256),
  proposalVersion: z.number().int().positive(),
});

const decideSchema = requestSchema.extend({
  decision: z.enum(["APPROVED", "REJECTED"]),
  note: z.string().trim().max(512).optional(),
});

export type ApprovalBlockReason =
  | "INVALID_REQUEST" | "APPROVAL_REQUIRES_PASS" | "APPROVAL_REQUIRED"
  | "APPROVAL_REJECTED" | "APPROVAL_STALE" | "APPROVAL_NOT_ELIGIBLE"
  | "PROJECT_NOT_FOUND" | "TASK_CREATE_FAILED" | "SCENARIO_NOT_READY";

export function approvalBlock(reason: ApprovalBlockReason) {
  return { status: "BLOCK" as const, reasons: [reason], humanApprovalRequired: true };
}

export interface ApprovalPorts extends PlanningPorts {
  createIssue(fields: object): Promise<{ key: string; id?: string }>;
}

const taskKey = (owner: string, id: string) => `discharge-v1:${owner}:task:${id}`;

/**
 * Human approval and Jira execution. Every write is bound to the gateway's
 * digest, so an edited proposal cannot reuse an earlier approval.
 */
export function approval(ports: ApprovalPorts, installationId: string) {
  const plan = planning(ports, installationId);
  const audit = (owner: string) => auditLog(ports, owner);

  async function verified(owner: string, request: unknown) {
    const query = requestSchema.safeParse(request);
    if (!query.success) return null;
    const decision = await plan.verify(owner, query.data);
    if (decision.status === "BLOCK" || decision.verifiedProposal == null) return null;
    return { query: query.data, decision };
  }

  async function optionFor(owner: string, proposalId: string) {
    const report = await plan.read(owner);
    if (report.status !== "COMPLETED") return null;
    const option = report.options.find(item => item.proposalId === proposalId);
    if (!option || "blocked" in option) return null;
    return { option, dataSource: report.dataSource };
  }

  /** Record a human decision. The first decision for a verified version wins. */
  async function decide(owner: string, request: unknown) {
    const parsed = decideSchema.safeParse(request);
    if (!parsed.success) return approvalBlock("INVALID_REQUEST");
    const { proposalId, proposalVersion, decision, note } = parsed.data;

    const check = await verified(owner, { proposalId, proposalVersion });
    if (!check) {
      // Re-run the gateway once so its specific reason reaches the reviewer.
      const raw = await plan.verify(owner, { proposalId, proposalVersion });
      return raw.status === "BLOCK"
        ? { ...raw, humanApprovalRequired: true as const }
        : approvalBlock("APPROVAL_NOT_ELIGIBLE");
    }
    const { verifiedProposal, record, status, reasons, policyVersion } = check.decision;

    // Only a PASS may be approved. REVIEW_REQUIRED can still be rejected.
    if (decision === "APPROVED" && status !== "PASS") {
      return approvalBlock("APPROVAL_REQUIRES_PASS");
    }

    const id = approvalId(verifiedProposal.id, verifiedProposal.version, verifiedProposal.digest);
    const expected = sealApproval({
      format: 1,
      proposalId: verifiedProposal.id, proposalVersion: verifiedProposal.version,
      proposalDigest: verifiedProposal.digest, verificationRecordId: record.recordId,
      decision, actor: owner, note: note ?? "", decidedAt: new Date().toISOString(),
    });
    const key = `discharge-v1:${owner}:${id}`;

    try {
      await ports.create(key, expected);
    } catch {
      // A second click or a lost response. Return the decision already on file.
      const saved = readApproval(await ports.get(key));
      if (!saved) return approvalBlock("APPROVAL_STALE");
      return { status: "RECORDED" as const, approval: saved, replayed: true };
    }

    await audit(owner).append({
      actor: owner, action: decision === "APPROVED" ? "PROPOSAL_APPROVED" : "PROPOSAL_REJECTED",
      proposalId: verifiedProposal.id, proposalVersion: verifiedProposal.version,
      digest: verifiedProposal.digest, verdict: status,
      detail: `policy ${policyVersion}${reasons.length ? `; ${reasons.join(", ")}` : ""}`,
    });
    return { status: "RECORDED" as const, approval: expected, replayed: false };
  }

  /**
   * Create the Jira task. Re-verifies first, so a proposal whose evidence
   * changed after approval cannot produce a task.
   */
  async function createTask(owner: string, request: unknown, options: { projectKey?: string } = {}) {
    const check = await verified(owner, request);
    if (!check) {
      // Surface the gateway's specific reason instead of a generic rejection.
      const raw = await plan.verify(owner, request);
      return raw.status === "BLOCK"
        ? { ...raw, humanApprovalRequired: true as const }
        : approvalBlock("APPROVAL_NOT_ELIGIBLE");
    }
    const { decision } = check;
    const { verifiedProposal, record, status } = decision;
    const id = approvalId(verifiedProposal.id, verifiedProposal.version, verifiedProposal.digest);

    const saved = readApproval(await ports.get(`discharge-v1:${owner}:${id}`));
    if (!saved) return approvalBlock("APPROVAL_REQUIRED");
    if (saved.decision === "REJECTED") return approvalBlock("APPROVAL_REJECTED");
    if (status !== "PASS") return approvalBlock("APPROVAL_NOT_ELIGIBLE");
    if (saved.proposalDigest !== verifiedProposal.digest) return approvalBlock("APPROVAL_STALE");

    const key = taskKey(owner, saved.approvalId);
    const existing = await ports.get(key);
    if (existing != null) {
      // Idempotent: a retried approval returns the task already created.
      return { status: "CREATED" as const, task: existing, replayed: true };
    }

    const projectKey = options.projectKey?.trim();
    if (!projectKey) return approvalBlock("PROJECT_NOT_FOUND");

    const found = await optionFor(owner, verifiedProposal.id);
    if (!found) return approvalBlock("SCENARIO_NOT_READY");
    const { option, dataSource } = found;

    const draft: IssueDraft = {
      projectKey,
      proposalId: verifiedProposal.id,
      proposalVersion: verifiedProposal.version,
      proposalDigest: verifiedProposal.digest,
      verificationRecordId: record.recordId,
      policyVersion: decision.policyVersion,
      evidenceId: option.evidenceId,
      dataSource,
      intervention: option.intervention,
      meanMinutesSaved: option.meanMinutesSaved,
      uncertainty: option.uncertainty,
      outcomes: option.outcomes,
      assumptions: option.assumptions.option,
      decidedBy: saved.actor,
      decidedAt: saved.decidedAt,
    };

    let created: { key: string; id?: string };
    try {
      created = await ports.createIssue(issueFields(draft));
    } catch (error) {
      await audit(owner).append({
        actor: owner, action: "JIRA_TASK_FAILED",
        proposalId: verifiedProposal.id, proposalVersion: verifiedProposal.version,
        digest: verifiedProposal.digest, verdict: status,
        detail: String((error as Error)?.message ?? error).slice(0, 512),
      });
      return approvalBlock("TASK_CREATE_FAILED");
    }

    const task = { key: created.key, id: created.id, createdAt: new Date().toISOString() };
    await ports.create(key, task);
    await audit(owner).append({
      actor: owner, action: "JIRA_TASK_CREATED",
      proposalId: verifiedProposal.id, proposalVersion: verifiedProposal.version,
      digest: verifiedProposal.digest, verdict: status,
      detail: `Jira issue ${created.key} in ${projectKey}`,
    });
    return { status: "CREATED" as const, task, replayed: false };
  }

  /** Read the current decision and task for one proposal, for the UI. */
  async function status(owner: string, request: unknown) {
    const check = await verified(owner, request);
    if (!check) return { approval: null, task: null };
    const { verifiedProposal } = check.decision;
    const id = approvalId(verifiedProposal.id, verifiedProposal.version, verifiedProposal.digest);
    const approval = readApproval(await ports.get(`discharge-v1:${owner}:${id}`));
    const task = approval ? (await ports.get(taskKey(owner, approval.approvalId))) ?? null : null;
    return { approval, task };
  }

  return { decide, createTask, status };
}
