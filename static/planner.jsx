import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke, rovo } from "@forge/bridge";
import { ApprovalPanel, AuditTrail } from "./approval.jsx";
import "./planner.css";

const names = { pharmacy: "Pharmacy", transport: "Transport", paperwork: "Paperwork" };
const minutes = value => Number(value).toFixed(1);
const verdicts = { PASS: "Eligible for human review", REVIEW_REQUIRED: "Evidence review required", BLOCK: "Blocked" };
const reasons = {
  INCONSISTENT_BENEFIT: "At least one paired run showed no improvement.",
  NO_MEAN_BENEFIT: "The average discharge time did not improve.",
  SMALL_MEAN_BENEFIT: "The average discharge time saving is below the minimum threshold.",
  TOO_FEW_PAIRS: "Fewer than five paired runs are available.",
  VERIFICATION_RECORD_UNAVAILABLE: "The gateway could not confirm a saved verification record. Retry verification.",
};
function Planner() {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [auditKey, setAuditKey] = useState(0);
  const [rovoNote, setRovoNote] = useState("");
  const [rovoReady, setRovoReady] = useState(false);
  const status = result?.status;
  useEffect(() => {
    let active = true;
    rovo.isEnabled().then(value => { if (active) setRovoReady(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    let timer;
    async function poll() {
      try {
        const next = await invoke("readAnalysis");
        if (!active) return;
        setResult(next);
        if (next.status === "QUEUED") timer = setTimeout(poll, 4000);
      } catch {
        if (active) setError("Could not read the analysis. Refresh to try again.");
      }
    }
    if (!status) poll();
    else if (status === "QUEUED") timer = setTimeout(poll, 4000);
    return () => { active = false; clearTimeout(timer); };
  }, [status, refresh]);

  async function act(operation) {
    setBusy(true);
    setError("");
    try { await operation(); }
    catch { setError("The request could not be completed. Please try again."); }
    finally { setBusy(false); }
  }
  function openPlanner() {
    return act(async () => {
      setRovoNote("");
      try {
        await rovo.open({ type: "forge", agentName: "CareShip Planner", agentKey: "rootflow-planner" });
        setRovoNote("Jira accepted the request, but no Rovo panel opened on this page. Open Rovo from Jira's top navigation and choose CareShip Planner.");
      } catch {
        setError("Rovo could not be opened from this page. Open Rovo from Jira's top navigation and choose CareShip Planner.");
      }
    });
  }
  function verify({ proposalId, proposalVersion }) {
    return act(async () => {
      const decision = await invoke("verifyAnalysis", { proposalId, proposalVersion });
      if (decision.status === "BLOCK") {
        setResult(previous => previous?.status === "COMPLETED" ? {
          ...previous, options: previous.options.map(item => item.proposalId === proposalId
            ? { ...item, verification: null } : item),
        } : previous);
        setError(decision.reasons.map(reason => reasons[reason] ?? reason).join(", "));
        return;
      }
      setResult(await invoke("readAnalysis"));
    });
  }
  return <>
    <header>
      <div><p className="eyebrow">CareShip · Synthetic scenario</p><h1>Discharge planning</h1></div>
      {rovoReady && <button disabled={busy} onClick={openPlanner}>Open Rovo planner</button>}
    </header>
    {rovoNote && <p role="status">{rovoNote}</p>}
    <section className="scenario">
      <h2>Admissions increase by 20%</h2>
      <p>Compare one extra pharmacy slot with one extra transport slot during an eight-hour shift.</p>
      {(status === "NOT_STARTED" || status === "FAILED") && <button className="primary" disabled={busy}
        onClick={() => act(async () => setResult(await invoke("startAnalysis", { admissionsIncrease: 20 })))}>
        {status === "FAILED" ? "Retry analysis" : "Analyze scenario"}</button>}
      {status === "FAILED" && <p role="status">The background job failed.</p>}
      {status === "QUEUED" && <p role="status">Analysis queued. Results will appear here.</p>}
      {status === "COMPLETED" && <button disabled={busy} onClick={() => act(async () =>
        setResult(await invoke("readAnalysis")))}>Refresh verification records</button>}
      {!status && !error && <p role="status">Loading your scenario…</p>}
    </section>
    {error && <p role="alert">{error} <button onClick={() => {
      setError("");
      setResult(null);
      setRefresh(value => value + 1);
    }}>Refresh</button></p>}
    {status === "COMPLETED" && <>
      <h2>Baseline stage waits</h2>
      <table><thead><tr><th>Stage</th><th>Mean wait</th><th>Utilization</th></tr></thead>
        <tbody>{result.bottlenecks.evidence.map(row => <tr key={row.stage}>
          <td>{names[row.stage]}</td><td>{row.meanWaitMinutes.toFixed(1)} min</td>
          <td>{Math.round(100 * row.meanUtilization)}%</td></tr>)}</tbody></table>
      <h2>Interventions</h2>
      <div className="options">{result.options.map(option => {
        if (option.blocked) return <article key={option.proposalId}>
          <h3>Extra {option.intervention.stage} slot</h3><p>Gateway blocked this option.</p>
          <code>{option.blocked.join(", ")}</code></article>;
        const decision = option.verification;
        const range = option.uncertainty;
        return <article key={option.proposalId}>
          <h3>Extra {option.intervention.stage} slot</h3>
          <p><strong>{minutes(option.meanMinutesSaved)} min</strong> average discharge time saved</p>
          <p>Observed range {minutes(range.minMinutesSaved)} to {minutes(range.maxMinutesSaved)} min across {range.seedCount} paired runs.</p>
          <details><summary>Assumptions and evidence</summary>
            <ul>{option.assumptions.option.map(text => <li key={text}>{text}</li>)}</ul>
            <p>{option.outcomes.improved} improved · {option.outcomes.unchanged} unchanged · {option.outcomes.worsened} worsened</p>
            <table className="seeds"><caption>Discharge minutes per paired run</caption>
              <thead><tr><th>Seed</th><th>Baseline</th><th>Option</th><th>Saved</th></tr></thead>
              <tbody>{option.pairs.map(row => <tr key={row.seed}><th scope="row">{row.seed}</th>
                <td>{minutes(row.baselineMinutes)}</td><td>{minutes(row.optionMinutes)}</td><td>{minutes(row.minutesSaved)}</td></tr>)}</tbody>
            </table>
            <table className="seeds"><caption>Mean stage waits in minutes</caption>
              <thead><tr><th>Stage</th><th>Baseline</th><th>Option</th><th>Saved</th></tr></thead>
              <tbody>{option.stageWaitChanges.map(row => <tr key={row.stage}><th scope="row">{names[row.stage]}</th>
                <td>{row.baselineMeanMinutes.toFixed(1)}</td><td>{row.optionMeanMinutes.toFixed(1)}</td>
                <td>{row.meanMinutesSaved.toFixed(1)}</td></tr>)}</tbody>
            </table>
            <p>Proposal v{option.proposalVersion} <code>{option.proposalId}</code></p>
            <p>Evidence</p>
            <code>{option.evidenceId}</code></details>
          <button disabled={busy} onClick={() => verify(option)}>Verify evidence</button>
          {decision && <div role="status"><b>{decision.status} · {verdicts[decision.status]}</b>
            <p>Reason codes: {decision.reasons.join(", ") || "None"}</p>
            {decision.reasons.map(reason => <p key={reason}>{reasons[reason] ?? reason}</p>)}
            <details><summary>Verification record · v{decision.proposalVersion}</summary>
              <p>First verified <time dateTime={decision.recordedAt}>{decision.recordedAt}</time></p>
              <p>Policy <code>{decision.policyVersion}</code></p>
              <p>Record ID <code>{decision.recordId}</code></p>
            </details></div>}
          <ApprovalPanel option={option} onChanged={async () => {
            setAuditKey(value => value + 1);
            setResult(await invoke("readAnalysis"));
          }} />
        </article>;
      })}</div>
      <AuditTrail refreshKey={auditKey} />
    </>}
  </>;
}
createRoot(document.getElementById("root")).render(<Planner />);
