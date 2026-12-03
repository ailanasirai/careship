import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "@forge/manifest";
import { Queue } from "@forge/events";
import { kvs } from "@forge/kvs";
import * as handlers from "../src/index.js";
import { callerOwner, planning } from "../dist/forge/planning.js";

const site = "site-1";
const owner = callerOwner(site, { principal: { accountId: "manager" } });
function setup() {
  const entries = new Map();
  const events = [];
  const ports = {
    get: async key => structuredClone(entries.get(key)),
    set: async (key, value) => entries.set(key, structuredClone(value)),
    create: async (key, value) => {
      if (entries.has(key)) throw Error("Record exists");
      entries.set(key, structuredClone(value));
    },
    enqueue: async body => String(events.push(body)),
    failed: async () => false,
  };
  return { entries, events, ports, service: planning(ports, site) };
}

test("Atlassian manifest validation passes and every function resolves to its backend export", async () => {
  const result = await validate();
  assert.equal(result.success, true, JSON.stringify(result.errors));
  const { modules, permissions } = result.manifestObject.typedContent;
  for (const fn of modules.function) {
    const [file, name] = fn.handler.split(".");
    assert.equal(file, "index");
    assert.equal(typeof handlers[name], "function");
  }
  assert.deepEqual(modules["rovo:agent"][0].actions, modules.action.map(action => action.key));
  assert.deepEqual(modules.action.map(action => action.actionVerb), ["TRIGGER", "GET", "TRIGGER"]);
  assert.deepEqual(permissions.scopes, ["storage:app", "read:jira-work", "write:jira-work"]);
});

test("Jira and Rovo caller contexts resolve to the same private scope", () => {
  assert.equal(callerOwner(site, { accountId: "manager" }), owner);
  assert.notEqual(callerOwner("site-2", { accountId: "manager" }), owner);
  assert.throws(() => callerOwner(site, { payload: { accountId: "manager" } }));
});

test("Rovo starts a job and the Jira resolver reads and verifies its results for the same caller", async t => {
  const entries = new Map();
  let event;
  globalThis.__forge_runtime__ = { appContext: { installationId: "site-a" }, lambdaContext: {} };
  t.after(() => { delete globalThis.__forge_runtime__; });
  t.mock.method(kvs, "get", async key => entries.get(key));
  t.mock.method(kvs, "set", async (key, value) => entries.set(key, structuredClone(value)));
  t.mock.method(Queue.prototype, "push", async input => { event = input; return { jobId: "job-1" }; });
  const context = { principal: { accountId: "user-a" } };
  const queued = await handlers.startAnalysis({ admissionsIncrease: 20, accountId: "another" }, context);
  assert.equal(queued.status, "QUEUED");
  await handlers.consume(event);
  const invoke = (functionKey, payload) => handlers.handler({ call: { functionKey, payload }, context: {} }, context);
  const report = await invoke("readAnalysis", {});
  assert.equal(report.status, "COMPLETED");
  const { proposalId, proposalVersion } = report.options[0];
  const query = { proposalId, proposalVersion };
  const verdict = await invoke("verifyAnalysis", query);
  assert.equal(verdict.status, "PASS");
  assert.deepEqual(await handlers.verifyAnalysis(query, context), verdict);
  assert.equal((await handlers.readAnalysis({ owner, accountId: "user-a" },
    { principal: { accountId: "another" } })).status, "NOT_STARTED");
});

test("starts, queues, publishes a comparison, and verifies each persisted version", async () => {
  const { service, events } = setup();
  assert.equal((await service.read(owner)).status, "NOT_STARTED");
  assert.equal((await service.start(owner, 10)).status, "UNSUPPORTED_SCENARIO");
  assert.equal(events.length, 0);
  await service.start(owner, 20);
  assert.equal((await service.start(owner, 20)).status, "QUEUED");
  assert.equal(events.length, 1);
  await service.consume(events[0]);
  const report = await service.read(owner);
  assert.equal(report.status, "COMPLETED");
  assert.deepEqual(report.bottlenecks.candidates, ["pharmacy"]);
  assert.match(report.dataSource, /simulation/i);
  assert.equal(report.options[0].pairs.length, 10);
  assert.equal(report.options[0].uncertainty.seedCount, 10);
  for (const [i, { proposalId, proposalVersion, evidenceId }] of report.options.entries()) {
    const verdict = await service.verify(owner, { proposalId, proposalVersion });
    assert.equal(verdict.status, ["PASS", "REVIEW_REQUIRED"][i]);
    assert.ok(verdict.evidenceIds.includes(evidenceId));
    assert.deepEqual((await service.verify(owner, { proposalId, proposalVersion: 2 })).reasons, ["STALE_PROPOSAL"]);
  }
  await service.consume(events[0]);
  const restored = await service.start(owner, 20);
  assert.deepEqual(restored.options.map(option => option.verification.status), ["PASS", "REVIEW_REQUIRED"]);
  assert.deepEqual(restored.options.map(option => option.evidenceId), report.options.map(option => option.evidenceId));
  assert.equal(events.length, 1);
});

test("a different user cannot read or verify the first user's proposals", async () => {
  const { service } = setup();
  await service.consume({ owner });
  const { proposalId, proposalVersion } = (await service.read(owner)).options[0];
  const other = callerOwner(site, { accountId: "someone-else" });
  assert.equal((await service.read(other)).status, "NOT_STARTED");
  await service.consume({ owner: other });
  assert.deepEqual((await service.verify(other, { proposalId, proposalVersion })).reasons, ["MISSING_RECORDS"]);
});

test("completed evidence survives a fast consumer and duplicate delivery", async () => {
  const { service, ports } = setup();
  ports.enqueue = async body => { await service.consume(body); return "1"; };
  await service.start(owner, 20);
  assert.equal((await service.read(owner)).status, "COMPLETED");
  await assert.rejects(service.consume({ owner: "invalid" }));
});

test("a snapshot from an older model is invalidated instead of reused", async () => {
  const { service, entries, events, ports } = setup();
  await service.start(owner, 20);
  await service.consume(events.shift());
  const old = [...entries.values()].find(value => value.scenario);
  const oldReceipt = [...entries.values()].find(value => value.jobId);
  old.scenario.modelVersion = "demo-fixture-v1";
  delete oldReceipt.modelVersion;
  const { id: proposalId, version: proposalVersion } = old.options[0].proposal;
  assert.equal((await service.read(owner)).status, "NOT_STARTED");
  assert.deepEqual((await service.verify(owner, { proposalId, proposalVersion })).reasons, ["MISSING_RECORDS"]);
  assert.equal((await service.start(owner, 20)).status, "QUEUED");
  assert.equal(events.length, 1);
  assert.equal((await service.read(owner)).status, "QUEUED");
  assert.equal((await service.start(owner, 20)).status, "QUEUED");
  assert.equal(events.length, 1);
  const failed = ports.failed;
  ports.failed = async () => true;
  assert.equal((await service.read(owner)).status, "FAILED");
  ports.failed = failed;
  await service.consume(events[0]);
  const fresh = await service.read(owner);
  assert.equal(fresh.status, "COMPLETED");
  assert.equal([...entries.values()].find(value => value.scenario).scenario.modelVersion, "des-engine-v0.1");
});

test("queue rejection and failed jobs can be retried", async () => {
  const { service, ports, events } = setup();
  const enqueue = ports.enqueue;
  ports.enqueue = async () => { throw Error("queue unavailable"); };
  await assert.rejects(service.start(owner, 20));
  assert.equal((await service.read(owner)).status, "NOT_STARTED");
  ports.enqueue = enqueue;
  await service.start(owner, 20);
  ports.failed = async () => true;
  assert.equal((await service.read(owner)).status, "FAILED");
  ports.failed = async () => { throw Error("queue stats unavailable"); };
  assert.equal((await service.read(owner)).status, "FAILED");
  await service.start(owner, 20);
  assert.equal(events.length, 2);
});

test("two concurrent checks produce one durable record that Jira and Rovo can read", async () => {
  const { service, entries } = setup();
  await service.consume({ owner });
  const { options } = await service.read(owner);
  assert.equal(options[1].verification, null);
  const { proposalId, proposalVersion, pairs, outcomes } = options[1];
  const pair = pairs.find(pair => pair.seed === 103);
  assert.equal(pair.seed, 103);
  assert.equal(pair.baselineMinutes, 27.57);
  assert.equal(pair.optionMinutes, 25.77);
  assert.ok(Math.abs(pair.minutesSaved - 1.8) < 1e-9);
  assert.deepEqual(outcomes, { improved: 10, unchanged: 0, worsened: 0 });
  const transportWait = options[1].stageWaitChanges.find(row => row.stage === "transport");
  assert.equal(transportWait.baselineMeanMinutes, 2.116);
  assert.equal(transportWait.optionMeanMinutes, 0.261);
  assert.ok(Math.abs(transportWait.meanMinutesSaved - 1.855) < 1e-9);
  assert.equal(options[1].stageWaitChanges.find(row => row.stage === "pharmacy").meanMinutesSaved, 0);
  const request = { proposalId, proposalVersion };
  const [a, b] = await Promise.all([service.verify(owner, request), service.verify(owner, request)]);
  assert.deepEqual(a.record, b.record);
  assert.equal(a.record.status, "REVIEW_REQUIRED");
  assert.equal(a.record.proposalId, proposalId);
  assert.equal(a.record.proposalVersion, proposalVersion);
  assert.deepEqual(a.record.reasons, ["SMALL_MEAN_BENEFIT"]);
  assert.equal(entries.size, 2); // snapshot and first recorded verification
  const saved = (await service.read(owner)).options[1].verification;
  assert.deepEqual(saved, a.record);
});

test("an old verification disappears when the proposal or its capacity constraints change", async () => {
  const { service, entries } = setup();
  await service.consume({ owner });
  const { proposalId, proposalVersion } = (await service.read(owner)).options[0];
  const initial = await service.verify(owner, { proposalId, proposalVersion });
  const snapshot = [...entries.values()].find(value => value.scenario);
  snapshot.options[0].proposal.version++;
  assert.equal((await service.read(owner)).options[0].verification, null);
  assert.deepEqual((await service.verify(owner, { proposalId, proposalVersion })).reasons, ["STALE_PROPOSAL"]);
  const renewed = await service.verify(owner, { proposalId, proposalVersion: proposalVersion + 1 });
  assert.notEqual(renewed.record.recordId, initial.record.recordId);
  snapshot.scenario.capacityLimits.pharmacy = snapshot.baseline.capacity.pharmacy;
  assert.deepEqual((await service.read(owner)).options[0].blocked, ["CAPACITY_LIMIT"]);
  assert.deepEqual((await service.verify(owner, { proposalId, proposalVersion: proposalVersion + 1 })).reasons, ["CAPACITY_LIMIT"]);
});

test("recovers a completed write after a lost response and blocks an unrecorded or corrupt decision", async () => {
  const { service, entries, ports } = setup();
  await service.consume({ owner });
  const { proposalId, proposalVersion } = (await service.read(owner)).options[0];
  const request = { proposalId, proposalVersion };
  const create = ports.create;
  ports.create = async () => { throw Error("write failed"); };
  assert.deepEqual((await service.verify(owner, request)).reasons, ["VERIFICATION_RECORD_UNAVAILABLE"]);
  ports.create = async (...args) => { await create(...args); throw Error("response lost"); };
  const recovered = await service.verify(owner, request);
  assert.equal(recovered.status, "PASS");
  const record = [...entries.values()].find(value => value.recordId);
  record.status = "REVIEW_REQUIRED";
  assert.equal((await service.read(owner)).options[0].verification, null);
  assert.deepEqual((await service.verify(owner, request)).reasons, ["VERIFICATION_RECORD_UNAVAILABLE"]);
});
