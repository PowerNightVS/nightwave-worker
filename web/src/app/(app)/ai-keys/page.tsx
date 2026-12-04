import { requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase/admin";
import { saveAiKey, deleteAiKey, saveRouting } from "@/app/actions";
import { PageHeader, Badge, Callout } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { TestButton } from "./test-button";

const PROVIDERS = [
  { id: "anthropic", name: "Claude (Anthropic)", text: true, image: false, model: "claude-sonnet-5-5", url: "console.anthropic.com" },
  { id: "openrouter", name: "OpenRouter", text: true, image: true, model: "anthropic/claude-sonnet-4.5", url: "openrouter.ai/keys" },
  { id: "nvidia", name: "NVIDIA NIM", text: true, image: false, model: "meta/llama-3.3-70b-instruct", url: "build.nvidia.com" },
  { id: "gemini", name: "Google Gemini", text: true, image: true, model: "gemini-2.5-flash", url: "aistudio.google.com/apikey" },
  { id: "cloudflare", name: "Cloudflare Workers AI (free images)", text: false, image: true, model: "@cf/black-forest-labs/flux-2-klein-4b", url: "dash.cloudflare.com → AI → Workers AI → Use REST API (token + Account ID)" },
  { id: "kaggle", name: "Kaggle (free GPU: animated videos)", text: false, image: false, model: "", url: "kaggle.com → Settings → API → Create New Token (verify your phone number first)" },
  { id: "elevenlabs", name: "ElevenLabs (music)", text: false, image: false, model: "music_v1", url: "elevenlabs.io → Developers → API keys" },
  { id: "custom", name: "Other (OpenAI-compatible)", text: true, image: true, model: "", url: "any /v1/chat/completions API" },
];
const TASKS = [
  { id: "titles", label: "Video titles", kind: "text" },
  { id: "descriptions", label: "Descriptions, tags & mood", kind: "text" },
  { id: "thumbnails", label: "Thumbnail tagline", kind: "text" },
  { id: "backgrounds", label: "Background images", kind: "image" },
] as const;

export default async function AiKeysPage() {
  const { supabase } = await requireOwner();
  const [{ data: keys }, { data: s }] = await Promise.all([
    adminClient().from("ai_keys").select("provider, api_key, base_url, default_model, updated_at"),
    supabase.from("settings").select("ai_routing").eq("id", 1).single(),
  ]);
  const byId = new Map((keys ?? []).map((k) => [k.provider, k]));
  const routing = s?.ai_routing ?? {};
  return (
    <>
      <PageHeader title="AI keys" subtitle="Keys are stored server-side only (never shown again in full, never sent to the browser)." />
      <div className="mb-4"><Callout>AI is optional. Without it the system uses built-in title/description templates and animated backgrounds. Credits in descriptions are <b>always</b> taken from your library — AI never writes them.</Callout></div>
      <div className="grid gap-4 lg:grid-cols-2">
        {PROVIDERS.map((p) => {
          const k = byId.get(p.id);
          return (
            <form key={p.id} action={saveAiKey} className="card space-y-3">
              <input type="hidden" name="provider" value={p.id} />
              <div className="flex items-center justify-between">
                <div><div className="font-semibold">{p.name}</div><div className="text-xs text-muted">Get a key: {p.url}</div></div>
                <div className="flex gap-1">{p.id === "elevenlabs" && <Badge tone="info">music</Badge>}{p.id === "kaggle" && <Badge tone="info">video</Badge>}{p.text && <Badge tone="info">text</Badge>}{p.image && <Badge tone="info">image</Badge>}{k ? <Badge tone="ok">saved ····{k.api_key.slice(-4)}</Badge> : <Badge>not set</Badge>}</div>
              </div>
              <input name="api_key" type="password" autoComplete="off" className="input" placeholder={k ? "Leave empty to keep the current key" : "Paste API key"} />
              <div className="grid gap-2 sm:grid-cols-2">
                {p.id !== "kaggle" && <input name="default_model" className="input" placeholder={`Model (default ${p.model || "required"})`} defaultValue={k?.default_model ?? ""} />}
                {p.id === "kaggle" && <input name="base_url" className="input" placeholder="Your Kaggle username" defaultValue={k?.base_url ?? ""} />}
                {p.id === "custom" && <input name="base_url" className="input" placeholder="Base URL e.g. https://api.example.com/v1" defaultValue={k?.base_url ?? ""} />}
                {p.id === "cloudflare" && <input name="base_url" className="input" placeholder="Account ID (32 characters)" defaultValue={k?.base_url ?? ""} />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SubmitButton className="btn-primary px-3 py-1.5 text-xs">Save</SubmitButton>
                {k && <>{p.id !== "elevenlabs" && <TestButton provider={p.id} />}<button formAction={deleteAiKey} className="btn-danger px-2.5 py-1.5 text-xs">Remove</button></>}
              </div>
            </form>
          );
        })}
      </div>
      <form action={saveRouting} className="card mt-6 space-y-4">
        <h2 className="card-title">Which AI does each task</h2>
        {TASKS.map((t) => {
          const r = routing[t.id] ?? {};
          const options = PROVIDERS.filter((p) => (t.kind === "image" ? p.image : p.text));
          return (
            <div key={t.id} className="grid items-center gap-2 sm:grid-cols-[200px_1fr_1fr]">
              <div className="text-sm">{t.label}</div>
              <select name={`${t.id}_provider`} defaultValue={r.provider ?? "none"} className="input">
                <option value="none">{t.kind === "image" ? "None — animated backgrounds" : "None — use templates"}</option>
                {options.map((p) => <option key={p.id} value={p.id} disabled={!byId.has(p.id)}>{p.name}{!byId.has(p.id) ? " (add key first)" : ""}</option>)}
              </select>
              <input name={`${t.id}_model`} defaultValue={r.model ?? ""} className="input" placeholder={t.kind === "image" ? "Model (e.g. gemini-2.5-flash-image)" : "Model override (optional)"} />
            </div>
          );
        })}
        <SubmitButton>Save routing</SubmitButton>
      </form>
    </>
  );
}
