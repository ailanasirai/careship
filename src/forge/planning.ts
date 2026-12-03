import { z } from "zod";
import { analyzeDischarge } from "../causalship/analysis.js";
import { proposalSchema, runSchema, sameContext, scenarioSchema } from "../causalship/contracts.js";
import { fingerprint } from "../causalship/fingerprint.js";
import { engineModelVersion, runEngine } from "../engine/simulate.js";
import { block, evaluateSnapshot, verifyProposal } from "../verification/gateway.js";
import { verificationRecord, readVerificationRecord } from "../verification/record.js";

const eventSchema = z.strictObject({ owner: z.string().regex(/^[a-f0-9]{64}$/) });
export type Work = z.infer<typeof eventSchema>;
export interface PlanningPorts {
  get(key: string): Promise<unknown>;
  set(key: string, value: object): Promise<unknown>;
  create(key: string, value: object): Promise<unknown>;
  enqueue(work: Work): Promise<string>;
  failed(jobId: string): Promise<boolean>;
}
const receiptSchema = z.object({
  jobId: z.string(),
  queuedAt: z.number(),
  modelVersion: z.string().optional(),
});
const snapshotSchema = z.object({
  scenario: scenarioSchema, baseline: runSchema,
  options: z.array(z.object({ proposal: proposalSchema, run: runSchema })).length(2),
});
const queueLifetimeMs = 24 * 60 * 60 * 1000;
const dataSource = "Synthetic discrete-event simulation v0.1, eight-hour shift, admissions up 20%";
const key = (owner: string, item: string) => `discharge-v1:${owner}:${item}`;

export function callerOwner(installationId: string, context: {
  accountId?: string; principal?: { accountId?: string };
}) {
  const account = context?.accountId ?? context?.principal?.accountId;
  if (!installationId || typeof account !== "string" || !account.trim()) throw Error("Sign in to use CareShip.");
  return fingerprint([installationId, account]);
}

export function planning(ports: PlanningPorts, installationId: string) {
  function parseSnapshot(owner: string, raw: unknown) {
    const snapshot = snapshotSchema.parse(raw);
    if (snapshot.scenario.installationId !== installationId || snapshot.scenario.scenarioId !== `shift-${owner}`) {
      throw Error("Stored scenario belongs to a different scope.");
    }
    return snapshot;
  }
  async function readReceipt(owner: string) {
    const receipt = await ports.get(key(owner, "receipt"));
    if (receipt == null) return { status: "NOT_STARTED" } as const;
    const { jobId, queuedAt, modelVersion } = receiptSchema.parse(receipt);
    // Ignore receipts left behind by earlier model versions.
    if (modelVersion !== engineModelVersion) return { status: "NOT_STARTED" } as const;
    let failed = Date.now() - queuedAt > queueLifetimeMs;
    if (!failed) {
      try {
        failed = await ports.failed(jobId);
      } catch {
        failed = true;
      }
    }
    return { status: failed ? "FAILED" as const : "QUEUED" as const };
  }
  async function read(owner: string) {
    const stored = await ports.get(key(owner, "snapshot"));
    if (stored == null) return readReceipt(owner);
    const snapshot = parseSnapshot(owner, stored);
    // A model upgrade invalidates old evidence. Check for an active receipt for
    // the current model so polling and retries work until consume() overwrites it.
    if (snapshot.scenario.modelVersion !== engineModelVersion) return readReceipt(owner);
    if (!sameContext(snapshot.baseline, snapshot.scenario) || snapshot.baseline.id !== snapshot.scenario.baselineRunId) {
      throw Error("Stored baseline does not match the current scenario.");
    }
    const report = analyzeDischarge(snapshot.baseline, []);
    if (!report.ok) throw Error("Stored baseline could not be analyzed.");
    return {
      status: "COMPLETED", dataSource, bottlenecks: report.bottlenecks,
      options: await Promise.all(snapshot.options.map(async ({ proposal, run }) => {
        if (proposal.installationId !== installationId || proposal.scenarioId !== snapshot.scenario.scenarioId) {
          throw Error("Stored proposal belongs to a different scope.");
        }
        const reference = { proposalId: proposal.id, proposalVersion: proposal.version };
        const decision = evaluateSnapshot(installationId, reference, {
          scenario: snapshot.scenario, baseline: snapshot.baseline, option: run, proposal,
        });
        if (decision.status === "BLOCK") return { ...reference, intervention: proposal.intervention, blocked: decision.reasons };
        const { comparison } = decision;
        const expected = verificationRecord(owner, decision);
        const saved = await ports.get(key(owner, expected.recordId));
        return {
          ...reference, intervention: proposal.intervention,
          meanMinutesSaved: comparison.meanMinutesSaved, uncertainty: comparison.uncertainty,
          outcomes: comparison.outcomes, pairs: comparison.pairs, stageWaitChanges: comparison.stageWaitChanges,
          assumptions: comparison.assumptions, evidenceId: comparison.evidenceId,
          verification: readVerificationRecord(expected, saved),
        };
      })),
    } as const;
  }
  async function start(owner: string, percent: unknown) {
    if (percent !== 20) return { status: "UNSUPPORTED_SCENARIO", supportedAdmissionsIncrease: 20 } as const;
    const current = await read(owner);
    if (current.status === "COMPLETED" || current.status === "QUEUED") return current;
    const jobId = await ports.enqueue({ owner });
    // A fast job can finish before this line. Keep its result under a separate key.
    await ports.set(key(owner, "receipt"), {
      jobId, queuedAt: Date.now(), modelVersion: engineModelVersion,
    });
    return { status: "QUEUED" } as const;
  }
  async function consume(body: unknown) {
    const { owner } = eventSchema.parse(body);
    const { shared, scenario, baseline, options } = runEngine(installationId, `shift-${owner}`);
    const report = analyzeDischarge(baseline, options);
    if (!report.ok) throw Error("Invalid synthetic baseline.");
    const records = options.map(({ run, intervention }, i) => {
      const comparison = report.comparisons[i];
      if (!comparison.ok) throw Error("Invalid synthetic option.");
      const proposal = {
        ...shared, id: `${owner}-${run.id}`, version: 1, baselineRunId: baseline.id,
        optionRunId: run.id, intervention, evidenceId: comparison.evidenceId,
      };
      return { proposal, run };
    });
    // Save both options together so a reader can't see half a result.
    await ports.set(key(owner, "snapshot"), { scenario, baseline, options: records });
  }
  async function verify(owner: string, request: unknown) {
    const decision = await verifyProposal({ async loadCurrent(_installation, proposalId) {
      const raw = await ports.get(key(owner, "snapshot"));
      if (raw == null) return null;
      const { scenario, baseline, options } = parseSnapshot(owner, raw);
      if (scenario.modelVersion !== engineModelVersion) return null;
      const selected = options.find(({ proposal }) => proposal.id === proposalId);
      return selected ? { scenario, baseline, proposal: selected.proposal, option: selected.run } : null;
    } }, installationId, request);
    if (decision.status === "BLOCK") return decision;
    const expected = verificationRecord(owner, decision);
    const recordKey = key(owner, expected.recordId);
    try {
      const saved = await ports.get(recordKey);
      if (saved != null) {
        const record = readVerificationRecord(expected, saved);
        return record ? { ...decision, record } : block("VERIFICATION_RECORD_UNAVAILABLE");
      }
      const record = { ...expected, recordedAt: new Date().toISOString() };
      try {
        await ports.create(recordKey, record);
        return { ...decision, record };
      } catch {
        // Check whether this request or another one already saved the record.
        const winner = readVerificationRecord(expected, await ports.get(recordKey));
        if (winner) return { ...decision, record: winner };
      }
    } catch {
      // Block the handoff if we can't confirm the record was saved.
    }
    return block("VERIFICATION_RECORD_UNAVAILABLE");
  }
  return { start, read, consume, verify };
}
