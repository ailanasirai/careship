# rootflow
Simulation-driven, evidence-based hospital operations planning inside Jira, built on Atlassian Forge. Codegeist 2026.

## CausalShip and the Decision Verification Gateway

Run the synthetic discharge example from this directory with Node.js 22 and npm.

```sh
npm ci
npm test
npm run demo
```

The demo asks whether one extra slot would help more in pharmacy or transport during an eight-hour shift. Both options use the same five sample workloads. For each run, we compare discharge times, wait times and how busy each stage was.

## Forge app and RootFlow Planner

The Jira project page and Rovo agent share three backend operations. Each signed-in user has a private copy of the demo within an installation, accessible from either entry point. The supported request is an eight-hour discharge shift with a 20% admissions increase.

| Operation | Behavior |
| --- | --- |
| Start discharge analysis | Enqueues the synthetic fixture for analysis. Repeated requests reuse the current job or completed result. |
| Read discharge comparison | Returns job status, stage waits, option estimates, paired ranges and proposal IDs. |
| Verify discharge proposal | Rechecks the exact proposal and saves a verification record for a supported or mixed result. |

The [Forge manifest](./manifest.yml) defines the Custom UI project page, agent, actions and async consumer. The consumer writes both options and their evidence together. The agent requests only app-storage access. The human approval and Jira execution workflow consumes the resulting verdict separately.

### Development installation

1. The manifest contains RootFlow's registered Forge app ID. Sign in as a contributor to deploy to this app.
2. From this directory, run `npm ci` and `npm test`. This builds both the TypeScript backend and the Custom UI assets and validates the manifest. Rebuild with `npm run build` after source changes.
3. With the intended development site and Forge account selected, deploy and install:

   ```sh
   forge lint
   forge deploy --environment development
   forge install --environment development --product jira --site YOUR-SITE.atlassian.net
   ```

4. Open **RootFlow** in a Jira project and choose **Analyze scenario**, or open **RootFlow Planner** in Rovo on a Rovo-enabled site. Ask “Analyze the demo shift with a 20% increase in admissions.” After the job completes, ask “Compare the options and verify the pharmacy proposal.” The same user's project page will show the same evidence.

The backend uses a fixed set of synthetic runs until CareTwin supplies its simulation engine. The worker's handoff is in [planning.ts](./src/forge/planning.ts). See Atlassian's [Rovo app guide](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-agent/) and [Forge registration reference](https://developer.atlassian.com/platform/forge/cli-reference/register/) for site setup.

### CareTwin handoff

Pass the completed baseline and an array of `{ run, intervention }` options to `analyzeDischarge` in [analysis.ts](./src/causalship/analysis.ts). The [record schemas](./src/causalship/contracts.ts) and [example records](./src/demo/discharge-fixture.ts) specify the input format. CareTwin must compute `inputHash` from a canonical representation of all shared simulation inputs, including horizon, demand, schedules and service assumptions. Capacity is recorded separately so the gateway can verify the exact intervention. A seed must identify the same exogenous workload across runs.

CausalShip ranks candidate bottlenecks by average modeled wait, retains ties, and returns the observations' run and evidence IDs. For each option, it subtracts the option's discharge minutes from the baseline's discharge minutes for the same seed. Positive values mean a shorter discharge. The uncertainty range is the smallest to largest observed paired difference. It describes the fixture's replications and carries no population confidence level.

### Approval workflow handoff

1. When a manager selects an option, persist the structured, versioned proposal with the returned comparison's `evidenceId`. That ID covers both complete run records and the evaluated capacity change.
2. Call `verifyProposal(source, installationId, { proposalId, proposalVersion })` from the authenticated backend. The Forge adapter derives the installation from the runtime and loads the current proposal, scenario and both referenced runs in one KVS read.
3. Jira and Rovo share the same verification record. It identifies who ran the check using an account hash and saves the proposal ID, version, digest, policy version, verdict, reasons, evidence IDs, run counts and time in UTC. If two checks run at once, both use the first saved record. If saving fails, the handoff stops. A record appears on the page only while its evidence and policy still match. For older demo runs, click **Verify evidence** to create the first record. Review the evidence for `REVIEW_REQUIRED`, fix the reported problem for `BLOCK`, and send only a `PASS` for human approval.
4. Bind human approval to the verified ID, version and digest. Before creating a Jira issue, the approval workflow must check permissions and reverify that exact digest against current records, with concurrency and idempotency controls on the execution transition.

The initial policy covers single-stage slot additions in pharmacy, transport or paperwork. It requires five or more paired seeds with a positive saving on every seed for `PASS`. Fewer pairs, a nonpositive mean or a range that includes zero or a loss triggers `REVIEW_REQUIRED`. Invalid provenance, stale or missing evidence, and resource-limit violations trigger `BLOCK`. The minimum sample count is a configurable design choice in the versioned `dischargePolicy` constant.
