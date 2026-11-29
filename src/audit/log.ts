import { z } from "zod";

// Append-only trail of everything a reviewer needs to reconstruct a decision.
export const auditActions = [
  "SCENARIO_STARTED", "EVIDENCE_VERIFIED", "PROPOSAL_APPROVED", "PROPOSAL_REJECTED",
  "JIRA_TASK_CREATED", "JIRA_TASK_FAILED",
] as const;

export const auditEventSchema = z.strictObject({
  at: z.iso.datetime(),
  actor: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(auditActions),
  proposalId: z.string().nullable(),
  proposalVersion: z.number().int().positive().nullable(),
  digest: z.string().nullable(),
  verdict: z.string().nullable(),
  detail: z.string().max(512),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

// Bounded so one busy user cannot grow storage without limit.
const limit = 200;

export interface AuditPorts {
  get(key: string): Promise<unknown>;
  set(key: string, value: object): Promise<unknown>;
}

export function auditLog(ports: AuditPorts, owner: string) {
  const key = `discharge-v1:${owner}:audit`;

  async function list(): Promise<AuditEvent[]> {
    const raw = await ports.get(key);
    if (raw == null) return [];
    const parsed = z.array(auditEventSchema).safeParse(raw);
    // A corrupt log must not silently read as empty history.
    if (!parsed.success) throw Error("Stored audit log is unreadable.");
    return parsed.data;
  }

  async function append(input: Omit<AuditEvent, "at"> & { at?: string }) {
    const event = auditEventSchema.parse({ ...input, at: input.at ?? new Date().toISOString() });
    const current = await list();
    await ports.set(key, [...current, event].slice(-limit));
    return event;
  }

  return { append, list };
}
