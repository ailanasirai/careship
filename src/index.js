import api, { getAppContext, route } from "@forge/api";
import { Queue } from "@forge/events";
import { kvs } from "@forge/kvs";
import { makeResolver } from "@forge/resolver";
import { auditLog } from "../dist/audit/log.js";
import { approval } from "../dist/forge/approval.js";
import { callerOwner, planning } from "../dist/forge/planning.js";

const queue = new Queue({ key: "discharge-analysis" });
const ports = {
  get: key => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  create: (key, value) => kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" }),
  enqueue: async body => (await queue.push({ body })).jobId,
  failed: async id => (await queue.getJob(id).getStats()).failed > 0,
  createIssue: async fields => {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    if (!response.ok) {
      throw Error(`Jira ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    return response.json();
  },
};
const installation = () => getAppContext().installationAri.toString();
function forCaller(context) {
  const id = installation();
  return { service: planning(ports, id), owner: callerOwner(id, context) };
}
export function startAnalysis(payload, context) {
  const { service, owner } = forCaller(context);
  return service.start(owner, payload?.admissionsIncrease);
}
export function readAnalysis(_payload, context) {
  const { service, owner } = forCaller(context);
  return service.read(owner);
}
export function verifyAnalysis(payload, context) {
  const { service, owner } = forCaller(context);
  return service.verify(owner, { proposalId: payload?.proposalId, proposalVersion: payload?.proposalVersion });
}
export function consume(event) {
  return planning(ports, installation()).consume(event.body);
}

function decideAs(decision) {
  return (payload, context) => {
    const id = installation();
    return approval(ports, id).decide(callerOwner(id, context), {
      proposalId: payload?.proposalId,
      proposalVersion: payload?.proposalVersion,
      decision,
      note: payload?.note,
    });
  };
}
export const approveProposal = decideAs("APPROVED");
export const rejectProposal = decideAs("REJECTED");

export function createTask(payload, context) {
  const id = installation();
  const projectKey = payload?.projectKey ?? context?.extension?.project?.key ?? context?.project?.key;
  return approval(ports, id).createTask(
    callerOwner(id, context),
    { proposalId: payload?.proposalId, proposalVersion: payload?.proposalVersion },
    { projectKey },
  );
}
export function readAudit(_payload, context) {
  const id = installation();
  return auditLog(ports, callerOwner(id, context)).list();
}
export function readApprovalStatus(payload, context) {
  const id = installation();
  return approval(ports, id).status(callerOwner(id, context), {
    proposalId: payload?.proposalId,
    proposalVersion: payload?.proposalVersion,
  });
}

export const handler = makeResolver({
  startAnalysis: ({ payload, context }) => startAnalysis(payload, context),
  readAnalysis: ({ payload, context }) => readAnalysis(payload, context),
  verifyAnalysis: ({ payload, context }) => verifyAnalysis(payload, context),
  approveProposal: ({ payload, context }) => approveProposal(payload, context),
  rejectProposal: ({ payload, context }) => rejectProposal(payload, context),
  createTask: ({ payload, context }) => createTask(payload, context),
  readAudit: ({ payload, context }) => readAudit(payload, context),
  readApprovalStatus: ({ payload, context }) => readApprovalStatus(payload, context),
});
