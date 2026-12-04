/**
 * Image-to-video on a free Kaggle GPU. The worker pushes kaggle/anim.py as a private Kaggle script (with the
 * picture's download link and the motion prompt filled in), checks on it every run, and downloads clip.mp4
 * when it is finished. Needs the "kaggle" key on the AI Keys page (API token, Kaggle username in the URL field)
 * and the kaggle command-line tool (installed by the GitHub workflow).
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config.js";
import { keys, type KeyRow } from "./ai.js";

const run = promisify(execFile);
const SLUG = "nightwave-anim";

export async function kaggleKey(): Promise<KeyRow | null> {
  const k = (await keys()).find((x) => x.provider === "kaggle");
  return k && k.api_key && k.base_url ? k : null;
}

function env(k: KeyRow): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env, KAGGLE_USERNAME: k.base_url!.trim() };
  // new-style tokens (KGAT_…) vs the classic kaggle.json key
  if (k.api_key.startsWith("KGAT_")) e.KAGGLE_API_TOKEN = k.api_key; else e.KAGGLE_KEY = k.api_key;
  return e;
}

async function kaggle(k: KeyRow, args: string[], timeout = 180_000) {
  try {
    const { stdout, stderr } = await run("kaggle", args, { env: env(k), timeout, maxBuffer: 20 * 1024 * 1024 });
    return `${stdout}\n${stderr}`.trim();
  } catch (e: any) {
    // never echo the key: the CLI does not print it, but scrub just in case
    const msg = `${e?.stdout ?? ""}\n${e?.stderr ?? ""}\n${e?.message ?? e}`.replaceAll(k.api_key, "***");
    throw new Error(`kaggle ${args[0]} ${args[1] ?? ""} failed: ${msg.trim().slice(0, 600)}`);
  }
}

export interface AnimParams { image_url: string; prompt: string; negative?: string; width?: number; height?: number; frames?: number; steps?: number; fps?: number; seed?: number; model?: string }

/** Push (start) a new version of the animation script. Returns the kernel id "user/nightwave-anim". */
export async function startAnimation(k: KeyRow, p: AnimParams, dir: string) {
  const user = k.base_url!.trim();
  const id = `${user}/${SLUG}`;
  const src = await fs.readFile(path.resolve(config.fontsDir, "..", "kaggle", "anim.py"), "utf8");
  const kdir = path.join(dir, "kaggle-push");
  await fs.mkdir(kdir, { recursive: true });
  await fs.writeFile(path.join(kdir, "anim.py"), src.replace("PARAMS = {}  # __PARAMS__", `PARAMS = ${JSON.stringify(p)}`));
  await fs.writeFile(path.join(kdir, "kernel-metadata.json"), JSON.stringify({
    id, title: SLUG, code_file: "anim.py", language: "python", kernel_type: "script", is_private: true,
    enable_gpu: true, enable_internet: true, machine_shape: "NvidiaTeslaT4", dataset_sources: [], competition_sources: [], kernel_sources: [], model_sources: [],
  }, null, 1));
  const push = async () => {
    try { return await kaggle(k, ["kernels", "push", "-p", kdir, "--accelerator", "NvidiaTeslaT4"]); }
    catch (e: any) {
      if (!/accelerator|unrecognized|invalid choice/i.test(String(e?.message))) throw e;
      return await kaggle(k, ["kernels", "push", "-p", kdir]);   // older CLI without --accelerator
    }
  };
  // Kaggle allows 2 GPU sessions at once; a just-finished one can still count for a few minutes.
  const waitMin = Number(process.env.KAGGLE_BUSY_WAIT_MIN) || 12;
  let out = "";
  for (let i = 0; ; i++) {
    out = await push().catch((e: any) => String(e?.message ?? e));
    if (!/session count|maximum batch/i.test(out) || i >= waitMin) break;
    console.log(`Kaggle GPU busy (2 sessions running), retrying in 1 min (${i + 1}/${waitMin})`);
    await new Promise((r) => setTimeout(r, 60_000));
  }
  if (/error|failed/i.test(out) && !/successfully/i.test(out)) throw new Error(`Kaggle refused the script: ${out.slice(0, 400)}`);
  return id;
}

/** "running" | "complete" | "error" (queued counts as running) */
export async function animationStatus(k: KeyRow, id: string): Promise<{ state: "running" | "complete" | "error"; raw: string }> {
  const raw = await kaggle(k, ["kernels", "status", id]);
  const s = raw.toLowerCase();
  if (s.includes("complete")) return { state: "complete", raw };
  if (s.includes("error") || s.includes("cancel")) return { state: "error", raw };
  return { state: "running", raw };
}

/** Download the outputs; returns the clip path (or throws with the script's own log). */
export async function fetchAnimation(k: KeyRow, id: string, dir: string) {
  const out = path.join(dir, "kaggle-out");
  await fs.mkdir(out, { recursive: true });
  await kaggle(k, ["kernels", "output", id, "-p", out, "-o"], 600_000);
  const res = JSON.parse(await fs.readFile(path.join(out, "result.json"), "utf8").catch(() => "{}"));
  const clip = path.join(out, "clip.mp4");
  if (!res.ok || !(await fs.stat(clip).then(() => true, () => false))) {
    throw new Error(`Animation script failed on Kaggle: ${res.error ?? "no clip"} | ${(res.log ?? []).slice(-6).join(" | ").slice(0, 700)}`);
  }
  return { clip, info: res };
}
