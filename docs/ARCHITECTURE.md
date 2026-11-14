# RootFlow Architecture v1.0 (proposed)

**Project:** CareTwin + CausalShip, an AI-assisted hospital operations planning app for Codegeist 2026.  
**Status:** Design proposal for team review, not a record of implemented features.  
**Source:** Project Brief v0.3 (7 November 2026), especially Sections 4, 7–9 and 11.

![Proposed RootFlow architecture](./architecture-v1.png)

## 1. Purpose and end-to-end flow

The proposed Forge app lets an operations manager test hospital workflow scenarios using **synthetic operational data only**, investigate modeled bottlenecks, compare interventions, and authorize Jira work items after reviewing the supporting evidence.

1. **Define:** A manager creates a scenario, for example 20% more admissions, using Forge Custom UI or the Rovo interface.
2. **Simulate:** CareTwin models arrivals, resources, queues and discharge stages across multiple seeded runs.
3. **Analyze:** CausalShip identifies capacity constraints and compares intervention scenarios against a shared baseline.
4. **Verify:** The Decision Verification Gateway checks input and result integrity, evidence sufficiency, uncertainty representation and constraints.
5. **Approve:** An authorized human approves a specific, versioned proposal; only then can the application create a Jira issue.
6. **Audit:** Store the scenario, versions, run evidence, review decision and Jira issue reference for later inspection.

**Scope boundary:** Results describe behavior **under the synthetic model and its assumptions**. They do not establish real-world clinical effectiveness or prove a real hospital causal mechanism. No patient records, clinical recommendations or autonomous real-world operations are in the first release.

## 2. Architecture layers and interfaces

| Layer | Proposed implementation | Responsibility |
| --- | --- | --- |
| Jira app UI | Forge Custom UI, React, TypeScript, Atlassian Design System | Scenario editor, job progress, comparison visualizations, review screen |
| Natural-language entry | Rovo agent and narrowly scoped Forge actions | Parse requests and call allowed scenario/read actions; **no direct approvals** |
| API/orchestration | Forge resolvers/functions, Zod validation | Authenticate, check authorizations, validate input, persist job intent, enqueue work |
| Background execution | Forge Async Events queue and consumer | Execute bounded simulations and evidence analysis outside the interactive request |
| CareTwin simulation | Deterministic TypeScript discrete-event model | Reproducible arrivals, service times, queues, capacities; Monte Carlo uncertainty |
| CausalShip analysis | Diagnostic and comparison modules | Candidate bottlenecks, model-based counterfactual runs, evidence provenance |
| Decision Verification Gateway | Backend policy/verification rules and approval integration | Check evidence, assumptions, constraints, proposal freshness and authorization |
| Data persistence | Forge hosted storage; evaluate Forge SQL/custom entities during feasibility spike | Scenarios, runs, status, results, evidence, proposals, approvals and audit events |
| Jira integration | Jira REST API through Forge | Create approved tasks, reconcile failures and track issue references |
| Optional reporting | Confluence integration | Human-readable reports; defer until core flow works |

**Deployment:** Prefer one modular Forge app for the MVP, not independently deployed microservices. Confirm current Forge limits, module compatibility, permissions and storage capabilities through an early proof of concept.

## 3. Long-running simulations: status and results

The UI must not await an entire simulation inside an interactive resolver.

```text
UI: Start simulation
  -> Forge resolver validates input/authorization
  -> persist SimulationRun(id, status=QUEUED, paramsHash, modelVersion, seed)
  -> enqueue jobId with Forge Async Events
  -> return {runId, status: "QUEUED"} immediately

Forge consumer:
  -> status=RUNNING, startedAt, progress checkpoints where practical
  -> run bounded simulation batches and verify outputs
  -> persist result + evidence with immutable version/hash
  -> status=COMPLETED (or FAILED with sanitized error code)

UI:
  -> poll getRunStatus(runId) with sensible backoff
  -> show QUEUED / RUNNING / COMPLETED / FAILED
  -> load persisted results when COMPLETED
```

Use **bounded job payloads**, progress updates and time budgets. For work exceeding one consumer's runtime, split into resumable, idempotent batches (such as simulation replications), store checkpoints, and aggregate only after successful completion. Measure actual Forge limits and costs rather than relying on illustrative numbers. Ensure retry behavior never duplicates results, approvals or Jira tasks.

## 4. Decision Verification Gateway: interfaces and ownership

The gateway is a **server-side enforcement layer**, not an AI prompt or a frontend-only confirmation.

**Inputs:** Proposal ID and version; scenario/run ID; model version; input hash and reproducibility seed; evidence records; outcome estimates and uncertainty; proposed intervention; constraint configuration; authenticated user and Jira context.

**Outputs:** `PASS`, `REVIEW_REQUIRED` or `BLOCK`, with structured reason codes, supporting evidence IDs, failed checks and the verified proposal version. `PASS` alone does **not** authorize execution.

**Proposed checks:**
- Model/data provenance available; results correspond to the current scenario and model version.
- Simulation succeeded, required metrics exist and numerical values are valid and within defined bounds.
- Intervention was actually evaluated against a comparable baseline; no unsupported causal claims.
- Uncertainty is shown with a defined estimation method; insufficient evidence triggers review/abstention.
- Intervention satisfies modeled resource/capacity constraints and approved scope.
- The approved proposal exactly matches the verified version; approvals cannot be replayed against edited proposals.
- Role and Jira permissions are verified again on the backend at the execution boundary.
- Issue creation uses an idempotency/reconciliation strategy to avoid duplicates after retries.

**Team ownership (proposed by Aila; subject to agreement):**
- **Lenin:** Gateway evidence checks, operational constraints, uncertainty labels, verification interface and tests.
- **Umar:** Proposal versioning, review/approval state machine, Jira task creation and idempotency.
- **Jacinta:** Security review, permission boundaries, audit design and adversarial test cases.
- **Aila / team:** Product scope, scenario acceptance criteria, integration reviews and end-to-end demo.

### Proposed approval state flow

`DRAFT -> SIMULATING -> ANALYZED -> VERIFIED -> PENDING_APPROVAL -> APPROVED/REJECTED -> ISSUE_CREATED`

A blocked or superseded proposal must never transition to `ISSUE_CREATED`. Store an audit event on every meaningful transition. Use optimistic concurrency or equivalent conditional updates to protect the version and approval state.

## 5. Suggested records and contracts

- `Scenario`: id, installationId, inputs, owner, version, createdAt.
- `SimulationRun`: id, scenarioId, modelVersion, seed, inputHash, state, startedAt, finishedAt, progress.
- `SimulationResult`: runId, outcome metrics, comparison baseline, uncertainty method/interval, outputHash.
- `EvidenceRecord`: id, runId, claim, source metric, method, assumptions, validity notes.
- `Proposal`: id, runId, intervention, evidenceIds, version, verificationStatus.
- `ApprovalDecision`: proposalId, proposalVersion, reviewer, decision, timestamp.
- `AuditEvent`: installationId, actor, action, target, version, timestamp, correlationId.

Every API operation must be installation-scoped, validate its inputs, and enforce permissions server-side. Prefer structured machine-readable evidence over LLM-generated confidence scores.

## 6. Verification and acceptance tests

- Identical inputs, model version and seeds produce reproducible outputs.
- Known synthetic queue/capacity scenarios yield expected monotonic changes within statistical tolerances.
- Baseline and intervention simulations are paired fairly and show uncertainty.
- Missing, stale or contradictory evidence returns `BLOCK` or `REVIEW_REQUIRED`, not fabricated certainty.
- Unauthorized actors cannot approve or create Jira issues.
- A modified proposal invalidates an earlier verification/approval decision.
- Repeated requests or timeouts do not create duplicate Jira tasks.
- Async execution survives retries and exposes actionable job status to the UI.
- A fresh Jira installation completes the scenario-to-approved-issue path.

## 7. Delivery sequence

1. **Forge feasibility:** minimal UI/resolver, queue-consumer, storage, Rovo action and Jira permission tests.
2. **Single vertical slice:** synthetic hospital discharge scenario -> reproducible simulation -> comparative analysis -> verification -> human approval -> Jira issue.
3. **Reliability:** uncertainty, evidence abstention, versioned records, async retries, audit trail and security tests.
4. **Polish:** richer dashboard, additional scenarios, optional Confluence reports and demonstration.

The brief targets 22 December 2026 for Codegeist submission; verify current official deadlines and platform requirements before release.

## 8. Questions for team review

1. Which discharge workflow and two interventions should be the first fully tested scenario?
2. Should the team use Forge SQL or custom entity storage after the feasibility spike?
3. What thresholds distinguish `PASS`, `REVIEW_REQUIRED` and `BLOCK`?
4. Which Jira project roles can approve proposals and which account creates issues?
5. What is the first end-to-end demonstration each owner can commit to?

> **Diagram note:** The PNG is a presentation-oriented *Excalidraw-style* image, not an editable `.excalidraw` source file. The arrows are conceptual; actual writes, audit logs and permission checks occur across multiple layers. The diagram is intentionally simplified and should not be interpreted as an implementation-complete design.
