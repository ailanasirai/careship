import assert from "node:assert/strict";
import test from "node:test";
import { runEngine } from "../dist/engine/simulate.js";
import { runSchema, scenarioSchema } from "../dist/causalship/contracts.js";
import { analyzeDischarge } from "../dist/causalship/analysis.js";

const mean = (run) =>
  run.replications.reduce((sum, x) => sum + x.dischargeMinutes, 0) / run.replications.length;

test("same seeds give identical output on every run", () => {
  assert.deepEqual(runEngine(), runEngine());
});

test("every run and the scenario match the contracts.ts schemas", () => {
  const result = runEngine();
  assert.ok(scenarioSchema.safeParse(result.scenario).success);
  assert.ok(runSchema.safeParse(result.baseline).success);
  for (const option of result.options) {
    assert.ok(runSchema.safeParse(option.run).success);
  }
});

test("baseline and options use the same 10 seeds", () => {
  const result = runEngine();
  const seeds = result.baseline.replications.map((x) => x.seed);
  assert.equal(seeds.length, 10);
  for (const option of result.options) {
    assert.deepEqual(option.run.replications.map((x) => x.seed), seeds);
  }
});

test("all runs are labelled synthetic and share one input hash", () => {
  const result = runEngine();
  const runs = [result.baseline, ...result.options.map((o) => o.run)];
  for (const run of runs) {
    assert.equal(run.dataKind, "SYNTHETIC");
    assert.equal(run.inputHash, result.shared.inputHash);
  }
});

test("pharmacy is the bottleneck and extra pharmacy saves more than extra transport", () => {
  const result = runEngine();
  const analysis = analyzeDischarge(result.baseline, result.options);
  assert.deepEqual(analysis.bottlenecks.candidates, ["pharmacy"]);
  const saved = (id) => mean(result.baseline) - mean(result.options.find((o) => o.run.id === id).run);
  assert.ok(saved("extra-pharmacy") > saved("extra-transport"));
});