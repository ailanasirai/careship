import assert from "node:assert/strict";
import test from "node:test";
import { dischargeFixture } from "../dist/demo/discharge-fixture.js";
import { analyzeDischarge } from "../dist/causalship/analysis.js";
import { verifyProposal } from "../dist/verification/gateway.js";

function snapshot(index = 0, modify = () => {}) {
  const { shared, scenario, baseline, options } = dischargeFixture();
  const { intervention, run: option } = options[index];
  modify(baseline, option);
  const analysis = analyzeDischarge(baseline, [{ run: option, intervention }]);
  const proposal = {
    ...shared, id: "proposal-1", version: 2, baselineRunId: baseline.id, optionRunId: option.id,
    intervention, evidenceId: analysis.comparisons[0].evidenceId,
  };
  return { proposal, scenario, baseline, option };
}
const request = { proposalId: "proposal-1", proposalVersion: 2 };
const verify = (records, query = request) =>
  verifyProposal({ loadCurrent: async () => records }, "demo-site", query);

test("compares options against one baseline, preserves assumptions and exposes stage evidence", () => {
  const { baseline, options } = dischargeFixture();
  const report = analyzeDischarge(baseline, options);
  assert.deepEqual(report.bottlenecks.candidates, ["pharmacy"]);
  assert.equal(report.bottlenecks.evidence[0].meanWaitMinutes, 30.2);
  assert.equal(report.comparisons[0].meanMinutesSaved, 14);
  assert.deepEqual(report.comparisons[0].uncertainty, {
    method: "observed range of paired differences", minMinutesSaved: 12, maxMinutesSaved: 16, seedCount: 5,
  });
  assert.deepEqual(report.comparisons[0].assumptions.option, options[0].run.assumptions);
  assert.equal(report.comparisons[1].meanMinutesSaved, 2.4);
  assert.notEqual(report.comparisons[0].evidenceId, report.comparisons[1].evidenceId);
});

test("reports tied candidates, and abstains when no stage has a wait", () => {
  const { baseline } = dischargeFixture();
  for (const row of baseline.replications) row.stages.transport.waitMinutes = row.stages.pharmacy.waitMinutes;
  assert.deepEqual(analyzeDischarge(baseline, []).bottlenecks.candidates, ["pharmacy", "transport"]);
  for (const row of baseline.replications) {
    for (const stage of Object.values(row.stages)) stage.waitMinutes = 0;
  }
  assert.deepEqual(analyzeDischarge(baseline, []).bottlenecks.candidates, []);
});

test("rejects an invalid comparison independently of its siblings", () => {
  const { baseline, options } = dischargeFixture();
  options[0].run.modelVersion = "other";
  const { comparisons } = analyzeDischarge(baseline, options);
  assert.deepEqual(comparisons[0], { ok: false, reason: "INCOMPARABLE_RUNS" });
  assert.equal(comparisons[1].ok, true);
});

test("recomputes deterministic evidence independent of replication order without modifying records", async () => {
  const records = snapshot();
  const original = await verify(records);
  records.option.replications.reverse();
  const reordered = await verify(records);
  assert.deepEqual(reordered, original);
  assert.equal(records.option.replications[0].seed, 105);
  assert.equal(original.status, "PASS");
  assert.equal(original.humanApprovalRequired, true);
  assert.equal(original.verifiedProposal.version, 2);
  assert.ok(original.evidenceIds.includes(records.proposal.evidenceId));
});

test("marks a mixed paired range for review even with a positive average", async () => {
  const decision = await verify(snapshot(1));
  assert.equal(decision.status, "REVIEW_REQUIRED");
  assert.deepEqual(decision.reasons, ["INCONSISTENT_BENEFIT"]);
  assert.equal(decision.comparison.uncertainty.minMinutesSaved, -1);
});

test("abstains for a single seed or no measured improvement", async () => {
  const records = snapshot(0, (baseline, option) => {
    baseline.replications.length = option.replications.length = 1;
    option.replications[0].dischargeMinutes = baseline.replications[0].dischargeMinutes;
  });
  const decision = await verify(records);
  assert.equal(decision.status, "REVIEW_REQUIRED");
  assert.deepEqual(decision.reasons, ["TOO_FEW_PAIRS", "NO_MEAN_BENEFIT"]);
});

test("requires review when every seed improves slightly but mean saving is below threshold", async () => {
  const records = snapshot(0, (baseline, option) => {
    for (let i = 0; i < baseline.replications.length; i++) {
      option.replications[i].dischargeMinutes = baseline.replications[i].dischargeMinutes - 1;
    }
  });
  const decision = await verify(records);
  assert.equal(decision.status, "REVIEW_REQUIRED");
  assert.deepEqual(decision.reasons, ["SMALL_MEAN_BENEFIT"]);
  assert.equal(decision.comparison.meanMinutesSaved, 1);
  assert.equal(decision.comparison.uncertainty.minMinutesSaved, 1);
});

for (const [label, mutate, reason] of [
  ["stale proposal", r => { r.proposal.version++; }, "STALE_PROPOSAL"],
  ["stale scenario", r => { r.scenario.scenarioVersion++; }, "STALE_SCENARIO"],
  ["foreign installation", r => { r.proposal.installationId = "other"; }, "SCOPE_MISMATCH"],
  ["two foreign runs", r => { r.baseline.installationId = r.option.installationId = "other"; }, "RUN_BINDING_MISMATCH"],
  ["wrong input hash", r => { r.option.inputHash = "a".repeat(64); }, "INCOMPARABLE_RUNS"],
  ["wrong model", r => { r.option.modelVersion = "v2"; }, "INCOMPARABLE_RUNS"],
  ["wrong selected run", r => { r.proposal.optionRunId = "another"; }, "RUN_BINDING_MISMATCH"],
  ["baseline reused as option", r => { r.option.id = r.baseline.id; }, "INCOMPARABLE_RUNS"],
  ["changed baseline capacity", r => { r.scenario.baselineCapacity = { ...r.scenario.baselineCapacity, pharmacy: 3 }; }, "RUN_BINDING_MISMATCH"],
  ["unsupported intervention", r => { r.proposal.intervention.stage = "transport"; }, "INTERVENTION_MISMATCH"],
  ["unevaluated change", r => { r.option.capacity.paperwork++; }, "INTERVENTION_MISMATCH"],
  ["over capacity", r => { r.scenario.capacityLimits.pharmacy = 2; }, "CAPACITY_LIMIT"],
  ["edited result", r => { r.option.replications[0].dischargeMinutes++; }, "STALE_EVIDENCE"],
  ["edited assumption", r => { r.option.assumptions.push("Additional staff are on call."); }, "STALE_EVIDENCE"],
  ["missing assumptions", r => { r.option.assumptions = []; }, "INVALID_OPTION"],
  ["missing stage metric", r => { delete r.baseline.replications[0].stages.pharmacy; }, "INVALID_BASELINE"],
  ["out-of-range utilization", r => { r.option.replications[0].stages.pharmacy.utilization = 1.1; }, "INVALID_OPTION"],
  ["non-finite result", r => { r.option.replications[0].dischargeMinutes = Infinity; }, "INVALID_OPTION"],
  ["failed simulation", r => { r.option.status = "FAILED"; }, "INVALID_OPTION"],
  ["non-synthetic data", r => { r.baseline.dataKind = "LIVE"; }, "INVALID_BASELINE"],
  ["duplicate baseline seed", r => { r.baseline.replications[1].seed = 101; }, "DUPLICATE_BASELINE_SEED"],
  ["duplicate option seed", r => { r.option.replications[1].seed = 101; }, "UNPAIRED_SEEDS"],
  ["unmatched seed", r => { r.option.replications[0].seed = 99; }, "UNPAIRED_SEEDS"],
  ["missing seed", r => { r.option.replications.pop(); }, "UNPAIRED_SEEDS"],
  ["missing capacity limit", r => { delete r.scenario.capacityLimits.pharmacy; }, "INVALID_RECORDS"],
  ["unverified proposal text", r => { r.proposal.action = "another change"; }, "INVALID_RECORDS"],
]) {
  test(`blocks ${label}`, async () => {
    const records = snapshot();
    mutate(records);
    const decision = await verify(records);
    assert.equal(decision.status, "BLOCK");
    assert.deepEqual(decision.reasons, [reason]);
    assert.equal(decision.verifiedProposal, null);
  });
}

test("validates resolver input before reading and uses the trusted installation in the lookup", async () => {
  let calls = 0;
  const source = { async loadCurrent(installation, proposal) {
    calls++;
    assert.equal(installation, "demo-site");
    assert.equal(proposal, request.proposalId);
    return null;
  } };
  const injected = await verifyProposal(source, "demo-site", { ...request, status: "PASS" });
  assert.deepEqual(injected.reasons, ["INVALID_REQUEST"]);
  assert.equal(calls, 0);
  const missing = await verifyProposal(source, "demo-site", request);
  assert.deepEqual(missing.reasons, ["MISSING_RECORDS"]);
  assert.equal(calls, 1);
});

test("storage failure blocks verification", async () => {
  const decision = await verifyProposal({ loadCurrent: async () => { throw Error("storage unavailable"); } },
    "demo-site", request);
  assert.equal(decision.status, "BLOCK");
  assert.deepEqual(decision.reasons, ["SOURCE_UNAVAILABLE"]);
});

test("verification digest binds the current proposal version and capacity policy", async () => {
  const records = snapshot();
  const first = await verify(records);
  records.scenario.capacityLimits.pharmacy++;
  const second = await verify(records);
  assert.notEqual(first.verifiedProposal.digest, second.verifiedProposal.digest);
  records.proposal.version++;
  const third = await verify(records, { ...request, proposalVersion: records.proposal.version });
  assert.notEqual(second.verifiedProposal.digest, third.verifiedProposal.digest);
});
