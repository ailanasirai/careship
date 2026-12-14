# Contributions Log



*\*CareShip | Atlassian Codegeist 2026 | Apps for Specialized Industries (healthcare)\*\*



CareShip is a Forge app inside Jira that helps hospital operations managers test what-if decisions on synthetic data, verify the evidence, and create Jira tasks only after explicit human approval. This log records who built what, so every contribution is visible in one place (Team Playbook, rule 7).



*\*How this log is maintained:\*\* each member owns their own section. To add or correct a line, open a small pull request that edits only your section. Last reviewed: November 29, 2026.



## Team at a glance



| Member | Location | Role |

| --- | --- | --- |

| Aila Nasir (team lead) | Pakistan, UTC+5 | Planning, simulation engine, synthetic data, testing, demo and submission |

| Umar Akhtar | Pakistan, UTC+5 | Backend, Forge storage, Jira integration, approval flow |

| Lenin Goud Athikam | Michigan, USA, UTC-5 | Architecture, cause analysis, Verification Gateway, Rovo agent |

| Jacinta Kazenzi | Nairobi, Kenya, UTC+3 | Custom UI, security and audit review, test plan |
I shared the version one and two docs 
I also shared the test plan and security audit


Four members, three time zones, one shared plan.



## Aila Nasir | Team lead, simulation and quality



- Team Playbook v1.0: scope, roles, milestones, rules and risks.

- Simulation engine v0.1 (`src/engine/simulate.ts`, PR #3): seeded discrete-event model of pharmacy, transport and paperwork queues. Each seed builds one patient workload and reuses it for the baseline and every option, so comparisons are fair. Output follows the shared data contract.

- Engine tests (`test/engine.test.mjs`): determinism, schema validity, seed pairing, synthetic labelling and bottleneck check. Included in `npm test`.

- Simulation and synthetic data spec v0.1 (`docs/simulation-spec-v0.1.md`).

- Integration check: ran the engine output through the analysis code and the Verification Gateway. Found that a very small saving could still pass the policy and reported it to Lenin.

- Team coordination, repository setup and this log.



## Umar Akhtar | Platform, approval and Jira



- Forge app shell, Jira dev site and production deploy.

- Approval, Jira task creation and audit trail flow (PR #2): only a verified PASS can be approved, task creation is idempotent, and every decision is recorded.

- Install link and setup for the team.



## Lenin Goud Athikam | Architecture, analysis and verification



- Architecture v1.0 and technology stack.

- Data contracts and cause analysis (`contracts.ts`, `analysis.ts`): shared record formats, bottleneck ranking, paired comparisons with observed ranges.

- Verification Gateway: evidence integrity checks, proposal versioning, and PASS, REVIEW_REQUIRED and BLOCK verdicts.

- Rovo agent actions on the same backend as the project page.

- Minimum-saving rule for the policy (agreed Nov 29).



## Jacinta Kazenzi | Interface and security review



- Assigned: Custom UI (`static/planner.jsx`, `static/approval.jsx`, `static/planner.css`), wireframes, security and audit checklist, test plan.

- Delivered items: low-fi wireframes v0.1 and v0.2 (`docs/`), security and audit checklist with test plan outline v0.1 (`docs/`), and the interface review of the Custom UI screens.

- Merged in PR #13 (`tests` branch).



## Principles we build by



- Human approval before any Jira task is created.

- Synthetic data only. No real patient data.

- Operational planning only. No clinical advice.

- Results are model-based what-if estimates, not proven causes, with assumptions and uncertainty shown.

