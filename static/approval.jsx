import React, { useEffect, useState } from "react";
import { invoke } from "@forge/bridge";

// Plain-language text for every block reason the backend can return.
const blockText = {
  APPROVAL_REQUIRES_PASS: "Only a PASS can be approved. Reject it, or fix the evidence first.",
  APPROVAL_REQUIRED: "Approve this proposal before creating a task.",
  APPROVAL_REJECTED: "This proposal was rejected, so no task will be created.",
  APPROVAL_STALE: "The proposal or its evidence changed. Verify again before deciding.",
  APPROVAL_NOT_ELIGIBLE: "The current evidence no longer supports this proposal.",
  PROJECT_NOT_FOUND: "Open RootFlow from a Jira project so a project key is available.",
  TASK_CREATE_FAILED: "Jira refused the request. Check the app has write:jira-work and access to this project.",
  SCENARIO_NOT_READY: "The scenario is not ready. Run the analysis again.",
  MISSING_RECORDS: "No saved scenario was found for your account.",
  INVALID_REQUEST: "That request was not valid. Reload the page and try again.",
};

const actionText = {
  SCENARIO_STARTED: "Scenario started",
  EVIDENCE_VERIFIED: "Evidence verified",
  PROPOSAL_APPROVED: "Approved",
  PROPOSAL_REJECTED: "Rejected",
  JIRA_TASK_CREATED: "Jira task created",
  JIRA_TASK_FAILED: "Jira task failed",
};

function explain(result) {
  if (result?.status !== "BLOCK") return "";
  return (result.reasons ?? []).map(reason => blockText[reason] ?? reason).join(" ");
}

export function ApprovalPanel({ option, onChanged }) {
  const proposalId = option.proposalId;
  const proposalVersion = option.proposalVersion;
  const [state, setState] = useState({ approval: null, task: null });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");

  async function load() {
    try {
      setState(await invoke("readApprovalStatus", { proposalId, proposalVersion }));
    } catch {
      // A missing status is not fatal; the buttons stay available.
    }
  }
  useEffect(() => { load(); }, [proposalId, proposalVersion]);

  async function run(operation, key) {
    setBusy(true); setProblem(""); setMessage("");
    try {
      const result = await operation();
      if (result?.status === "BLOCK") { setProblem(explain(result)); return; }
      if (result?.status === "RECORDED") {
        setMessage(result.replayed ? "Already decided. The first decision stands." : `Decision saved: ${result.approval.decision.toLowerCase()}.`);
      }
      if (result?.status === "CREATED") {
        setMessage(result.replayed ? `Task ${result.task.key} already exists.` : `Created Jira task ${result.task.key}.`);
      }
      await load();
      onChanged?.(key);
    } catch {
      setProblem("The request could not be completed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const approval = state.approval;
  const task = state.task;
  const verified = Boolean(option.verification);

  return (
    <div className="approval">
      <h4>Human decision</h4>
      {!verified && <p className="hint">Verify the evidence to unlock a decision.</p>}
      {verified && !approval && <>
        <label>Note for the audit trail
          <input value={note} maxLength={512} disabled={busy}
            placeholder="Why you decided this" onChange={event => setNote(event.target.value)} />
        </label>
        <div className="row">
          <button className="primary" disabled={busy || option.verification?.status !== "PASS"}
            title={option.verification?.status !== "PASS" ? "Only a PASS can be approved." : undefined}
            onClick={() => run(() => invoke("approveProposal", { proposalId, proposalVersion, note }), "approval")}>
            Approve</button>
          <button disabled={busy}
            onClick={() => run(() => invoke("rejectProposal", { proposalId, proposalVersion, note }), "approval")}>
            Reject</button>
        </div>
      </>}
      {approval && <p className={`badge ${approval.decision === "APPROVED" ? "good" : "bad"}`}>
        {approval.decision === "APPROVED" ? "Approved" : "Rejected"} by a manager
      </p>}
      {approval?.note && <p className="hint">Note: {approval.note}</p>}
      {approval?.decision === "APPROVED" && !task &&
        <button className="primary" disabled={busy}
          onClick={() => run(() => invoke("createTask", { proposalId, proposalVersion }), "task")}>
          Create Jira task</button>}
      {task && <p className="badge good">Jira task {task.key}</p>}
      {message && <p role="status">{message}</p>}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

export function AuditTrail({ refreshKey }) {
  const [events, setEvents] = useState(null);
  useEffect(() => {
    let active = true;
    invoke("readAudit")
      .then(rows => { if (active) setEvents(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (active) setEvents([]); });
    return () => { active = false; };
  }, [refreshKey]);
  if (!events?.length) return null;
  return <section className="audit">
    <h2>Audit trail</h2>
    <p className="hint">Every decision and Jira write for this account, newest last.</p>
    <table>
      <thead><tr><th>Time (UTC)</th><th>Action</th><th>Verdict</th><th>Detail</th></tr></thead>
      <tbody>{events.map((event, i) => <tr key={`${event.at}-${i}`}>
        <td><time dateTime={event.at}>{event.at.slice(11, 19)}</time></td>
        <td>{actionText[event.action] ?? event.action}</td>
        <td>{event.verdict ?? "—"}</td>
        <td>{event.detail || "—"}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}
