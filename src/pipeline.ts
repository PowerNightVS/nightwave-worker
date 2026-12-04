import fs from "node:fs/promises";
import { config } from "./config.js";
import path from "node:path";
import { db, log, notify, notifyOnce } from "./db.js";
import { generateImage, artRoute, routeFor, textTask, extractJson } from "./ai.js";
import { buildMetadata, buildMusicMetadata } from "./metadata.js";
import { composeTrack, DEFAULT_MUSIC, elevenKey, GENRE_LABEL, nameTrack, planTrack } from "./music.js";
import { produce } from "./produce.js";
import { composeOriginal } from "./composer/index.js";
import { ensureDir, jobPath, makePreview, type Quality } from "./render.js";
import { guessMood, type Mood, type StyleOptions } from "./style.js";
import { nextRunAt } from "./time.js";
import { uploadVideo, checkVideos } from "./youtube.js";
import { addToStylePlaylist } from "./channel.js";
import { artPrompt, CROSSFADE, mixDuration, mixMetadata, produceMix, releaseTracks, reserveMix, themeById, WaitForAnimation, WaitForMusic, type MixManifest, type Theme } from "./mix.js";
import { animationStatus, fetchAnimation, kaggleKey, startAnimation } from "./kaggle.js";

type Job = { id: string; kind: "daily" | "test" | "rerender"; song_id: string | null; video_id: string | null; force_review: boolean; publish_at: string | null; attempts: number };

async function setJob(id: string, patch: Record<string, unknown>) {
  await db().from("jobs").update(patch).eq("id", id);
}
async function settings() {
  const { data, error } = await db().from("settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}

async function download(bucket: string, key: string, dest: string) {
  const { data, error } = await db().storage.from(bucket).download(key);
  if (error || !data) throw new Error(`Download failed ${bucket}/${key}: ${error?.message}`);
  await fs.writeFile(dest, Buffer.from(await data.arrayBuffer()));
  return dest;
}
async function upload(bucket: string, key: string, file: string | Buffer, contentType: string) {
  const body = typeof file === "string" ? await fs.readFile(file) : file;
  const { error } = await db().storage.from(bucket).upload(key, body, { contentType, upsert: true });
  if (error) throw new Error(`Upload failed ${bucket}/${key}: ${error.message}`);
  return key;
}

/** Tracks eligible for upload: ready, proof + audio, license valid, not uploaded yet. Lyrics are optional (no lyrics = music video). */
export async function eligibleSongs() {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await db().from("songs").select("*")
    .eq("status", "ready")
    .not("audio_path", "is", null).not("proof_path", "is", null)
    .or(`license_expiry.is.null,license_expiry.gt.${today}`)
    .order("priority", { ascending: false }).order("trending", { ascending: false }).order("created_at", { ascending: true });
  return data ?? [];
}
const hasLyrics = (song: any) => !!song.lyrics_lrc?.includes("[") && !!song.lyrics_approved;

/** AI-music mode: compose a brand-new original track, store it + a generation record (proof), add it to the library. */
async function generateAiSong(s: any, jobId: string) {
  await setJob(jobId, { status: "choosing", progress: 3 });
  const { data: recentAi } = await db().from("songs").select("title, genre").eq("source", "ai").order("created_at", { ascending: false }).limit(80);
  const ms = { ...DEFAULT_MUSIC, ...(s.music_settings ?? {}) };
  const plan = planTrack(ms, (recentAi ?? []).map((r: any) => r.genre));
  const title = await nameTrack(plan, (recentAi ?? []).map((r: any) => r.title));
  const engine: string = ms.engine ?? "builtin";
  let audio: Buffer | null = null, record: Record<string, unknown> = {}, model = "", seconds = plan.seconds;

  if (engine === "elevenlabs") {
    const key = await elevenKey();
    if (!key) await log("warn", "Music engine is ElevenLabs but no key is saved — using the built-in composer");
    else {
      try {
        await log("info", `Composing "${title}" with ElevenLabs (${plan.genre}, ${plan.seconds}s)`, { prompt: plan.prompt });
        audio = await composeTrack(plan, key, !ms.vocals);
        model = "elevenlabs music_v1";
        record = { generator: "ElevenLabs Music API", model: "music_v1", prompt: plan.prompt, note: "Commercial use (YouTube monetization) requires a paid ElevenLabs plan at generation time." };
      } catch (e: any) {
        await log("warn", `ElevenLabs failed — using the built-in composer instead`, { error: String(e?.message ?? e).slice(0, 300) });
      }
    }
  }
  if (!audio) {
    await log("info", `Composing "${title}" with the built-in NightWave Composer (${plan.genre}, ${plan.seconds}s)`);
    const t = await composeOriginal(plan.genre, plan.seconds, ms.prompt_extra ?? "");
    audio = t.mp3; record = t.record; seconds = Math.round(t.seconds); model = `nightwave-composer · ${t.summary}`;
  }
  const id = crypto.randomUUID();
  const audioKey = await upload("audio", `ai/${id}.mp3`, audio, "audio/mpeg");
  record = { ...record, created_at: new Date().toISOString(), genre: plan.genre, length_seconds: seconds, title, channel: s.channel_name };
  const proofKey = await upload("proofs", `ai/${id}.json`, Buffer.from(JSON.stringify(record, null, 2)), "application/json");
  const { data: song, error } = await db().from("songs").insert({
    title, singer: s.channel_name, lyricist: "", composer: model.startsWith("nightwave-composer") ? s.channel_name : `${s.channel_name} (AI-assisted)`, label_owner: s.channel_name,
    license_type: "own", proof_path: proofKey, monetization_allowed: true, required_credit: "", audio_path: audioKey, audio_duration: seconds,
    mood: plan.mood, status: "ready", source: "ai", genre: plan.genre, ai_prompt: plan.prompt, ai_model: model,
    notes: "Generated automatically.",
  }).select().single();
  if (error) throw error;
  return song;
}

/** ACE-Step mode: take a full style's worth of tracks from the pool and register them as one long mix. */
async function generateMix(s: any, job: Job) {
  await setJob(job.id, { status: "choosing", progress: 3 });
  const ms = { ...DEFAULT_MUSIC, ...(s.music_settings ?? {}) };
  const { theme, tracks } = await reserveMix(Math.max(10, Math.min(180, Number(ms.mix_minutes) || 60)), job.kind === "test");
  try {
    const manifest: MixManifest = { kind: "mix", theme: theme.id, crossfade: CROSSFADE, tracks };
    const { count } = await db().from("songs").select("id", { count: "exact", head: true }).eq("source", "ai").like("audio_path", `mixes/${theme.id}/%`);
    const vol = (count ?? 0) + 1;
    const title = `${theme.name}${vol > 1 ? ` Vol. ${vol}` : ""}`;
    const id = crypto.randomUUID();
    const audioKey = await upload("audio", `mixes/${theme.id}/${id}.mix.json`, Buffer.from(JSON.stringify(manifest, null, 2)), "application/json");
    const record = {
      generator: "ACE-Step 1.5 (open-source, MIT licence: commercial use allowed)", model: "acestep-v15-turbo", made_on: "GitHub Actions CPU runner",
      created_at: new Date().toISOString(), title, style: theme.name, channel: s.channel_name,
      tracks: tracks.map((t) => ({ title: t.title, seconds: t.seconds, bpm: t.bpm, key: t.keyscale, seed: t.seed, prompt: t.caption })),
    };
    const proofKey = await upload("proofs", `mixes/${id}.json`, Buffer.from(JSON.stringify(record, null, 2)), "application/json");
    const { data: song, error } = await db().from("songs").insert({
      title, singer: s.channel_name, lyricist: "", composer: `${s.channel_name} (AI-assisted)`, label_owner: s.channel_name,
      license_type: "own", proof_path: proofKey, monetization_allowed: true, required_credit: "", audio_path: audioKey, audio_duration: Math.round(mixDuration(manifest)),
      mood: theme.mood, status: "ready", source: "ai", genre: theme.tag, ai_prompt: theme.base, ai_model: `ACE-Step 1.5 turbo · ${tracks.length}-track mix`,
      notes: `Long mix (${theme.name}), generated automatically.`,
    }).select().single();
    if (error) throw error;
    await db().from("tracks").update({ status: "used", song_id: song.id }).in("id", tracks.map((t) => t.id));
    await log("info", `New mix "${title}": ${tracks.length} tracks, ${Math.round(mixDuration(manifest) / 60)} min`);
    return song;
  } catch (e) {
    await releaseTracks(tracks.map((t) => t.id));
    throw e;
  }
}

const isMix = (song: any) => String(song?.audio_path ?? "").endsWith(".mix.json");
async function loadMix(song: any) {
  const { data, error } = await db().storage.from("audio").download(song.audio_path);
  if (error || !data) throw new Error(`Mix list for "${song.title}" is missing: ${error?.message}`);
  const manifest = JSON.parse(await data.text()) as MixManifest;
  const theme = await themeById(manifest.theme);
  if (!theme) throw new Error(`Unknown mix style "${manifest.theme}"`);
  return { manifest, theme };
}

async function checkLibraryHealth() {
  const s = await settings();
  if (s.content_mode === "ai_music") return 999; // new tracks are composed every day
  const eligible = await eligibleSongs();
  if (eligible.length <= s.low_library_threshold && eligible.length > 0) {
    await notifyOnce("library_low", "Song library is running low", `Only ${eligible.length} song(s) left that are ready to upload. Add more approved songs.`, 72, "/songs");
  }
  const { data: missing } = await db().from("songs").select("title, lyrics, lyrics_lrc, lyrics_approved").in("status", ["draft", "ready"]);
  // lyrics are optional — only nag about songs that HAVE lyrics but aren't synced/approved yet
  const needs = (missing ?? []).filter((x: any) => x.lyrics?.trim() && (!x.lyrics_lrc?.includes("[") || !x.lyrics_approved));
  if (needs.length) {
    await notifyOnce("lyrics_missing", "Lyrics need sync / approval", `These songs have lyrics that still need syncing or your approval (or clear the lyrics to make a music-only video): ${needs.slice(0, 10).map((x: any) => x.title).join(", ")}`, 72, "/songs");
  }
  return eligible.length;
}

async function detectMood(song: any): Promise<Mood> {
  if (song.mood && song.mood !== "auto") return song.mood;
  if (!song.lyrics?.trim()) return "calm";
  const r = extractJson<{ mood?: string }>(await textTask("descriptions",
    "Classify the mood of Sinhala song lyrics. Output JSON only.",
    `Lyrics:\n${song.lyrics.slice(0, 1500)}\n\nReply {"mood":"sad|love|happy|calm"}`));
  if (r?.mood && ["sad", "love", "happy", "calm"].includes(r.mood)) return r.mood as Mood;
  return guessMood(song.lyrics);
}

export async function runJob(job: Job): Promise<"done" | "wait"> {
  const s = await settings();
  const t0 = Date.now();
  let mixSongId: string | null = null, videoMade = false;
  try {
    // ---------- 1. choose song ----------
    await setJob(job.id, { status: "choosing", progress: 5 });
    let song: any;
    if (job.song_id) {
      const { data } = await db().from("songs").select("*").eq("id", job.song_id).single();
      song = data;
      if (!song) throw new Error("Song not found");
      const today = new Date().toISOString().slice(0, 10);
      if (song.license_expiry && song.license_expiry <= today) throw new Error(`License for "${song.title}" has expired — not rendering.`);
      if (!song.proof_path) throw new Error(`"${song.title}" has no license proof uploaded.`);
      if (song.lyrics?.trim() && !hasLyrics(song)) throw new Error(`"${song.title}" has lyrics that are not synced/approved yet (or clear them for a music-only video).`);
    } else if (s.content_mode === "ai_music") {
      song = (s.music_settings?.engine === "ace-step") ? await generateMix(s, job) : await generateAiSong(s, job.id);
      if (isMix(song)) mixSongId = song.id;
      await setJob(job.id, { song_id: song.id });
    } else {
      // don't pick a song that already has a video waiting for review / upload
      const { data: pending } = await db().from("videos").select("song_id").in("status", ["awaiting_review", "approved", "uploading"]);
      const busy = new Set((pending ?? []).map((p: any) => p.song_id));
      const list = (await eligibleSongs()).filter((x: any) => !busy.has(x.id));
      if (!list.length) {
        await db().from("settings").update({ system_running: false }).eq("id", 1);
        await setJob(job.id, { status: "skipped", error: "No approved songs left — schedule paused.", finished_at: new Date().toISOString() });
        await notify("library_empty", "Library is empty — schedule paused", "There are no approved, unused songs left. The daily schedule has been paused. Add songs, then press Start on the dashboard.", "/songs");
        await log("warn", "Library empty — schedule paused");
        return "done";
      }
      song = list[0];
      await setJob(job.id, { song_id: song.id });
    }
    await log("info", `Job ${job.id.slice(0, 8)}: chose "${song.title}" — ${song.singer}`);

    // ---------- 2. assets ----------
    const dir = await ensureDir(jobPath(job.id));
    if (isMix(song)) { await runMixJob(job, s, song, dir, t0); videoMade = true; await checkLibraryHealth(); return "done"; }
    const audioPath = await download("audio", song.audio_path, path.join(dir, "audio" + path.extname(song.audio_path || ".mp3")));
    let introPath: string | undefined;
    if (s.intro_path) {
      try { introPath = await download("intro", s.intro_path, path.join(dir, "intro" + path.extname(s.intro_path))); }
      catch (e) { await log("warn", "Intro clip could not be downloaded — rendering without it", { error: String(e) }); }
    }

    const mood = await detectMood(song);
    const { data: recent } = await db().from("videos").select("style").order("created_at", { ascending: false }).limit(6);
    const bgRoute = await routeFor("backgrounds");
    const aiImage = bgRoute ? async (prompt: string) => generateImage(bgRoute.route.provider, bgRoute.key, bgRoute.route.model, prompt) : null;
    const instrumental = !hasLyrics(song);
    const meta = instrumental ? await buildMusicMetadata(song, s.channel_name) : await buildMetadata(song, mood);
    // your uploaded background photos: same mood (or "any"), least recently used first
    const { data: libRows } = await db().from("backgrounds").select("id, path, mood, last_used_at").eq("enabled", true).in("mood", [mood, "any"])
      .order("last_used_at", { ascending: true, nullsFirst: true }).limit(5);
    const libraryPhoto = libRows?.length ? async () => {
      const pickRow = libRows[Math.floor(Math.random() * libRows.length)];
      const file = await download("media", pickRow.path, path.join(dir, "library-bg" + path.extname(pickRow.path)));
      const { data: cur } = await db().from("backgrounds").select("used_count").eq("id", pickRow.id).single();
      await db().from("backgrounds").update({ last_used_at: new Date().toISOString(), used_count: (cur?.used_count ?? 0) + 1 }).eq("id", pickRow.id);
      return file;
    } : null;

    // ---------- 3–5. background, render, quality check ----------
    const result = await produce({
      jobDir: dir, song, audioPath, introPath, quality: s.quality as Quality, mood,
      styleOptions: s.style_options as StyleOptions,
      recentStyles: (recent ?? []).map((r: any) => r.style),
      brand: { primary: s.brand_primary, accent: s.brand_accent, watermark: s.watermark_text },
      hook: meta.hook, aiImage, libraryPhoto,
      instrumental: instrumental ? { title: song.title, subtitle: song.genre ? `${GENRE_LABEL(song.genre)} · Original Music` : "Original Music", artist: s.channel_name } : undefined,
      onStage: (stage, progress) => setJob(job.id, { status: stage, progress }),
      log: (m, d) => log("warn", m, d),
    });

    // ---------- previews for the dashboard ----------
    const { data: video, error: vErr } = await db().from("videos").insert({
      song_id: song.id, job_id: job.id, title: meta.title, description: meta.description, tags: meta.tags,
      local_path: result.outPath, quality: s.quality, style: result.style, duration: result.introDuration + result.audioDuration,
      qc_report: result.qc, status: "awaiting_review", publish_at: job.publish_at,
      monetization_note: song.monetization_allowed ? null : "License does NOT allow monetization — turn monetization OFF for this video in YouTube Studio.",
    }).select().single();
    if (vErr) throw vErr;
    const previewFile = path.join(dir, "preview.mp4");
    await makePreview(result.outPath, previewFile, result.introDuration + result.audioDuration);
    const previewKey = await upload("media", `previews/${video.id}.mp4`, previewFile, "video/mp4");
    const thumbKey = await upload("media", `thumbnails/${video.id}.jpg`, result.thumbPath, "image/jpeg");
    await db().from("videos").update({ preview_path: previewKey, thumbnail_path: thumbKey }).eq("id", video.id);
    await setJob(job.id, { video_id: video.id });
    if (job.kind === "rerender" && job.video_id) await db().from("videos").update({ status: "rejected", local_path: null }).eq("id", job.video_id);

    // ---------- 7. review or upload ----------
    const reviewForced = s.review_until && new Date(s.review_until) > new Date();
    const needsReview = job.force_review || s.review_mode === "review" || reviewForced;
    await log("info", `Rendered "${song.title}" in ${Math.round((Date.now() - t0) / 1000)}s (${result.attempts} attempt(s)), style ${result.style.background}/${result.style.palette.name}/${result.style.animation}`);
    if (needsReview) {
      await setJob(job.id, { status: "awaiting_review", progress: 95 });
      await notify("review", "New video ready for review", `"${meta.title}" is waiting for your approval.`, "/videos");
    } else {
      await db().from("videos").update({ status: "approved" }).eq("id", video.id);
      await setJob(job.id, { status: "uploading", progress: 95 });
      await uploadApproved(video.id, job.id);
    }
    await checkLibraryHealth();
    return "done";
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    if (e instanceof WaitForAnimation) {
      await setJob(job.id, { status: "queued", error: msg, started_at: null });
      await log("info", msg);
      return "wait";
    }
    if (e instanceof WaitForMusic) {
      await setJob(job.id, { status: "queued", error: msg, started_at: null });
      await log("info", msg);
      await notifyOnce("music_wait", "Waiting for new music", `${msg} The video will be made automatically as soon as enough tracks are ready.`, 24, "/");
      return "wait";
    }
    if (mixSongId && !videoMade) {
      await db().from("tracks").update({ status: "ready", song_id: null }).eq("song_id", mixSongId);
      await db().from("songs").update({ status: "archived" }).eq("id", mixSongId);
    }
    await log("error", `Job ${job.id.slice(0, 8)} failed: ${msg}`, e?.qc ? { qc: e.qc } : { stack: e?.stack });
    await setJob(job.id, { status: "failed", error: msg, finished_at: new Date().toISOString() });
    await notify("video_failed", "Video failed", msg.slice(0, 900), "/videos");
    return "done";
  }
}

const ANIM_NEGATIVE = "camera movement, zoom, pan, shaky, fast motion, flicker, distorted, deformed, blurry, low quality, text, watermark, logo, scene change, morphing";
const ANIM_MAX_MS = 4 * 3600_000;

/**
 * Image-to-video for a mix (Lofi Girl style: one picture that comes alive). First call: make the picture,
 * start the Kaggle job and ask to be retried (WaitForAnimation). Later calls: check Kaggle; when finished,
 * keep the clip in storage. Any failure falls back to the still picture, so the video is always made.
 */
async function prepareAnimation(song: any, theme: Theme, aiImage: (p: string) => Promise<Buffer>, dir: string): Promise<{ art?: string; clip?: string }> {
  const k = await kaggleKey();
  const a = song.anim as any;
  if (!k && !a) return {};
  const save = async (anim: any) => { song.anim = anim; await db().from("songs").update({ anim }).eq("id", song.id); };
  const artFile = path.join(dir, "anim-art.jpg");

  if (!a) {
    const bytes = await aiImage(artPrompt(theme, 0));
    await fs.writeFile(artFile, bytes);
    const artKey = await upload("media", `anim/${song.id}.jpg`, artFile, "image/jpeg");
    try {
      const { data: signed, error } = await db().storage.from("media").createSignedUrl(artKey, 12 * 3600);
      if (error || !signed) throw new Error(`could not share the picture with Kaggle: ${error?.message}`);
      const prompt = `${theme.art}. ${theme.motion ?? "gentle, subtle movement"}. Static camera, no camera movement, slow calm looping motion, cozy lofi anime animation, high quality, detailed`;
      const kernel = await startAnimation(k!, { image_url: signed.signedUrl, prompt, negative: ANIM_NEGATIVE, width: 1280, height: 704, frames: 81, steps: 30, fps: 24 }, dir);
      await save({ status: "running", kernel, art_path: artKey, started_at: new Date().toISOString() });
    } catch (e: any) {
      await save({ status: "failed", art_path: artKey, error: String(e?.message ?? e).slice(0, 800) });
      await log("warn", "Could not start the animation on Kaggle — using the still picture", { error: String(e?.message ?? e).slice(0, 500) });
      return { art: artFile };
    }
    throw new WaitForAnimation(`Animating the ${theme.name} picture on a free Kaggle GPU (usually 20–60 min) — the mix will be rendered on a later run.`);
  }

  const art = a.art_path ? await download("media", a.art_path, artFile).catch(() => undefined) : undefined;
  if (a.status === "running") {
    if (!k) { await save({ ...a, status: "failed", error: "Kaggle key removed" }); return { art }; }
    const age = Date.now() - Date.parse(a.started_at);
    const st = await animationStatus(k, a.kernel).catch((e) => ({ state: "running" as const, raw: String(e?.message ?? e) }));
    if (st.state === "running" && age < ANIM_MAX_MS) throw new WaitForAnimation(`Still animating the ${theme.name} picture on Kaggle (${Math.round(age / 60000)} min so far).`);
    if (st.state === "running") { await save({ ...a, status: "failed", error: "took longer than 4 hours" }); await log("warn", "Kaggle animation took over 4 h — using the still picture"); return { art }; }
    try {
      const { clip, info } = await fetchAnimation(k, a.kernel, dir);
      const clipKey = await upload("media", `anim/${song.id}.mp4`, clip, "video/mp4");
      await save({ ...a, status: "done", clip_path: clipKey, seconds: info.seconds, gpu: info.gpu });
      await log("info", `Animated the ${theme.name} picture on Kaggle (${info.gpu}, ${Math.round((info.seconds ?? 0) / 60)} min)`);
      return { art, clip };
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 900);
      await save({ ...a, status: "failed", error: msg });
      await log("warn", "Kaggle animation failed — using the still picture", { error: msg });
      await notifyOnce("anim_failed", "Animation failed — video made with the still picture", msg.slice(0, 600), 24, "/logs");
      return { art };
    }
  }
  if (a.status === "done" && a.clip_path) {
    const clip = await download("media", a.clip_path, path.join(dir, "anim-clip.mp4")).catch(() => undefined);
    return { art, clip };
  }
  return { art };
}

/** Render a long mix, store previews, then send it to review or upload. */
async function runMixJob(job: Job, s: any, song: any, dir: string, t0: number) {
  const { manifest, theme } = await loadMix(song);
  const { data: recent } = await db().from("videos").select("style").order("created_at", { ascending: false }).limit(6);
  // AI pictures: every new one is saved under art/<style>/, and when the image AI can't make one (daily free limit,
  // outage) a saved picture of the same style is reused, so a mix never falls back to plain backgrounds
  const art = await artRoute();
  const artDir = `art/${theme.id}`;
  const { data: saved } = await db().storage.from("media").list(artDir, { limit: 200, sortBy: { column: "name", order: "asc" } });
  const savedArt = (saved ?? []).filter((f) => /\.(jpg|png)$/.test(f.name)).map((f) => `${artDir}/${f.name}`);
  const usedArt = new Set<string>();
  const aiImage = async (prompt: string) => {
    let err: unknown = new Error("no image AI key");
    if (art) {
      try {
        const bytes = await generateImage(art.provider, art.key, art.model, prompt);
        await upload("media", `${artDir}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`, bytes, "image/jpeg").catch(() => {});
        return bytes;
      } catch (e) { err = e; }
    }
    const left = savedArt.filter((k) => !usedArt.has(k));
    if (!left.length) {
      // last resort: the starter picture that ships with the worker (music/art/<style>.jpg), once per mix
      const starter = path.resolve(config.fontsDir, "..", "music", "art", `${theme.id}.jpg`);
      if (!usedArt.has(starter) && await fs.stat(starter).then(() => true, () => false)) { usedArt.add(starter); return fs.readFile(starter); }
      throw err;
    }
    const pickKey = left[Math.floor(Math.random() * left.length)];
    usedArt.add(pickKey);
    await log("info", `Image AI unavailable (${String((err as any)?.message ?? err).slice(0, 120)}) — reusing a saved ${theme.name} picture`);
    return fs.readFile(await download("media", pickKey, path.join(dir, `saved-art-${usedArt.size}${path.extname(pickKey)}`)));
  };
  // keep the newest 40 pictures per style
  if (savedArt.length > 40) await db().storage.from("media").remove(savedArt.slice(0, savedArt.length - 40)).catch(() => {});
  const { data: libRows } = await db().from("backgrounds").select("id, path, mood, last_used_at").eq("enabled", true).in("mood", [theme.mood, "any"])
    .order("last_used_at", { ascending: true, nullsFirst: true }).limit(5);
  const libraryPhoto = libRows?.length ? async () => {
    const row = libRows[Math.floor(Math.random() * libRows.length)];
    const file = await download("media", row.path, path.join(dir, "library-bg" + path.extname(row.path)));
    await db().from("backgrounds").update({ last_used_at: new Date().toISOString() }).eq("id", row.id);
    return file;
  } : null;
  const anim = await prepareAnimation(song, theme, aiImage, dir);
  const meta = mixMetadata(manifest, theme, s.channel_name, song.title);
  const result = await produceMix({
    jobDir: dir, manifest, theme, quality: s.quality as Quality, styleOptions: s.style_options as StyleOptions,
    recentStyles: (recent ?? []).map((r: any) => r.style), brand: { primary: s.brand_primary, accent: s.brand_accent, watermark: s.watermark_text },
    channel: s.channel_name, title: song.title, aiImage, libraryPhoto, art: anim.art, anim: anim.clip,
    onStage: (stage, progress) => setJob(job.id, { status: stage, progress }), log: (m, d) => log("warn", m, d),
  });
  const { data: video, error: vErr } = await db().from("videos").insert({
    song_id: song.id, job_id: job.id, title: meta.title, description: meta.description, tags: meta.tags,
    local_path: result.outPath, quality: s.quality, style: result.style, duration: result.audioDuration,
    qc_report: result.qc, status: "awaiting_review", publish_at: job.publish_at,
  }).select().single();
  if (vErr) throw vErr;
  const previewFile = path.join(dir, "preview.mp4");
  await makePreview(result.outPath, previewFile, result.audioDuration);
  const previewKey = await upload("media", `previews/${video.id}.mp4`, previewFile, "video/mp4");
  const thumbKey = await upload("media", `thumbnails/${video.id}.jpg`, result.thumbPath, "image/jpeg");
  await db().from("videos").update({ preview_path: previewKey, thumbnail_path: thumbKey }).eq("id", video.id);
  await setJob(job.id, { video_id: video.id });
  if (job.kind === "rerender" && job.video_id) await db().from("videos").update({ status: "rejected", local_path: null }).eq("id", job.video_id);
  await log("info", `Rendered mix "${song.title}" (${Math.round(result.audioDuration / 60)} min) in ${Math.round((Date.now() - t0) / 60000)} min`);
  const reviewForced = s.review_until && new Date(s.review_until) > new Date();
  if (job.force_review || s.review_mode === "review" || reviewForced) {
    await setJob(job.id, { status: "awaiting_review", progress: 95 });
    await notify("review", "New mix ready for review", `"${meta.title}" is waiting for your approval (the preview shows the first 3 minutes).`, "/videos");
  } else {
    await db().from("videos").update({ status: "approved" }).eq("id", video.id);
    await setJob(job.id, { status: "uploading", progress: 95 });
    await uploadApproved(video.id, job.id);
  }
}

/**
 * Re-render an approved video whose file is gone (worker disk was reset).
 * Uses the saved style seed, so scene, palette, fonts and animation come out the same.
 */
async function rebuildVideoFile(v: any, s: any): Promise<string> {
  const song = v.songs;
  if (!song?.audio_path) throw new Error("Rendered file is missing and the song audio is gone — click Re-render.");
  await log("info", `Video file for "${v.title}" is missing on this worker (disk reset) — rebuilding it before upload`);
  await db().from("videos").update({ status: "uploading", error: null }).eq("id", v.id);
  const dir = await ensureDir(jobPath(v.job_id ?? v.id));
  if (isMix(song)) {
    const { manifest, theme } = await loadMix(song);
    const r = await produceMix({
      jobDir: dir, manifest, theme, quality: (v.quality ?? s.quality) as Quality, styleOptions: s.style_options as StyleOptions, recentStyles: [],
      seed: typeof v.style?.seed === "number" ? v.style.seed : undefined, brand: { primary: s.brand_primary, accent: s.brand_accent, watermark: s.watermark_text },
      channel: s.channel_name, title: song.title, aiImage: null, libraryPhoto: null, log: (m, d) => log("warn", m, d),
      art: song.anim?.art_path ? await download("media", song.anim.art_path, path.join(dir, "anim-art.jpg")).catch(() => undefined) : undefined,
      anim: song.anim?.clip_path ? await download("media", song.anim.clip_path, path.join(dir, "anim-clip.mp4")).catch(() => undefined) : undefined,
    });
    await db().from("videos").update({ local_path: r.outPath }).eq("id", v.id);
    return r.outPath;
  }
  const audioPath = await download("audio", song.audio_path, path.join(dir, "audio" + path.extname(song.audio_path || ".mp3")));
  let introPath: string | undefined;
  if (s.intro_path) {
    try { introPath = await download("intro", s.intro_path, path.join(dir, "intro" + path.extname(s.intro_path))); } catch { /* render without intro */ }
  }
  const instrumental = !hasLyrics(song);
  const st = v.style ?? {};
  const result = await produce({
    jobDir: dir, song, audioPath, introPath, quality: (v.quality ?? s.quality) as Quality, mood: (st.mood ?? "calm") as Mood,
    styleOptions: s.style_options as StyleOptions, recentStyles: [], seed: typeof st.seed === "number" ? st.seed : undefined,
    brand: { primary: s.brand_primary, accent: s.brand_accent, watermark: s.watermark_text },
    hook: "", aiImage: null, libraryPhoto: null,
    instrumental: instrumental ? { title: song.title, subtitle: song.genre ? `${GENRE_LABEL(song.genre)} · Original Music` : "Original Music", artist: s.channel_name } : undefined,
    onStage: async () => {}, log: (m, d) => log("warn", m, d),
  });
  await db().from("videos").update({ local_path: result.outPath }).eq("id", v.id);
  return result.outPath;
}

export async function uploadApproved(videoId: string, jobId?: string) {
  const s = await settings();
  const { data: v } = await db().from("videos").select("*, songs(*)").eq("id", videoId).single();
  if (!v) return;
  try {
    // Free hosts (e.g. Hugging Face Spaces) wipe the disk on restart: rebuild the approved video from its saved style.
    const present = v.local_path ? await fs.access(v.local_path).then(() => true).catch(() => false) : false;
    if (!present) v.local_path = await rebuildVideoFile(v, s);
    const today = new Date().toISOString().slice(0, 10);
    if (v.songs?.license_expiry && v.songs.license_expiry <= today) throw new Error("License expired before upload — not uploading.");
    await db().from("videos").update({ status: "uploading", error: null }).eq("id", videoId);
    const thumbFile = path.join(path.dirname(v.local_path), "thumbnail.jpg");
    const hasThumb = await fs.access(thumbFile).then(() => true).catch(() => false);
    let last = 0;
    const res = await uploadVideo({
      file: v.local_path, thumbnail: hasThumb ? thumbFile : undefined, title: v.title, description: v.description, tags: v.tags,
      privacyStatus: s.privacy_status, categoryId: s.category_id || "10", publishAt: v.publish_at,
      ...(v.songs?.source === "ai" ? { language: "en", audioLanguage: "zxx" } : {}), syntheticMedia: v.songs?.source === "ai" && !String(v.songs?.ai_model ?? "").startsWith("nightwave-composer"),
      onProgress: (f) => { const p = Math.round(f * 100); if (p >= last + 10) { last = p; void log("debug", `Uploading "${v.title}" ${p}%`); } },
    });
    await db().from("videos").update({ status: "uploaded", youtube_video_id: res.id, youtube_url: res.url, uploaded_at: new Date().toISOString(), claim_status: "unknown" }).eq("id", videoId);
    await db().from("songs").update({ status: "uploaded", uploaded_at: new Date().toISOString() }).eq("id", v.song_id);
    if (isMix(v.songs)) {
      try { await addToStylePlaylist(res.id, (await loadMix(v.songs)).manifest.theme); } catch { /* playlist is optional */ }
      await freeMixStorage(v.song_id);
    }
    const jid = jobId ?? v.job_id;
    if (jid) await setJob(jid, { status: "done", progress: 100, finished_at: new Date().toISOString() });
    await log("info", `Uploaded "${v.title}" → ${res.url}`);
    await notify("info", "Video uploaded", `"${v.title}" is on YouTube: ${res.url}${v.monetization_note ? `\n⚠️ ${v.monetization_note}` : ""}`, "/videos");
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    await db().from("videos").update({ status: "failed", error: msg }).eq("id", videoId);
    const jid = jobId ?? v.job_id;
    if (jid) await setJob(jid, { status: "failed", error: msg, finished_at: new Date().toISOString() });
    await log("error", `Upload failed for "${v.title}": ${msg}`);
    await notify("video_failed", "Upload failed", `"${v.title}": ${msg}`, "/videos");
  }
}

/** Create the daily job when it's time (render starts `render_lead_minutes` before the upload time). */
export async function schedulerTick() {
  const s = await settings();
  if (!s.system_running) return;
  let next = s.next_run_at ? new Date(s.next_run_at) : null;
  if (!next) {
    next = nextRunAt(s.upload_time, new Date(), s.uploads_per_day ?? 1);
    await db().from("settings").update({ next_run_at: next.toISOString() }).eq("id", 1);
  }
  const lead = (s.render_lead_minutes ?? 120) * 60_000;
  if (Date.now() < next.getTime() - lead) return;
  const { count } = await db().from("jobs").select("id", { count: "exact", head: true }).eq("kind", "daily").in("status", ["queued", "choosing", "background", "rendering", "checking", "uploading"]);
  if ((count ?? 0) > 0) return;
  await db().from("jobs").insert({ kind: "daily", publish_at: next.toISOString() });
  // if we were offline for a long time, jump to the next future slot instead of catching up many days
  const following = nextRunAt(s.upload_time, new Date(Math.max(Date.now(), next.getTime()) + 60_000), s.uploads_per_day ?? 1);
  await db().from("settings").update({ next_run_at: following.toISOString() }).eq("id", 1);
  await log("info", `Daily job queued (publish ${next.toISOString()}); next run ${following.toISOString()}`);
}

/** Videos the owner approved on the website → upload. */
export async function approvedTick() {
  const { data } = await db().from("videos").select("id, job_id").eq("status", "approved").order("created_at").limit(1);
  for (const v of data ?? []) {
    if (v.job_id) await setJob(v.job_id, { status: "uploading", progress: 96 });
    await uploadApproved(v.id, v.job_id ?? undefined);
  }
}

/** Once a day: check uploaded videos for blocks / rejections / removals. */
export async function claimTick() {
  const s = await settings();
  if (s.last_claim_check_at && Date.now() - new Date(s.last_claim_check_at).getTime() < 24 * 3600_000) return;
  await db().from("settings").update({ last_claim_check_at: new Date().toISOString() }).eq("id", 1);
  const since = new Date(Date.now() - 120 * 24 * 3600_000).toISOString();
  const { data: vids } = await db().from("videos").select("id, title, youtube_video_id, claim_status").eq("status", "uploaded").gte("uploaded_at", since);
  const list = (vids ?? []).filter((v: any) => v.youtube_video_id);
  if (!list.length) return;
  try {
    const res = await checkVideos(list.map((v: any) => v.youtube_video_id));
    for (const v of list) {
      const r = res[v.youtube_video_id];
      if (!r) continue;
      await db().from("videos").update({ claim_status: r.status, claim_details: r.details, last_claim_check: new Date().toISOString() }).eq("id", v.id);
      if (r.status !== "ok" && v.claim_status !== r.status) {
        await notify("claim", `Copyright / status issue: ${v.title}`, `YouTube reports "${r.status}" for this video. Details: ${JSON.stringify(r.details)}. Check YouTube Studio → Content → Copyright.`, "/videos");
      }
    }
    await log("info", `Checked ${list.length} uploaded video(s) for claims/blocks`);
  } catch (e) {
    await log("error", "Claim check failed", { error: String(e) });
  }
}

/** After a mix is on YouTube its separate tracks are no longer needed: free the storage (Supabase free plan = 1 GB). */
async function freeMixStorage(songId: string) {
  const { data } = await db().from("tracks").select("id, path").eq("song_id", songId);
  const paths = (data ?? []).map((t: any) => t.path);
  for (let i = 0; i < paths.length; i += 100) await db().storage.from("audio").remove(paths.slice(i, i + 100));
  if (paths.length) await log("debug", `Freed storage: removed ${paths.length} track file(s) of an uploaded mix`);
  await db().storage.from("media").remove([`anim/${songId}.jpg`, `anim/${songId}.mp4`]).catch(() => {});
}

/** Delete old local render folders of finished/rejected jobs (keeps the disk from filling up). */
export async function cleanupTick() {
  const { data } = await db().from("videos").select("job_id, status, local_path, created_at").in("status", ["uploaded", "rejected"]).not("local_path", "is", null);
  for (const v of data ?? []) {
    if (Date.now() - new Date(v.created_at).getTime() < 2 * 24 * 3600_000) continue;
    if (v.job_id) await fs.rm(jobPath(v.job_id), { recursive: true, force: true });
    await db().from("videos").update({ local_path: null }).eq("job_id", v.job_id);
  }
  // review previews of videos that are already on YouTube (or rejected) are not needed after a few days
  const old = new Date(Date.now() - 4 * 24 * 3600_000).toISOString();
  const { data: done } = await db().from("videos").select("id, preview_path").in("status", ["uploaded", "rejected"]).not("preview_path", "is", null).lt("created_at", old).limit(50);
  if (done?.length) {
    await db().storage.from("media").remove(done.map((v: any) => v.preview_path));
    await db().from("videos").update({ preview_path: null }).in("id", done.map((v: any) => v.id));
  }
}
