# Decisions

This file records decisions that affect the RootFlow architecture. Update it only after team agreement.

## 2026-11-28 — Use Forge KVS instead of Forge SQL for the walking skeleton

**Decision:** Store scenarios, verification records, approvals, Jira task references and the audit trail in Forge Key-Value Storage (KVS).

**Reason:** KVS is available immediately and is sufficient for the November walking skeleton. Forge SQL schema creation can delay the demo, and the current data volume is small.

**Impact:** The `Forge SQL schema draft` item in the playbook is deferred until the team agrees that SQL is needed. Storage access is isolated behind small port interfaces in `src/forge/`, so a later migration can replace KVS without changing the approval or Jira workflow.

**Status:** Applied in PR #2. Needs team acknowledgement in the group.

## 2026-11-28 — Register RootFlow under Umar's Developer Space

**Decision:** RootFlow is registered under Umar Akhtar's Developer Space because no RootFlow app existed in Aila's developer console.

**App ID:** `ari:cloud:ecosystem::app/035d3941-217a-4b7c-8681-bb4a13d49107`

**Impact:** All team members use this app ID in `manifest.yml`. The installation link is shared separately and is not committed to the repository.

**Status:** Applied and pushed to PR #2.
