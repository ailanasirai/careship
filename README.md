# CareShip
Simulation-driven, evidence-based hospital operations planning inside Jira, built on Atlassian Forge. Codegeist 2026.

## CausalShip and the Decision Verification Gateway

Run the synthetic discharge example from this directory with Node.js 22 and npm.

```sh
npm ci
npm test
npm run demo
```

The demo asks whether one extra slot would help more in pharmacy or transport during an eight-hour shift. Both options use the same ten paired seeds. For each run, we compare discharge times, wait times and how busy each stage was.

## Forge app and CareShip Planner

The Jira project page and Rovo agent share three backend operations. Each signed-in user has a private copy of the demo within an installation, accessible from either entry point. The supported request is an eight-hour discharge shift with a 20% admissions increase.

| Operation | Behavior |
| --- | --- |
| Start discharge analysis | Enqueues the synthetic simulation for analysis. Repeated requests reuse the current job or completed result. |
| Read discharge comparison | Returns job status, stage waits, option estimates, paired ranges and proposal IDs. |
| Verify discharge proposal | Rechecks the exact proposal and saves a verification record for a supported or mixed result. |

The [Forge manifest](./manifest.yml) defines the Custom UI project page, agent, actions and async consumer. The consumer writes both options and their evidence together. The agent requests only app-storage access. The human approval and Jira execution workflow consumes the resulting verdict separately.

### Judge and demo setup

Use the installation link shared in the Devpost submission. The link installs the production environment of this app into Jira for a site admin.

1. Open the installation link while signed in to an Atlassian site where you are an admin. The site dropdown lists only sites where your account can install apps. If it says **No options**, the account is not a Jira site admin; sign in with an admin account instead. If CareShip is already installed, the page shows **Manage** or **Upgrade** rather than **Install**.
2. Select **Jira** as the product and confirm the requested scopes: `storage:app`, `read:jira-work` and `write:jira-work`.
3. Open any Jira software space. For the recorded demo, the space is **Hospital Ops** with key `OPS`.
4. In the space navigation, open **CareShip**. In Jira's new navigation this is a horizontal tab; check the **… / More** tab menu if it is not immediately visible.
5. Click **Analyze scenario**. The supported scenario is the synthetic eight-hour discharge shift with a 20% admissions increase.
6. When results appear, click **Verify evidence** on the pharmacy option. It returns `PASS` with ten paired runs.
7. Add an audit note, click **Approve**, then click **Create Jira task**. A task is created only after this human approval.
8. Confirm the issue in the space, then scroll to **Audit trail** to see the approval and Jira write.

All results are model-based what-if estimates from synthetic data. They are not measured outcomes and are not proven causes. The transport option is expected to return `REVIEW_REQUIRED` because its mean saving is below the two-minute threshold.

### Development installation

1. The manifest contains CareShip's registered Forge app ID. Sign in as a contributor to deploy to this app.
2. From this directory, run `npm ci` and `npm test`. This builds both the TypeScript backend and the Custom UI assets and validates the manifest. Rebuild with `npm run build` after source changes.
3. With the intended development site and Forge account selected, deploy and install:

   ```sh
   forge lint
   forge deploy --environment development
   forge install --environment development --product jira --site YOUR-SITE.atlassian.net
   ```

4. Open **CareShip** in a Jira project and choose **Analyze scenario**, or open **CareShip Planner** in Rovo on a Rovo-enabled site. Ask “Analyze the demo shift with a 20% increase in admissions.” After the job completes, ask “Compare the options and verify the pharmacy proposal.” The same user's project page will show the same evidence.

The backend uses the synthetic discrete-event simulation in [simulate.ts](./src/engine/simulate.ts). The worker calls `runEngine()` in [planning.ts](./src/forge/planning.ts); a future engine can replace that function without changing the contracts. See Atlassian's [Rovo app guide](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-agent/) and [Forge registration reference](https://developer.atlassian.com/platform/forge/cli-reference/register/) for site setup.

### CareTwin handoff

Pass the completed baseline and an array of `{ run, intervention }` options to `analyzeDischarge` in [analysis.ts](./src/causalship/analysis.ts). The [record schemas](./src/causalship/contracts.ts) and [example records](./src/demo/discharge-fixture.ts) specify the input format. CareTwin must compute `inputHash` from a canonical representation of all shared simulation inputs, including horizon, demand, schedules and service assumptions. Capacity is recorded separately so the gateway can verify the exact intervention. A seed must identify the same exogenous workload across runs.

CausalShip ranks candidate bottlenecks by average modeled wait, retains ties, and returns the observations' run and evidence IDs. For each option, it subtracts the option's discharge minutes from the baseline's discharge minutes for the same seed. Positive values mean a shorter discharge. The uncertainty range is the smallest to largest observed paired difference. It describes the simulation's replications and carries no population confidence level.

### Approval and Jira execution

The gateway verdict is not an action. A manager still decides, and Jira writes only follow an approval that is bound to the verified digest.

| Operation | Behavior |
| --- | --- |
| `approveProposal` | Re-verifies, then records an approval sealed with a content digest. Only a `PASS` may be approved; a `REVIEW_REQUIRED` proposal can still be rejected. |
| `rejectProposal` | Same path, records a rejection. Always allowed. |
| `createTask` | Re-verifies, requires a saved approval for the same digest, then creates one Jira issue. A retry returns the issue already created. |
| `readAudit` | Returns the append-only trail for the caller. |

1. A decision is stored under `discharge-v1:{owner}:approval:{hash}`, where the hash covers the proposal ID, version and gateway digest. One decision per verified version, and the first decision wins: a repeat click cannot flip a rejection into an approval.
2. The record carries a `contentDigest` over its own fields, so a record edited in storage is treated as missing rather than trusted.
3. `createTask` re-runs the gateway before writing. If the evidence or capacity policy changed after approval, the approval no longer matches and the task is refused with `APPROVAL_REQUIRED`.
4. The issue is created through `POST /rest/api/3/issue` as the signed-in manager, so Jira permissions still apply. The summary and description label the result as simulated and human-approved, and the description lists the proposal digest, evidence ID, verification record and policy version.
5. A created task is stored under `discharge-v1:{owner}:task:{approvalId}`, so a retried approval returns the existing issue instead of creating a second one.
6. Every decision, task creation and Jira failure is appended to `discharge-v1:{owner}:audit` with actor, proposal, digest, verdict and timestamp.

The scopes are `storage:app`, `read:jira-work` and `write:jira-work`. Approval stays out of the Rovo agent on purpose: an agent may explain and verify, but a person decides.

The initial policy covers single-stage slot additions in pharmacy, transport or paperwork. It requires five or more paired seeds with a positive saving on every seed for `PASS`. Fewer pairs, a nonpositive mean, a mean saving below two minutes, or a range that includes zero or a loss triggers `REVIEW_REQUIRED`. Invalid provenance, stale or missing evidence, and resource-limit violations trigger `BLOCK`. The minimum sample count is a configurable design choice in the versioned `dischargePolicy` constant.
