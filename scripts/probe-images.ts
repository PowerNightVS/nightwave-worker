// Diagnostic: which Cloudflare image models give wide, sharp pictures (prints sizes/timings only, never keys).
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { db } from "../src/db.js";
const { data: key } = await db().from("ai_keys").select("*").eq("provider", "cloudflare").single();
await fs.mkdir("samples", { recursive: true });
const prompt = "cozy anime-style lofi illustration, view from inside a dim cozy room looking out a rain-covered window at night, a cat sleeping on the windowsill, blue and teal palette, highly detailed, no text";
const tries: [string, any, boolean][] = [
  ["@cf/black-forest-labs/flux-1-schnell", { prompt, steps: 8, width: 1344, height: 768 }, false],
  ["@cf/leonardo/lucid-origin", { prompt, width: 1920, height: 1080, steps: 30 }, false],
  ["@cf/leonardo/phoenix-1.0", { prompt, width: 1920, height: 1080, num_steps: 25 }, false],
  ["@cf/black-forest-labs/flux-2-klein-4b", { prompt, width: 1920, height: 1088 }, true],
  ["@cf/black-forest-labs/flux-2-dev", { prompt, width: 1920, height: 1088, steps: 25 }, true],
];
for (const [m, body, multipart] of tries) {
  const t0 = Date.now();
  try {
    let res: Response;
    const url = `https://api.cloudflare.com/client/v4/accounts/${key.base_url}/ai/run/${m}`;
    if (multipart) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(body)) fd.append(k, String(v));
      res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key.api_key}` }, body: fd, signal: AbortSignal.timeout(180_000) });
    } else {
      res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key.api_key}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) });
    }
    const ct = res.headers.get("content-type") ?? "";
    let buf: Buffer;
    if (ct.includes("json")) {
      const j: any = await res.json();
      if (!res.ok || !j.result?.image) { console.log(`${m} -> ${res.status} ${JSON.stringify(j.errors ?? j).slice(0, 220)}`); continue; }
      buf = Buffer.from(j.result.image, "base64");
    } else {
      buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok) { console.log(`${m} -> ${res.status} ${buf.toString().slice(0, 200)}`); continue; }
    }
    const f = `samples/probe-${m.split("/").pop()}.img`;
    await fs.writeFile(f, buf);
    const dims = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", f]).toString().trim();
    console.log(`${m} -> OK ${dims} ${(buf.length / 1024).toFixed(0)} KB in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e: any) { console.log(`${m} -> ERROR ${String(e?.message ?? e).slice(0, 200)}`); }
}
