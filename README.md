<p align="center">
  <img src="docs/banner.png" alt="CareShip: test the decision before you act" width="100%">
</p>

# CareShip

Simulation-driven, evidence-based hospital operations planning inside Jira, built on Atlassian Forge for [Codegeist 2026](https://codegeist2026.devpost.com/).

> **Scope:** synthetic data only, operational planning only, no clinical advice. Results are model-based what-if estimates, not measured outcomes or proven causes.

**Contents:** [Problem](#the-problem) · [How it works](#how-it-works) · [Results](#demo-results) · [Architecture](#architecture) · [Methodology](#methodology) · [Tech stack](#tech-stack) · [Judge setup](#judge-and-demo-setup) · [Development](#development-installation) · [Team](#team-and-contributions) · [Roadmap](#limitations-and-roadmap)

## The problem

When admissions rise, an operations manager has to decide where to add capacity. CareShip lets them test the options first, check the evidence, and keep a record of who decided what.

The demo asks: during an eight-hour discharge shift with 20% more admissions, does one extra slot help more in **pharmacy** or **transport**?

## How it works

```mermaid
flowchart LR
    A[Analyze scenario] --> B[Simulate baseline and options]
    B --> C{Verification Gateway}
    C -->|PASS| D[Human review]
    C -->|REVIEW_REQUIRED| E[Cannot be approved, can be rejected]
    C -->|BLOCK| F[Stopped]
    D -->|Approve| G[Create Jira task]
    D -->|Reject| H[Audit trail]
    G --> H
```

## Demo results

Baseline (mean wait and utilization):

| Stage | Mean wait | Utilization |
| --- | --- | --- |
| Pharmacy | 22.0 min | 96% |
| Transport | 2.1 min | 63% |
| Paperwork | 1.0 min | 46% |

Options, over 10 paired runs:

| Option | Mean discharge time saved | Observed range | Verdict |
| --- | --- | --- | --- |
| Extra pharmacy slot | 19.0 min | 5.5 to 43.4 min | `PASS` |
| Extra transport slot | 1.8 min | 0.7 to 3.0 min | `REVIEW_REQUIRED` |

## Architecture

```mermaid
flowchart TB
    UI[Jira project page<br>Custom UI] --> OPS[Shared backend operations]
    ROVO[Rovo agent<br>CareShip Planner] --> OPS
    OPS --> Q[Async consumer]
    Q --> ENG[Simulation engine]
    ENG --> CAUSE[Bottleneck analysis]
    CAUSE --> GATE[Verification Gateway]
    GATE --> STORE[(Forge app storage)]
    UI --> HUMAN[Approval and Jira execution]
    HUMAN --> GATE
    HUMAN --> STORE
    HUMAN --> JIRA[Jira REST API]
```

### Shared operations

| Operation | Behavior |
| --- | --- |
| Start discharge analysis | Enqueues the synthetic simulation. Repeated requests reuse the current job or completed result. |
| Read discharge comparison | Returns job status, stage waits, option estimates, paired ranges and proposal IDs. |
| Verify discharge proposal | Rechecks the exact proposal and saves a verification record for a supported or mixed result. |

Each signed-in user has a private copy of the demo within an installation. The [Forge manifest](./manifest.yml) defines the page, agent, actions and async consumer. The agent requests only app-storage access.

### Approval and Jira execution

The gateway verdict is not an action. **A person decides.** Approval is deliberately kept out of the Rovo agent.

| Operation | Behavior |
| --- | --- |
| `approveProposal` | Re-verifies, then records an approval sealed with a content digest. Only a `PASS` may be approved. |
| `rejectProposal` | Records a rejection. Always allowed. |
| `createTask` | Re-verifies, requires a saved approval for the same digest, then creates one Jira issue. A retry returns the same issue. |
| `readAudit` | Returns the append-only trail for the caller. |

- One decision per verified version, and the first decision wins.
- An approval record edited in storage is treated as missing.
- If the evidence or capacity policy changes after approval, task creation is refused with `APPROVAL_REQUIRED`.
- The Jira issue is created as the signed-in manager, so Jira permissions still apply.

## Methodology

1. **Seeded discrete-event simulation** ([simulate.ts](./src/engine/simulate.ts)), 10 seeds (101 to 110).
2. **Paired comparison:** the baseline and every option see the same workload for the same seed.
3. **Bottleneck ranking** by average modeled wait, keeping ties ([analysis.ts](./src/causalship/analysis.ts)).
4. **Range:** the smallest to largest paired difference. It is not a population confidence interval.
5. **Policy check** by the Verification Gateway:

| Verdict | When |
| --- | --- |
| `PASS` | At least 5 paired seeds, a positive saving on every seed, and a mean saving of at least 2 minutes |
| `REVIEW_REQUIRED` | Too few pairs, nonpositive mean, mean below 2 minutes, or a range that includes zero or a loss |
| `BLOCK` | Invalid provenance, stale or missing evidence, or resource-limit violations |

## Tech stack

| Layer | Technology |
| --- | --- |
| Platform | Atlassian Forge (Custom UI, async consumer, app storage) |
| Agent | Rovo |
| Language | TypeScript, Node.js 22 |
| Jira integration | Jira REST API v3 |
| Testing | Node.js test runner (`node:test`) |
| Scopes | `storage:app`, `read:jira-work`, `write:jira-work` |

## Run the example locally

```sh
npm ci
npm test
npm run demo
```

## Judge and demo setup

Use the installation link in the Devpost submission. It installs the production environment into Jira for a site admin.

1. Open the link while signed in to an Atlassian site where you are an admin. If the site list says **No options**, sign in with a Jira site admin account. If CareShip is already installed, you will see **Manage** or **Upgrade**.
2. Select **Jira** and confirm the requested scopes.
3. Open any Jira software space (the demo uses **Hospital Ops**, key `OPS`).
4. Open the **CareShip** tab. Check the **… / More** menu if it is not visible.
5. Click **Analyze scenario**.
6. Click **Verify evidence** on the pharmacy option. Expect `PASS`.
7. Add a note, click **Approve**, then **Create Jira task**.
8. Confirm the issue in the space, then check the **Audit trail**.

## Development installation

1. The manifest contains CareShip's registered Forge app ID. Sign in as a contributor to deploy to this app.
2. Run `npm ci` and `npm test`. Rebuild with `npm run build` after source changes.
3. Deploy and install:

```sh
forge lint
forge deploy --environment development
forge install --environment development --product jira --site YOUR-SITE.atlassian.net
```

4. Open **CareShip** in a Jira project, or ask **CareShip Planner** in Rovo: "Analyze the demo shift with a 20% increase in admissions." Then: "Compare the options and verify the pharmacy proposal."

The worker calls `runEngine()` in [planning.ts](./src/forge/planning.ts), so a future engine can replace it without changing the contracts.

### Data contracts (CareTwin handoff)

Pass the completed baseline and an array of `{ run, intervention }` options to `analyzeDischarge`. See the [record schemas](./src/causalship/contracts.ts) and [example records](./src/demo/discharge-fixture.ts). `inputHash` must cover all shared simulation inputs; capacity is recorded separately. A seed must identify the same workload across runs.

## Team and contributions

| Member | Contribution |
| --- | --- |
| **Aila Nasir** (lead) | Planning, simulation engine, synthetic data, engine tests, demo video |
| **Umar Akhtar** | Forge app, deployment, approval, Jira task and audit flow |
| **Lenin Goud Athikam** | Architecture, data contracts, bottleneck analysis, Verification Gateway, Rovo agent |
| **Jacinta Kazenzi** | Low-fidelity wireframes, security and audit checklist, test plan |

More detail: [contribution log](./docs/contributions.md) · [simulation spec](./docs/simulation-spec-v0.1.md) · [security checklist and test plan](./docs/Security%20%26%20audit%20checklist%20and%20test%20plan%20outline%20v0.1.pdf)

## Limitations and roadmap

- v0.1 supports one fixed scenario and compares two options.
- The model uses synthetic data and has not been validated against a real hospital.
- Planned for v0.2: a scenario builder.
