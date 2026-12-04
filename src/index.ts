import http from "node:http";
import { config } from "./config.js";
import { db, log } from "./db.js";
import { approvedTick, claimTick, cleanupTick, runJob, schedulerTick } from "./pipeline.js";
import { channelSetupTick } from "./channel.js";

let stopping = false;
process.on("SIGTERM", () => { stopping = true; console.log("SIGTERM — finishing current step then exiting"); });
process.on("SIGINT", () => { stopping = true; });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let state = "starting";
const RUN_ONCE = process.env.RUN_ONCE === "1";
// how long one scheduled run may keep picking up new jobs (GitHub Actions stops a job after 6 h)
const RUN_BUDGET_MS = Number(process.env.RUN_BUDGET_MINUTES ?? 240) * 60_000;
const startedAt = Date.now();

async function heartbeat() {
  // "scheduled" tells the dashboard this worker runs every few minutes instead of staying on
  const version = RUN_ONCE ? `${config.version}-scheduled` : config.version;
  await db().from("settings").update({ worker_heartbeat: new Date().toISOString(), worker_version: version }).eq("id", 1);
}

/** One pass for schedulers like GitHub Actions: do all pending work, then exit. */
async function runOnce() {
  await log("debug", `Scheduled worker run started (${config.version})`);
  await recoverStuckJobs();
  await heartbeat();
  await schedulerTick();
  while (Date.now() - startedAt < RUN_BUDGET_MS) {
    const { data: jobs, error } = await db().rpc("claim_next_job");
    if (error) throw error;
    if (!jobs?.length) break;
    state = "rendering";
    const r = await runJob(jobs[0]);
    await heartbeat();
    if (r === "wait") break; // not enough music yet: try again next run
    await schedulerTick();
  }
  state = "idle";
  await approvedTick();
  await channelSetupTick().catch((e) => log("warn", `Channel setup error: ${e?.message ?? e}`));
  await claimTick();
  await cleanupTick();
  await heartbeat();
}

async function recoverStuckJobs() {
  // jobs that were mid-render when the worker restarted → mark failed so they can be retried
  const { data } = await db().from("jobs").select("id").in("status", ["choosing", "background", "rendering", "checking"]);
  for (const j of data ?? []) {
    await db().from("jobs").update({ status: "failed", error: "Worker restarted during this job — press Re-render or wait for the next run.", finished_at: new Date().toISOString() }).eq("id", j.id);
  }
  await db().from("videos").update({ status: "approved" }).eq("status", "uploading"); // retry interrupted uploads
}

/** Tiny web page so free hosts (Hugging Face Spaces, Render) see a running app and uptime monitors can ping it. */
function startHealthServer() {
  const port = Number(process.env.PORT ?? 0);
  if (!port) return;
  http.createServer((req, res) => {
    const body = JSON.stringify({ ok: true, service: "nightwave-worker", state, time: new Date().toISOString() });
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(body);
  }).listen(port, "0.0.0.0", () => console.log(`Health page on port ${port}`));
}

async function main() {
  startHealthServer();
  // On a fresh Space the secrets may not be added yet: stay up and say so instead of crash-looping.
  if (RUN_ONCE && (!config.supabaseUrl || !config.serviceKey)) {
    console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — add them as repository secrets.");
    process.exit(1);
  }
  while (!config.supabaseUrl || !config.serviceKey) {
    state = "waiting for SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY";
    console.log("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — add them in the host's settings. Waiting…");
    await sleep(60_000);
    if (stopping) process.exit(0);
  }
  if (RUN_ONCE) {
    try { await runOnce(); } catch (e: any) { await log("error", `Scheduled run error: ${e?.message ?? e}`); process.exit(1); }
    process.exit(0);
  }
  await log("info", `Worker ${config.version} started (data dir ${config.dataDir}, preset ${config.preset})`);
  await recoverStuckJobs();
  let lastHousekeeping = 0;
  while (!stopping) {
    try {
      await heartbeat();
      await schedulerTick();
      const { data: jobs, error } = await db().rpc("claim_next_job");
      if (error) throw error;
      if (jobs && jobs.length) {
        state = "rendering";
        const r = await runJob(jobs[0]);
        state = "idle";
        if (r !== "wait") continue; // look for more work right away
      }
      state = "idle";
      await approvedTick();
      if (Date.now() - lastHousekeeping > 3600_000) {
        lastHousekeeping = Date.now();
        await channelSetupTick().catch((e) => log("warn", `Channel setup error: ${e?.message ?? e}`));
        await claimTick();
        await cleanupTick();
      }
    } catch (e: any) {
      await log("error", `Worker loop error: ${e?.message ?? e}`);
    }
    await sleep(config.pollSeconds * 1000);
  }
  await log("info", "Worker stopped");
  process.exit(0);
}

main();
