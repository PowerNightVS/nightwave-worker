"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase/admin";
import { nextRunAt } from "@/lib/time";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "true";

async function logAction(message: string, data?: unknown) {
  const { supabase } = await requireOwner();
  await supabase.from("logs").insert({ level: "info", source: "dashboard", message, data: data ?? null });
}

// ---------------- System ----------------
export async function startSystem() {
  const { supabase } = await requireOwner();
  const { data: s } = await supabase.from("settings").select("upload_time, next_run_at, uploads_per_day").eq("id", 1).single();
  const next = !s?.next_run_at || new Date(s.next_run_at) < new Date() ? nextRunAt(s?.upload_time ?? "18:00", new Date(), s?.uploads_per_day ?? 1).toISOString() : s.next_run_at;
  await supabase.from("settings").update({ system_running: true, next_run_at: next }).eq("id", 1);
  await logAction("System started", { next_run_at: next });
  revalidatePath("/", "layout");
}

export async function stopSystem() {
  const { supabase } = await requireOwner();
  await supabase.from("settings").update({ system_running: false }).eq("id", 1);
  await logAction("System stopped");
  revalidatePath("/", "layout");
}

export async function runTestVideo(f: FormData) {
  const { supabase } = await requireOwner();
  const song_id = str(f, "song_id");
  // "ai" = compose a brand-new AI track for the test
  await supabase.from("jobs").insert({ kind: "test", song_id: song_id && song_id !== "ai" ? song_id : null, force_review: true });
  await logAction("Test video requested", { song_id });
  revalidatePath("/");
}

export async function cancelJob(f: FormData) {
  const { supabase } = await requireOwner();
  await supabase.from("jobs").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", str(f, "id")).eq("status", "queued");
  revalidatePath("/");
}

// ---------------- Songs ----------------
export interface SongInput {
  id?: string;
  title: string; title_en?: string; singer: string; lyricist: string; composer: string; label_owner: string;
  license_type: "permission" | "royalty_free" | "own";
  proof_path?: string | null; license_expiry?: string | null; monetization_allowed: boolean; required_credit: string;
  audio_path?: string | null; audio_duration?: number | null;
  lyrics: string; lyrics_lrc: string; lyrics_approved: boolean;
  mood: string; priority: boolean; trending: boolean; notes: string;
  status: "draft" | "ready" | "archived";
}

export async function saveSong(input: SongInput): Promise<{ ok: boolean; error?: string; id?: string }> {
  const { supabase } = await requireOwner();
  if (!input.title?.trim() || !input.singer?.trim()) return { ok: false, error: "Song name and artist are required." };
  if (!["permission", "royalty_free", "own"].includes(input.license_type)) return { ok: false, error: "Choose a license type." };
  if (input.status === "ready") {
    const missing: string[] = [];
    if (!input.proof_path) missing.push("license proof file");
    if (!input.audio_path) missing.push("audio file");
    // lyrics are optional (no lyrics = music video with visualizer); if given they must be synced + approved
    if (input.lyrics.trim() && !/\[\d{1,2}:\d{1,2}/.test(input.lyrics_lrc)) missing.push("synced lyrics (use the Sync tool) — or clear the lyrics for a music-only video");
    if (input.lyrics.trim() && !input.lyrics_approved) missing.push("your lyrics approval tick");
    if (input.license_expiry && new Date(input.license_expiry) < new Date()) missing.push("a license that has not expired");
    const si = (input.lyrics.match(/[඀-෿]/g) ?? []).length, la = (input.lyrics.match(/[A-Za-z]/g) ?? []).length;
    if (input.lyrics.trim() && (si === 0 || si / (si + la) < 0.8)) missing.push("lyrics in Sinhala letters (not English letters)");
    if (missing.length) return { ok: false, error: `Cannot mark as Ready — missing: ${missing.join(", ")}.` };
  }
  const row = {
    title: input.title.trim(), title_en: input.title_en?.trim() || null, singer: input.singer.trim(),
    lyricist: input.lyricist.trim(), composer: input.composer.trim(), label_owner: input.label_owner.trim(),
    license_type: input.license_type, proof_path: input.proof_path || null, license_expiry: input.license_expiry || null,
    monetization_allowed: input.monetization_allowed, required_credit: input.required_credit.trim(),
    audio_path: input.audio_path || null, audio_duration: input.audio_duration ?? null,
    lyrics: input.lyrics.replace(/\r/g, "").trim(), lyrics_lrc: input.lyrics_lrc.replace(/\r/g, "").trim(), lyrics_approved: input.lyrics_approved,
    mood: input.mood, priority: input.priority, trending: input.trending, notes: input.notes, status: input.status,
  };
  if (input.id) {
    const { error } = await supabase.from("songs").update(row).eq("id", input.id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/songs");
    return { ok: true, id: input.id };
  }
  const { data, error } = await supabase.from("songs").insert(row).select("id").single();
  if (error) return { ok: false, error: error.message };
  await logAction(`Song added: ${row.title}`);
  revalidatePath("/songs");
  return { ok: true, id: data.id };
}

export async function toggleSongFlag(f: FormData) {
  const { supabase } = await requireOwner();
  const field = str(f, "field");
  if (!["priority", "trending"].includes(field)) return;
  await supabase.from("songs").update({ [field]: str(f, "value") === "true" }).eq("id", str(f, "id"));
  revalidatePath("/songs");
}

export async function deleteSong(f: FormData) {
  const { supabase } = await requireOwner();
  const id = str(f, "id");
  const { data: song } = await supabase.from("songs").select("title, audio_path, proof_path").eq("id", id).single();
  if (song?.audio_path) await supabase.storage.from("audio").remove([song.audio_path]);
  // license proof is kept on purpose (legal record)
  await supabase.from("songs").delete().eq("id", id);
  await logAction(`Song deleted: ${song?.title}`);
  revalidatePath("/songs");
  redirect("/songs");
}

// ---------------- Videos ----------------
export async function approveVideo(f: FormData) {
  const { supabase } = await requireOwner();
  const id = str(f, "id");
  const title = str(f, "title").slice(0, 100);
  const description = str(f, "description").slice(0, 5000);
  const tags = str(f, "tags").split(",").map((t) => t.trim()).filter(Boolean);
  await supabase.from("videos").update({ status: "approved", title, description, tags }).eq("id", id).eq("status", "awaiting_review");
  await logAction("Video approved for upload", { id, title });
  revalidatePath("/videos");
}

export async function rejectVideo(f: FormData) {
  const { supabase } = await requireOwner();
  const id = str(f, "id");
  const { data: v } = await supabase.from("videos").update({ status: "rejected" }).eq("id", id).select("job_id").single();
  if (v?.job_id) await supabase.from("jobs").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", v.job_id);
  await logAction("Video rejected", { id });
  revalidatePath("/videos");
}

export async function rerenderVideo(f: FormData) {
  const { supabase } = await requireOwner();
  const id = str(f, "id");
  const { data: v } = await supabase.from("videos").select("song_id, job_id, publish_at").eq("id", id).single();
  if (!v?.song_id) return;
  if (v.job_id) await supabase.from("jobs").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", v.job_id).eq("status", "awaiting_review");
  await supabase.from("jobs").insert({ kind: "rerender", song_id: v.song_id, video_id: id, force_review: true, publish_at: v.publish_at });
  await logAction("Re-render requested", { id });
  revalidatePath("/videos");
}

export async function retryUpload(f: FormData) {
  const { supabase } = await requireOwner();
  await supabase.from("videos").update({ status: "approved", error: null }).eq("id", str(f, "id")).eq("status", "failed");
  revalidatePath("/videos");
}

// ---------------- Schedule & settings ----------------
export async function saveSchedule(f: FormData) {
  const { supabase } = await requireOwner();
  const upload_time = str(f, "upload_time");
  if (!/^\d{2}:\d{2}$/.test(upload_time)) return;
  const render_lead_minutes = Math.max(30, Math.min(360, Number(str(f, "render_lead_minutes")) || 120));
  const uploads_per_day = Math.max(1, Math.min(4, Number(str(f, "uploads_per_day")) || 1));
  await supabase.from("settings").update({ upload_time, render_lead_minutes, uploads_per_day, next_run_at: nextRunAt(upload_time, new Date(), uploads_per_day).toISOString() }).eq("id", 1);
  await logAction("Schedule updated", { upload_time, render_lead_minutes });
  revalidatePath("/", "layout");
}

export async function saveSettings(f: FormData) {
  const { supabase } = await requireOwner();
  const hex = (v: string, d: string) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  const list = (k: string) => f.getAll(k).map(String);
  const style_options = {
    backgrounds: list("backgrounds"), fonts: list("fonts"), animations: list("animations"),
    visualizer: bool(f, "visualizer"), particles: bool(f, "particles"), info_card: bool(f, "info_card"), end_screen: bool(f, "end_screen"),
  };
  if (!style_options.backgrounds.length) style_options.backgrounds = ["scene"];
  if (!style_options.fonts.length) style_options.fonts = ["Lyrics Yaldevi"];
  if (!style_options.animations.length) style_options.animations = ["rise"];
  await supabase.from("settings").update({
    quality: str(f, "quality") === "1440p" ? "1440p" : "1080p",
    review_mode: str(f, "review_mode") === "auto" ? "auto" : "review",
    brand_primary: hex(str(f, "brand_primary"), "#7c5cff"),
    brand_accent: hex(str(f, "brand_accent"), "#ff7eb6"),
    channel_name: str(f, "channel_name") || "NightWave",
    watermark_text: str(f, "watermark_text"),
    privacy_status: ["public", "unlisted", "private"].includes(str(f, "privacy_status")) ? str(f, "privacy_status") : "public",
    notify_email: str(f, "notify_email"),
    low_library_threshold: Math.max(0, Number(str(f, "low_library_threshold")) || 5),
    style_options,
    content_mode: str(f, "content_mode") === "library" ? "library" : "ai_music",
    music_settings: {
      genres: f.getAll("genres").map(String).length ? f.getAll("genres").map(String) : ["cinematic electronic", "lofi chill", "ambient"],
      vocals: bool(f, "vocals"),
      min_seconds: Math.max(60, Math.min(300, Number(str(f, "min_seconds")) || 150)),
      max_seconds: Math.max(60, Math.min(300, Number(str(f, "max_seconds")) || 210)),
      prompt_extra: str(f, "prompt_extra").slice(0, 300),
      engine: ["ace-step", "elevenlabs"].includes(str(f, "engine")) ? str(f, "engine") : "builtin",
      mix_minutes: Math.max(10, Math.min(180, Number(str(f, "mix_minutes")) || 60)),
      themes: f.getAll("themes").map(String),
    },
  }).eq("id", 1);
  await logAction("Settings saved");
  revalidatePath("/", "layout");
}

export async function endReviewPeriod() {
  const { supabase } = await requireOwner();
  await supabase.from("settings").update({ review_until: new Date().toISOString() }).eq("id", 1);
  await logAction("Forced review period ended early");
  revalidatePath("/settings");
}

export async function setIntro(path: string | null) {
  const { supabase } = await requireOwner();
  const { data: s } = await supabase.from("settings").select("intro_path").eq("id", 1).single();
  if (s?.intro_path && s.intro_path !== path) await supabase.storage.from("intro").remove([s.intro_path]);
  await supabase.from("settings").update({ intro_path: path }).eq("id", 1);
  await logAction(path ? "Intro clip uploaded" : "Intro clip removed");
  revalidatePath("/settings");
}

// ---------------- AI keys (service role — never sent to the browser) ----------------
const PROVIDERS = ["anthropic", "openrouter", "nvidia", "gemini", "cloudflare", "kaggle", "elevenlabs", "custom"];

export async function saveAiKey(f: FormData) {
  await requireOwner();
  const provider = str(f, "provider");
  if (!PROVIDERS.includes(provider)) return;
  const api_key = str(f, "api_key");
  const patch: Record<string, unknown> = { provider, default_model: str(f, "default_model") || null, base_url: str(f, "base_url") || null, updated_at: new Date().toISOString() };
  const db = adminClient();
  if (api_key) patch.api_key = api_key;
  else {
    const { data } = await db.from("ai_keys").select("api_key").eq("provider", provider).maybeSingle();
    if (!data) return; // nothing to update without a key
  }
  await db.from("ai_keys").upsert(patch);
  await logAction(`AI key saved for ${provider}`);
  revalidatePath("/ai-keys");
}

export async function deleteAiKey(f: FormData) {
  await requireOwner();
  await adminClient().from("ai_keys").delete().eq("provider", str(f, "provider"));
  await logAction(`AI key removed for ${str(f, "provider")}`);
  revalidatePath("/ai-keys");
}

export async function testAiKey(provider: string): Promise<{ ok: boolean; message: string }> {
  await requireOwner();
  const { data: k } = await adminClient().from("ai_keys").select("*").eq("provider", provider).maybeSingle();
  if (!k) return { ok: false, message: "No key saved." };
  const prompt = 'Reply with exactly: {"ok":true}';
  try {
    let text = "";
    const t = AbortSignal.timeout(30_000);
    if (provider === "anthropic") {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: t, headers: { "x-api-key": k.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: k.default_model || "claude-sonnet-5-5", max_tokens: 50, messages: [{ role: "user", content: prompt }] }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error?.message ?? r.statusText);
      text = j.content?.[0]?.text ?? "";
    } else if (provider === "cloudflare") {
      const r = await fetch("https://api.cloudflare.com/client/v4/user/tokens/verify", { signal: t, headers: { Authorization: `Bearer ${k.api_key}` } });
      const j = await r.json(); if (!r.ok || !j.success) throw new Error(j.errors?.[0]?.message ?? r.statusText);
      if (!k.base_url) throw new Error("Token works, but the Account ID is missing — add it and save again.");
      text = `token ${j.result?.status ?? "active"}`;
    } else if (provider === "kaggle") {
      if (k.api_key.startsWith("KGAT_")) {
        // new-style API token: ask Kaggle's API who it belongs to (same call the kaggle tool makes)
        const r = await fetch("https://api.kaggle.com/v1/security.OAuthService/IntrospectToken", { method: "POST", signal: t,
          headers: { Authorization: `Bearer ${k.api_key}`, "content-type": "application/json" }, body: JSON.stringify({ token: k.api_key }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.active) throw new Error(`Kaggle did not accept the token (${r.status}).`);
        const user = j.username as string | undefined;
        if (user && k.base_url && user.toLowerCase() !== k.base_url.trim().toLowerCase()) throw new Error(`The token belongs to "${user}" — put that in the username box and save.`);
        text = `Kaggle key works (account ${user ?? k.base_url}) — new mixes will be animated on Kaggle's free GPU`;
      } else {
        if (!k.base_url) throw new Error("Add your Kaggle username and save again.");
        const auth = `Basic ${Buffer.from(`${k.base_url.trim()}:${k.api_key}`).toString("base64")}`;
        const r = await fetch(`https://www.kaggle.com/api/v1/kernels/list?user=${encodeURIComponent(k.base_url.trim())}&pageSize=1`, { signal: t, headers: { Authorization: auth } });
        if (r.status === 401 || r.status === 403) throw new Error("Kaggle refused the key — check the username and key.");
        if (!r.ok) throw new Error(`Kaggle answered ${r.status}`);
        text = "Kaggle key works — new mixes will be animated on Kaggle's free GPU";
      }
    } else if (provider === "gemini") {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${k.default_model || "gemini-2.5-flash"}:generateContent`, { method: "POST", signal: t, headers: { "x-goog-api-key": k.api_key, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error?.message ?? r.statusText);
      text = j.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    } else {
      const base = provider === "openrouter" ? "https://openrouter.ai/api/v1" : provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : (k.base_url ?? "").replace(/\/$/, "");
      const model = k.default_model || (provider === "openrouter" ? "anthropic/claude-sonnet-4.5" : provider === "nvidia" ? "meta/llama-3.3-70b-instruct" : "");
      const r = await fetch(`${base}/chat/completions`, { method: "POST", signal: t, headers: { Authorization: `Bearer ${k.api_key}`, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 50, messages: [{ role: "user", content: prompt }] }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error?.message ?? r.statusText);
      text = j.choices?.[0]?.message?.content ?? "";
    }
    return { ok: true, message: `Works ✓ — replied: ${text.slice(0, 80)}` };
  } catch (e) {
    return { ok: false, message: `Failed: ${(e as Error).message}` };
  }
}

export async function saveRouting(f: FormData) {
  const { supabase } = await requireOwner();
  const route = (task: string) => ({ provider: str(f, `${task}_provider`) || "none", model: str(f, `${task}_model`) || undefined });
  const ai_routing = { titles: route("titles"), descriptions: route("descriptions"), backgrounds: route("backgrounds"), thumbnails: route("thumbnails") };
  await supabase.from("settings").update({ ai_routing }).eq("id", 1);
  await logAction("AI task routing saved", ai_routing);
  revalidatePath("/ai-keys");
}

// ---------------- YouTube ----------------
export async function disconnectYouTube() {
  await requireOwner();
  await adminClient().from("youtube_tokens").delete().eq("id", 1);
  await logAction("YouTube disconnected");
  revalidatePath("/channel");
}

export async function rerunChannelSetup() {
  await requireOwner();
  const { data: st } = await adminClient().from("settings").select("channel_setup").eq("id", 1).single();
  await adminClient().from("settings").update({ channel_setup: { ...(st?.channel_setup ?? {}), version: 0, error: null } }).eq("id", 1);
  await logAction("Channel setup queued — the worker applies it on its next run");
  revalidatePath("/channel");
}

// ---------------- Notifications ----------------
export async function markAllRead() {
  const { supabase } = await requireOwner();
  await supabase.from("notifications").update({ read: true }).eq("read", false);
  revalidatePath("/", "layout");
}

// ---------------- Background photo library ----------------
export async function addBackground(path: string, mood: string, source: string) {
  const { supabase } = await requireOwner();
  if (!path.startsWith("backgrounds/")) return;
  await supabase.from("backgrounds").insert({ path, mood: ["any", "sad", "love", "happy", "calm"].includes(mood) ? mood : "any", source: source.slice(0, 200) });
  revalidatePath("/backgrounds");
}

export async function updateBackground(f: FormData) {
  const { supabase } = await requireOwner();
  const mood = str(f, "mood");
  await supabase.from("backgrounds").update({
    mood: ["any", "sad", "love", "happy", "calm"].includes(mood) ? mood : "any",
    enabled: str(f, "enabled") === "true",
  }).eq("id", str(f, "id"));
  revalidatePath("/backgrounds");
}

export async function deleteBackground(f: FormData) {
  const { supabase } = await requireOwner();
  const { data } = await supabase.from("backgrounds").delete().eq("id", str(f, "id")).select("path").single();
  if (data?.path) await supabase.storage.from("media").remove([data.path]);
  revalidatePath("/backgrounds");
}
