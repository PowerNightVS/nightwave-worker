// Diagnostic: which NVIDIA image models answer, and how fast (prints status codes only, never the key).
import { db } from "../src/db.js";
const { data } = await db().from("ai_keys").select("provider, api_key").eq("provider", "nvidia").single();
const models = ["black-forest-labs/flux.1-schnell", "black-forest-labs/flux.1-dev", "stabilityai/stable-diffusion-3-medium", "black-forest-labs/flux.1-kontext-dev"];
for (const m of models) {
  for (const body of [{ prompt: "cozy lofi anime room at night", width: 1344, height: 768, steps: 4 }, { prompt: "cozy lofi anime room at night" }]) {
    const t0 = Date.now();
    try {
      const r = await fetch(`https://ai.api.nvidia.com/v1/genai/${m}`, { method: "POST", headers: { Authorization: `Bearer ${data!.api_key}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(100_000) });
      const txt = await r.text();
      console.log(`${m} ${Object.keys(body).length}keys -> ${r.status} in ${((Date.now() - t0) / 1000).toFixed(0)}s reqid=${r.headers.get("nvcf-reqid") ?? "-"} ${txt.replace(/"[A-Za-z0-9+/=]{200,}"/g, '"<b64>"').slice(0, 220)}`);
    } catch (e: any) { console.log(`${m} -> ERROR ${e?.message} after ${((Date.now() - t0) / 1000).toFixed(0)}s`); }
  }
}
