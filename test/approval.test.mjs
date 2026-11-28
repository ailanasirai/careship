import assert from "node:assert/strict";
import test from "node:test";
import { auditLog } from "../dist/audit/log.js";
import { readApproval } from "../dist/approval/decision.js";
import { approval } from "../dist/forge/approval.js";
import { callerOwner, planning } from "../dist/forge/planning.js";

const site = "site-1";
const owner = callerOwner(site, { principal: { accountId: "manager" } });

function setup() {
  const entries = new Map();
  const issues = [];
  const ports = {
    get: async key => structuredClone(entries.get(key)),
    set: async (key, value) => entries.set(key, structuredClone(value)),
    create: async (key, value) => {
      if (entries.has(key)) throw Error("Record exists");
      entries.set(key, structuredClone(value));
    },
    enqueue: async () => "job-1",
    failed: async () => false,
    createIssue: async fields => {
      issues.push(fields);
      return { key: `ROOT-${issues.length}`, id: String(issues.length) };
    },
  };
  return { entries, issues, ports, plan: planning(ports, site), flow: approval(ports, site) };
}

async function seeded() {
  const state = setup();
  await state.plan.consume({ owner });
  const report = await state.plan.read(owner);
  const [pass, review] = report.options;
  return { ...state, report, pass, review };
}

test("only a PASS proposal can be approved, and a rejection is always allowed", async () => {
  const { flow, pass, review } = await seeded();
  const approvePass = await flow.decide(owner, {
    proposalId: pass.proposalId, proposalVersion: pass.proposalVersion, decision: "APPROVED", note: "Agreed with pharmacy.",
  });
  assert.equal(approvePass.status, "RECORDED");
  assert.equal(approvePass.approval.decision, "APPROVED");
  assert.equal(approvePass.approval.note, "Agreed with pharmacy.");
  assert.match(approvePass.approval.approvalId, /^approval:[a-f0-9]{64}$/);

  const approveReview = await flow.decide(owner, {
    proposalId: review.proposalId, proposalVersion: review.proposalVersion, decision: "APPROVED",
  });
  assert.equal(approveReview.status, "BLOCK");
  assert.deepEqual(approveReview.reasons, ["APPROVAL_REQUIRES_PASS"]);

  const rejectReview = await flow.decide(owner, {
    proposalId: review.proposalId, proposalVersion: review.proposalVersion, decision: "REJECTED",
  });
  assert.equal(rejectReview.status, "RECORDED");
  assert.equal(rejectReview.approval.decision, "REJECTED");
});

test("the first decision wins and a repeat click does not overwrite it", async () => {
  const { flow, pass } = await seeded();
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  const first = await flow.decide(owner, { ...request, decision: "REJECTED" });
  assert.equal(first.replayed, false);
  const second = await flow.decide(owner, { ...request, decision: "APPROVED" });
  assert.equal(second.status, "RECORDED");
  assert.equal(second.replayed, true);
  assert.equal(second.approval.decision, "REJECTED");
  assert.equal(second.approval.approvalId, first.approval.approvalId);
});

test("a task is created only after approval and a retry returns the same issue", async () => {
  const { flow, issues, pass } = await seeded();
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };

  assert.deepEqual((await flow.createTask(owner, request, { projectKey: "OPS" })).reasons, ["APPROVAL_REQUIRED"]);
  assert.equal(issues.length, 0);

  await flow.decide(owner, { ...request, decision: "APPROVED" });
  const created = await flow.createTask(owner, request, { projectKey: "OPS" });
  assert.equal(created.status, "CREATED");
  assert.equal(created.task.key, "ROOT-1");
  assert.equal(created.replayed, false);
  assert.equal(issues.length, 1);

  const retried = await flow.createTask(owner, request, { projectKey: "OPS" });
  assert.equal(retried.replayed, true);
  assert.equal(retried.task.key, "ROOT-1");
  assert.equal(issues.length, 1);

  const fields = issues[0];
  assert.equal(fields.project.key, "OPS");
  assert.equal(fields.issuetype.name, "Task");
  assert.match(fields.summary, /pharmacy slot/);
  assert.match(fields.summary, /simulated/);
  assert.deepEqual(fields.labels, ["rootflow", "simulated", "human-approved", "healthcare-ops"]);
  const text = JSON.stringify(fields.description);
  assert.match(text, /not measured outcomes and not proven causes/);
  assert.match(text, new RegExp(pass.evidenceId));
});

test("a rejected proposal and a missing project never reach Jira", async () => {
  const { flow, issues, review, pass } = await seeded();
  const request = { proposalId: review.proposalId, proposalVersion: review.proposalVersion };
  await flow.decide(owner, { ...request, decision: "REJECTED" });
  assert.deepEqual((await flow.createTask(owner, request, { projectKey: "OPS" })).reasons, ["APPROVAL_REJECTED"]);

  const passRequest = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  await flow.decide(owner, { ...passRequest, decision: "APPROVED" });
  assert.deepEqual((await flow.createTask(owner, passRequest, {})).reasons, ["PROJECT_NOT_FOUND"]);
  assert.equal(issues.length, 0);
});

test("editing the proposal invalidates the earlier approval", async () => {
  const { flow, entries, pass } = await seeded();
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  await flow.decide(owner, { ...request, decision: "APPROVED" });
  const snapshot = [...entries.values()].find(value => value.scenario);
  snapshot.options[0].proposal.version++;
  const next = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion + 1 };
  assert.deepEqual((await flow.createTask(owner, next, { projectKey: "OPS" })).reasons, ["APPROVAL_REQUIRED"]);
});

test("a tampered approval record cannot unlock Jira", async () => {
  const { flow, entries, review } = await seeded();
  const request = { proposalId: review.proposalId, proposalVersion: review.proposalVersion };
  await flow.decide(owner, { ...request, decision: "REJECTED" });
  const [key, record] = [...entries.entries()].find(([name]) => name.includes(":approval:"));
  assert.equal(readApproval(record).decision, "REJECTED");
  entries.set(key, { ...record, decision: "APPROVED" });
  assert.equal(readApproval(entries.get(key)), null);
  assert.deepEqual((await flow.createTask(owner, request, { projectKey: "OPS" })).reasons, ["APPROVAL_REQUIRED"]);
});

test("the audit trail records the decision and the Jira outcome", async () => {
  const { flow, ports, pass, review } = await seeded();
  await flow.decide(owner, { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion, decision: "APPROVED" });
  await flow.createTask(owner, { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion }, { projectKey: "OPS" });
  await flow.decide(owner, { proposalId: review.proposalId, proposalVersion: review.proposalVersion, decision: "REJECTED" });

  const events = await auditLog(ports, owner).list();
  assert.deepEqual(events.map(event => event.action), ["PROPOSAL_APPROVED", "JIRA_TASK_CREATED", "PROPOSAL_REJECTED"]);
  assert.equal(events[1].detail, "Jira issue ROOT-1 in OPS");
  assert.equal(events[0].proposalId, pass.proposalId);
  assert.equal(events[0].actor, owner);
  assert.match(events[0].at, /^\d{4}-\d{2}-\d{2}T/);
});

test("a Jira failure blocks the handoff and is written to the audit trail", async () => {
  const { flow, ports, pass } = await seeded();
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  await flow.decide(owner, { ...request, decision: "APPROVED" });
  ports.createIssue = async () => { throw Error("Jira 403: no permission to create issues"); };

  const blocked = await flow.createTask(owner, request, { projectKey: "OPS" });
  assert.deepEqual(blocked.reasons, ["TASK_CREATE_FAILED"]);

  const events = await auditLog(ports, owner).list();
  assert.equal(events.at(-1).action, "JIRA_TASK_FAILED");
  assert.match(events.at(-1).detail, /Jira 403/);

  // A later retry with a working client still succeeds.
  ports.createIssue = async () => ({ key: "ROOT-9" });
  assert.equal((await flow.createTask(owner, request, { projectKey: "OPS" })).task.key, "ROOT-9");
});

test("another user cannot approve or execute the first user's proposal", async () => {
  const { flow, pass } = await seeded();
  const other = callerOwner(site, { principal: { accountId: "intruder" } });
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  const denied = await flow.decide(other, { ...request, decision: "APPROVED" });
  assert.equal(denied.status, "BLOCK");
  assert.deepEqual(denied.reasons, ["MISSING_RECORDS"]);
  assert.deepEqual((await flow.createTask(other, request, { projectKey: "OPS" })).reasons, ["MISSING_RECORDS"]);
});

test("the UI can read the decision and the task for one proposal", async () => {
  const { flow, pass } = await seeded();
  const request = { proposalId: pass.proposalId, proposalVersion: pass.proposalVersion };
  assert.deepEqual(await flow.status(owner, request), { approval: null, task: null });
  await flow.decide(owner, { ...request, decision: "APPROVED" });
  const approved = await flow.status(owner, request);
  assert.equal(approved.approval.decision, "APPROVED");
  assert.equal(approved.task, null);
  await flow.createTask(owner, request, { projectKey: "OPS" });
  const done = await flow.status(owner, request);
  assert.equal(done.task.key, "ROOT-1");
});
