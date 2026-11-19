import { z } from "zod";

export const stages = ["pharmacy", "transport", "paperwork"] as const;
const stage = z.enum(stages);
export type Stage = z.infer<typeof stage>;

const id = z.string().trim().min(1).max(256);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const version = count.positive();
const minutes = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER);
const capacity = z.record(stage, count);
const inputHash = z.string().regex(/^[a-f0-9]{64}$/);
const assumptions = z.array(z.string().trim().min(1).max(512)).min(1).max(32);

export const contextSchema = z.object({
  installationId: id,
  scenarioId: id,
  scenarioVersion: version,
  modelVersion: id,
  // Hash of the settings both runs share, including workload and shift length.
  inputHash,
});

export const scenarioSchema = contextSchema.extend({
  baselineRunId: id,
  baselineCapacity: capacity,
  capacityLimits: capacity,
});

export const runSchema = contextSchema.extend({
  id,
  dataKind: z.literal("SYNTHETIC"),
  status: z.literal("COMPLETED"),
  capacity,
  assumptions,
  replications: z.array(z.object({
    seed: count,
    dischargeMinutes: minutes,
    stages: z.record(stage, z.object({
      waitMinutes: minutes,
      utilization: z.number().min(0).max(1),
    })),
  })).min(1).max(10000),
});

// Each option adds capacity at one stage.
export const interventionSchema = z.strictObject({
  stage,
  additionalSlots: count.positive(),
});

export const proposalSchema = contextSchema.extend({
  id,
  version,
  baselineRunId: id,
  optionRunId: id,
  evidenceId: z.string().regex(/^discharge:[a-f0-9]{64}$/),
  intervention: interventionSchema,
}).strict();

export const requestSchema = z.strictObject({ proposalId: id, proposalVersion: version });
export type Run = z.infer<typeof runSchema>;
export type Scenario = z.infer<typeof scenarioSchema>;
export type Proposal = z.infer<typeof proposalSchema>;
export type Intervention = z.infer<typeof interventionSchema>;
export type Context = z.infer<typeof contextSchema>;

export function sameContext(left: Context, right: Context) {
  return left.installationId === right.installationId && left.scenarioId === right.scenarioId
    && left.scenarioVersion === right.scenarioVersion && left.modelVersion === right.modelVersion
    && left.inputHash === right.inputHash;
}
