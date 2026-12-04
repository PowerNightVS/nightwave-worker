/**
 * Multi-provider AI client. Keys are stored in the `ai_keys` table (added on the AI Keys page).
 * Routing (which provider does which task) lives in settings.ai_routing.
 */
import { db, log } from "./db.js";

export type Task = "titles" | "descriptions" | "backgrounds" | "thumbnails";
export interface Route { provider: string; model?: string }
export interface KeyRow { provider: string; api_key: string; base_url: string | null; default_model: string | null }

export const DEFAULT_MODELS: Record<string, { text?: string; image?: string }> = {
  anthropic: { text: "claude-sonnet-5-5" },
  openrouter: { text: "anthropic/claude-sonnet-4.5", image: "google/gemini-2.5-flash-image" },
  nvidia: { text: "meta/llama-3.3-70b-instruct", image: "black-forest-labs/flux.1-schnell" },
  gemini: { text: "gemini-2.5-flash", image: "gemini-2.5-flash-image" },
  cloudflare: { image: "@cf/black-forest-labs/flux-2-klein-4b" },
  custom: { text: "" },
};

let keyCache: { at: number; rows: KeyRow[] } | null = null;
export async function keys(): Promise<KeyRow[]> {
  if (keyCache && Date.now() - keyCache.at < 60_000) return keyCache.rows;
  const { data } = await db().from("ai_keys").select("provider, api_key, base_url, default_model");
  keyCache = { at: Date.now(), rows: (data ?? []) as KeyRow[] };
  return keyCache.rows;
}

export async function routeFor(task: Task): Promise<{ route: Route; key: KeyRow } | null> {
  const { data } = await db().from("settings").select("ai_routing").eq("id", 1).single();
  const route: Route | undefined = data?.ai_routing?.[task];
  if (!route || !route.provider || route.provider === "none") return null;
  const key = (await keys()).find((k) => k.provider === route.provider);
  if (!key) return null;
  return { route, key };
}

/**
 * Image AI for mix artwork: the "Background images" route if one is set, otherwise any saved key that can
 * make images for free (Cloudflare, then NVIDIA), so every mix gets a real illustration.
 */
export async function artRoute(): Promise<{ provider: string; key: KeyRow; model?: string } | null> {
  const r = await routeFor("backgrounds");
  if (r) return { provider: r.route.provider, key: r.key, model: r.route.model };
  const all = await keys();
  for (const p of ["cloudflare", "nvidia"]) {
    const k = all.find((x) => x.provider === p && (p !== "cloudflare" || x.base_url));
    if (k) return { provider: p, key: k };
  }
  return null;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs = 120_000) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

export async function generateText(provider: string, key: KeyRow, model: string | undefined, system: string, prompt: string): Promise<string> {
  const m = model || key.default_model || DEFAULT_MODELS[provider]?.text || "";
  if (provider === "anthropic") {
    const j = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": key.api_key, "anthropic-version": "2023-06-01" },
      { model: m, max_tokens: 1200, system, messages: [{ role: "user", content: prompt }] });
    return j.content?.filter((b: any) => b.type === "text").map((b: any) => b.text).join("") ?? "";
  }
  if (provider === "gemini") {
    const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { "x-goog-api-key": key.api_key },
      { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }] });
    return j.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  }
  // OpenAI-compatible: OpenRouter, NVIDIA, custom
  const base = provider === "openrouter" ? "https://openrouter.ai/api/v1" : provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : (key.base_url ?? "").replace(/\/$/, "");
  if (!base) throw new Error(`No base URL for provider ${provider}`);
  const j = await postJson(`${base}/chat/completions`, { Authorization: `Bearer ${key.api_key}` },
    { model: m, max_tokens: 1200, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] });
  return j.choices?.[0]?.message?.content ?? "";
}

/** Returns PNG/JPEG bytes, or throws. */
export async function generateImage(provider: string, key: KeyRow, model: string | undefined, prompt: string): Promise<Buffer> {
  const m = model || DEFAULT_MODELS[provider]?.image || key.default_model || "";
  if (provider === "gemini") {
    const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { "x-goog-api-key": key.api_key },
      { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } } }, 180_000);
    const part = j.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data || p.inline_data?.data);
    const b64 = part?.inlineData?.data ?? part?.inline_data?.data;
    if (!b64) throw new Error("Gemini returned no image");
    return Buffer.from(b64, "base64");
  }
  if (provider === "openrouter" || provider === "custom") {
    const base = provider === "openrouter" ? "https://openrouter.ai/api/v1" : (key.base_url ?? "").replace(/\/$/, "");
    const j = await postJson(`${base}/chat/completions`, { Authorization: `Bearer ${key.api_key}` },
      { model: m, modalities: ["image", "text"], messages: [{ role: "user", content: prompt }] }, 180_000);
    const url: string | undefined = j.choices?.[0]?.message?.images?.[0]?.image_url?.url;
    if (!url) throw new Error("No image returned");
    if (url.startsWith("data:")) return Buffer.from(url.split(",")[1], "base64");
    const r = await fetch(url);
    return Buffer.from(await r.arrayBuffer());
  }
  if (provider === "nvidia") {
    // build.nvidia.com hosted FLUX (free credits). The free queue can be slow, so wait long, follow 202 "pending"
    // replies, and fall back from schnell to dev.
    const tries = [m, ...(m.includes("schnell") ? ["black-forest-labs/flux.1-dev"] : [])];
    let last: unknown;
    for (const model of tries) {
      try {
        const body = { prompt: prompt.slice(0, 2000), width: 1344, height: 768, steps: model.includes("schnell") ? 4 : 20 };
        const auth = { Authorization: `Bearer ${key.api_key}`, Accept: "application/json" };
        let res = await fetch(`https://ai.api.nvidia.com/v1/genai/${model}`, { method: "POST", headers: { "Content-Type": "application/json", ...auth, "NVCF-POLL-SECONDS": "300" },
          body: JSON.stringify(body), signal: AbortSignal.timeout(330_000) });
        const until = Date.now() + 10 * 60_000;
        while (res.status === 202 && Date.now() < until) {
          const id = res.headers.get("nvcf-reqid");
          if (!id) break;
          res = await fetch(`https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/${id}`, { headers: { ...auth, "NVCF-POLL-SECONDS": "60" }, signal: AbortSignal.timeout(90_000) });
        }
        const text = await res.text();
        if (!res.ok) throw new Error(`${model}: ${res.status} ${text.slice(0, 300)}`);
        const j = JSON.parse(text);
        const b64 = j.artifacts?.[0]?.base64 ?? j.image;
        if (!b64) throw new Error(`${model}: no image in reply ${text.slice(0, 200)}`);
        if (j.artifacts?.[0]?.finishReason && j.artifacts[0].finishReason !== "SUCCESS") throw new Error(`${model}: ${j.artifacts[0].finishReason}`);
        return Buffer.from(b64, "base64");
      } catch (e) { last = e; }
    }
    throw last instanceof Error ? last : new Error(String(last));
  }
  if (provider === "cloudflare") {
    // Workers AI free tier (10k neurons/day). base_url holds the Cloudflare account ID.
    const account = (key.base_url ?? "").trim();
    if (!account) throw new Error("Cloudflare needs your Account ID (AI Keys page)");
    const url = (model: string) => `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`;
    const run = async (p: string, model = m): Promise<any> => {
      if (model.includes("flux-2")) {
        // FLUX.2 models take multipart form data and can make true full-HD widescreen pictures
        const fd = new FormData();
        fd.append("prompt", p.slice(0, 2000)); fd.append("width", "1920"); fd.append("height", "1088");
        const res = await fetch(url(model), { method: "POST", headers: { Authorization: `Bearer ${key.api_key}` }, body: fd, signal: AbortSignal.timeout(180_000) });
        const text = await res.text();
        if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 400)}`);
        return JSON.parse(text);
      }
      return postJson(url(model), { Authorization: `Bearer ${key.api_key}` }, { prompt: p.slice(0, 2000), steps: 8 }, 180_000);
    };
    const safe = (e: any) => /NSFW/i.test(String(e?.message)) ? run(`${prompt.split(",").slice(0, 3).join(",")}, peaceful lofi illustration, no people`) : Promise.reject(e);
    // the safety filter sometimes flags harmless prompts: retry once with only the first part of the description;
    // if a newer model fails for another reason, fall back to FLUX.1 schnell (square 1024 px)
    const j = await run(prompt).catch(safe).catch((e) => m !== "@cf/black-forest-labs/flux-1-schnell" && !/NSFW/i.test(String(e?.message))
      ? run(prompt, "@cf/black-forest-labs/flux-1-schnell") : Promise.reject(e));
    const b64 = j.result?.image;
    if (!b64) throw new Error(`Cloudflare returned no image: ${JSON.stringify(j.errors ?? j).slice(0, 200)}`);
    return Buffer.from(b64, "base64");
  }
  throw new Error(`Provider ${provider} does not support images here — use Gemini or OpenRouter for backgrounds.`);
}

/** Run a text task with its routed provider; returns null when no AI is configured or it fails. */
export async function textTask(task: Task, system: string, prompt: string): Promise<string | null> {
  const r = await routeFor(task);
  if (!r) return null;
  try {
    return await generateText(r.route.provider, r.key, r.route.model, system, prompt);
  } catch (e) {
    await log("warn", `AI ${task} failed (${r.route.provider}) — using fallback`, { error: String(e) });
    return null;
  }
}

export function extractJson<T = any>(s: string | null): T | null {
  if (!s) return null;
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
