require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { createWorkerHandlers } = require("../workers/createWorkerHandlers");
const { WORKER_ROLES, WorkerRunner } = require("../workers/workerRunner");

async function main() {
  const role = String(process.argv[2] || "").toLowerCase();
  if (!WORKER_ROLES[role]) throw new Error(`Worker role must be one of: ${Object.keys(WORKER_ROLES).join(", ")}`);
  const runtime = createFoundationRuntime();
  const controller = new AbortController();
  const shutdown = () => controller.abort();
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  const allHandlers = createWorkerHandlers(runtime, role);
  const handlers = Object.fromEntries(WORKER_ROLES[role].map((type) => [type, allHandlers[type]]));
  const worker = new WorkerRunner({ role, jobTypes: WORKER_ROLES[role], jobs: runtime.jobs, handlers });
  console.log(`${role} worker started`);
  try {
    if (process.env.WORKER_ONCE === "1") {
      await runtime.jobs.recoverExpired();
      await worker.runOnce();
      console.log(`${role} worker startup verified`);
    } else {
      await worker.start({ signal: controller.signal });
    }
  } finally {
    await runtime.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
