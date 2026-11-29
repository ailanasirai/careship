\# Simulation and Synthetic Data Spec v0.1



Author: Aila Nasir | Status: v0.1 draft | Date: Nov 29, 2026

Code: src/engine/simulate.ts (entry point: runEngine) | Tests: test/engine.test.mjs



All data is synthetic and assumed. Results are model-based what-if estimates, not proven causes. This is operational planning only, with no clinical advice.



\## 1. Purpose

Estimate how one extra slot in pharmacy or transport changes patient discharge time during an eight-hour shift with 20% more admissions. Output follows src/causalship/contracts.ts, so the analysis, the Verification Gateway and the Jira flow can use it unchanged.



\## 2. Flow

Patients arrive, then pass through three stages in order: pharmacy, then transport, then paperwork. Each stage has a fixed number of slots (capacity) and a first come, first served queue. Discharge minutes = time from arrival to leaving paperwork.



\## 3. Resources (baseline capacity)

| Stage | Slots | Limit for interventions |

| --- | --- | --- |

| pharmacy | 2 | 3 |

| transport | 2 | 3 |

| paperwork | 1 | 1 |



\## 4. Parameters (all ASSUMED)

| Parameter | Value |

| --- | --- |

| Shift length | 480 minutes (8 hours) |

| Admissions multiplier | 1.2 (20% above reference) |

| Reference mean time between arrivals | 4.5 minutes (so about 3.75 minutes at 1.2x) |

| Mean service time, pharmacy | 7 minutes |

| Mean service time, transport | 4.5 minutes |

| Mean service time, paperwork | 1.6 minutes |

| Randomness | Exponential arrivals and service times |

| Seeds | 101 to 110 (10 replications) |

| Model version | des-engine-v0.1 |



\## 5. Fair comparison rule

For each seed, arrival times and service times are generated once and reused by the baseline and every option. Only capacity changes. This makes the paired comparison fair. inputHash is a SHA-256 of the shared inputs (admissions multiplier, shift hours, arrival mean, service means).



\## 6. Outputs per replication

\- seed

\- dischargeMinutes: mean discharge time of patients that arrived in the shift

\- per stage: waitMinutes (mean queue wait) and utilization (0 to 1)



Each run also carries id, capacity, assumptions, dataKind SYNTHETIC and status COMPLETED.



\## 7. Scenarios

1\. Baseline: pharmacy 2, transport 2, paperwork 1.

2\. Option A, extra-pharmacy: pharmacy 3.

3\. Option B, extra-transport: transport 3.



\## 8. Current finding (synthetic)

Pharmacy is the modeled bottleneck (mean wait about 22 minutes, utilization about 96%). Extra pharmacy saves about 19 minutes on average. Extra transport saves about 1.8 minutes. Both return PASS under the current policy because it checks only that every seed improves. A minimum-saving rule is being added by Lenin.



\## 9. Known limits

\- Numbers are assumed, not from a real hospital.

\- Patients are not prioritised and staff breaks are not modelled.

\- Ten seeds give an observed range, not a confidence interval.

\- Wait ranges are wide in some seeds because of random queue build-up.

\- Patients who arrive late in the shift are followed until they finish, even if that is after minute 480.



\## 10. Next

\- Align assumptions with the storage schema (with Umar).

\- Update after Lenin's policy change.

\- Add a second scenario with a different admissions multiplier.

