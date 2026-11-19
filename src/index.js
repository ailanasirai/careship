import { getAppContext } from "@forge/api";
import { Queue } from "@forge/events";
import { kvs } from "@forge/kvs";
import { makeResolver } from "@forge/resolver";
import { callerOwner, planning } from "../dist/forge/planning.js";

const queue = new Queue({ key: "discharge-analysis" });
const ports = {
  get: key => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  create: (key, value) => kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" }),
  enqueue: async body => (await queue.push({ body })).jobId,
  failed: async id => (await queue.getJob(id).getStats()).failed > 0,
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
export const handler = makeResolver({
  startAnalysis: ({ payload, context }) => startAnalysis(payload, context),
  readAnalysis: ({ payload, context }) => readAnalysis(payload, context),
  verifyAnalysis: ({ payload, context }) => verifyAnalysis(payload, context),
});
