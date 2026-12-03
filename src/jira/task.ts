import type { Intervention, Stage } from "../causalship/contracts.js";

// Plain data in, Jira REST v3 `fields` object out. No Forge imports, so the
// payload is unit-testable and the demo can run without a live site.
export interface IssueDraft {
  projectKey: string;
  proposalId: string;
  proposalVersion: number;
  proposalDigest: string;
  verificationRecordId: string;
  policyVersion: string;
  evidenceId: string;
  dataSource: string;
  intervention: Intervention;
  meanMinutesSaved: number;
  uncertainty: { minMinutesSaved: number; maxMinutesSaved: number; seedCount: number };
  outcomes: { improved: number; unchanged: number; worsened: number };
  assumptions: string[];
  decidedBy: string;
  decidedAt: string;
}

const stageLabel: Record<Stage, string> = {
  pharmacy: "pharmacy", transport: "transport", paperwork: "paperwork",
};

type Node = Record<string, unknown>;

function paragraph(text: string): Node {
  const clean = text.trim();
  return { type: "paragraph", content: clean ? [{ type: "text", text: clean }] : [] };
}

function heading(text: string): Node {
  return { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text }] };
}

function bullets(items: string[]): Node {
  const list = items.map(text => text.trim()).filter(Boolean);
  if (!list.length) return paragraph("None recorded.");
  return {
    type: "bulletList",
    content: list.map(text => ({ type: "listItem", content: [paragraph(text)] })),
  };
}

export function taskSummary(draft: IssueDraft) {
  const slots = `${draft.intervention.additionalSlots} extra ${stageLabel[draft.intervention.stage]} slot`
    + (draft.intervention.additionalSlots === 1 ? "" : "s");
  const saving = draft.meanMinutesSaved.toFixed(1);
  const summary = `CareShip: ${slots} — ${saving} min mean discharge saving (simulated)`;
  return summary.length <= 255 ? summary : `${summary.slice(0, 252)}...`;
}

/**
 * Build the Jira issue. Labels carry the honesty requirement from the playbook:
 * every output is marked simulated and human-approved, never observed fact.
 */
export function issueFields(draft: IssueDraft) {
  const range = `${draft.uncertainty.minMinutesSaved.toFixed(1)} to `
    + `${draft.uncertainty.maxMinutesSaved.toFixed(1)} min across ${draft.uncertainty.seedCount} paired runs`;
  return {
    project: { key: draft.projectKey },
    issuetype: { name: "Task" },
    summary: taskSummary(draft),
    labels: ["careship", "simulated", "human-approved", "healthcare-ops"],
    description: {
      type: "doc",
      version: 1,
      content: [
        heading("Human-approved simulated intervention"),
        paragraph(
          "This task was created only after a manager reviewed the evidence and approved "
          + "the proposal. The figures below are model-based what-if estimates from synthetic "
          + "data. They are not measured outcomes and not proven causes.",
        ),
        bullets([
          `Intervention: ${draft.intervention.additionalSlots} additional `
            + `${stageLabel[draft.intervention.stage]} slot(s).`,
          `Mean modeled discharge time saved: ${draft.meanMinutesSaved.toFixed(1)} minutes.`,
          `Observed range across paired seeds: ${range}.`,
          `Paired runs improved ${draft.outcomes.improved}, unchanged ${draft.outcomes.unchanged}, `
            + `worsened ${draft.outcomes.worsened}.`,
        ]),
        heading("Assumptions"),
        bullets(draft.assumptions),
        heading("Provenance"),
        bullets([
          `Proposal ${draft.proposalId} version ${draft.proposalVersion}.`,
          `Proposal digest ${draft.proposalDigest}.`,
          `Evidence ${draft.evidenceId}.`,
          `Verification record ${draft.verificationRecordId}.`,
          `Gateway policy ${draft.policyVersion}.`,
          `Data source ${draft.dataSource}.`,
          `Approved by account ${draft.decidedBy} at ${draft.decidedAt}.`,
        ]),
        heading("Labels"),
        paragraph("simulated · human-approved · evidence-verified"),
      ],
    },
  };
}
