/**
 * Long study-mix videos from the ACE-Step track pool (filled by music/factory.py on GitHub Actions).
 * One mix = one style: tracks are joined with smooth crossfades, the video is a seamless slowly
 * drifting background loop (rendered once, then repeated without re-encoding), with a tracklist.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";
import { ffmpeg, probe } from "./ffmpeg.js";
import { makeMixThumbnail } from "./thumb.js";
import { config } from "./config.js";
import { prepareBackground, RES, type Quality } from "./render.js";
import { chooseStyle, imagePrompt, type Mood, type StyleOptions, type VideoStyle } from "./style.js";
import type { QcReport } from "./qc.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const CROSSFADE = 4; // seconds of overlap between tracks

export interface Theme {
  id: string; name: string; emoji: string; tag: string; uses: string; mood: Mood;
  bpm: [number, number]; base: string; leads: string[]; textures: string[]; keys: string[]; words: string[];
  accent?: string; accent2?: string; art?: string;
}
let _themes: Theme[] | null = null;
export async function themes(): Promise<Theme[]> {
  if (!_themes) _themes = JSON.parse(await fs.readFile(path.resolve(here, "../music/themes.json"), "utf8")).themes;
  return _themes!;
}
export async function themeById(id: string) { return (await themes()).find((t) => t.id === id); }

export interface MixTrack { id: string; path: string; seconds: number; title: string; bpm: number | null; keyscale: string | null; caption: string; seed: number | null }
export interface MixManifest { kind: "mix"; theme: string; crossfade: number; tracks: MixTrack[] }

/** Thrown when the pool does not have enough music yet; the job stays queued and is retried next run. */
export class WaitForMusic extends Error {}

function shuffle<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Pick the tracks for the next mix (oldest complete style first) and reserve them. */
export async function reserveMix(mixMinutes: number, test: boolean): Promise<{ theme: Theme; tracks: MixTrack[] }> {
  const { data, error } = await db().from("tracks").select("*").eq("status", "ready").order("created_at", { ascending: true }).limit(2000);
  if (error) throw error;
  const rows = data ?? [];
  const need = test ? 1 : mixMinutes * 60;
  const byTheme = new Map<string, any[]>();
  for (const r of rows) byTheme.set(r.theme, [...(byTheme.get(r.theme) ?? []), r]);
  const all = await themes();
  let pick: { theme: Theme; rows: any[] } | null = null;
  for (const [id, list] of byTheme) {
    const theme = all.find((t) => t.id === id);
    const total = list.reduce((s, r) => s + r.seconds - CROSSFADE, 0);
    if (theme && total >= need * 0.97) { pick = { theme, rows: list }; break; } // map keeps oldest-first order
  }
  if (!pick) {
    const best = [...byTheme.entries()].map(([id, l]) => ({ id, s: l.reduce((a, r) => a + r.seconds, 0) })).sort((a, b) => b.s - a.s)[0];
    const name = best ? (all.find((t) => t.id === best.id)?.name ?? best.id) : "";
    throw new WaitForMusic(best
      ? `Waiting for the music factory: "${name}" has ${Math.round(best.s / 60)} of ${Math.round(need / 60)} minutes ready.`
      : "Waiting for the music factory: no tracks are ready yet (it runs once a day on GitHub).");
  }
  // take tracks until the mix is long enough (tests: 2 tracks), then shuffle the order
  const chosen: any[] = [];
  let total = 0;
  for (const r of pick.rows) {
    chosen.push(r); total += r.seconds - CROSSFADE;
    if (test ? chosen.length >= 2 : total >= need) break;
  }
  const ids = chosen.map((r) => r.id);
  const { error: rErr } = await db().from("tracks").update({ status: "reserved" }).in("id", ids).eq("status", "ready");
  if (rErr) throw rErr;
  const words = shuffle([...pick.theme.words]);
  const tracks = shuffle(chosen).map((r, i) => ({
    id: r.id, path: r.path, seconds: r.seconds, bpm: r.bpm, keyscale: r.keyscale, caption: r.caption, seed: r.seed,
    title: words[i % words.length] + (i >= words.length ? ` ${Math.floor(i / words.length) + 1}` : ""),
  }));
  return { theme: pick.theme, tracks };
}

export async function releaseTracks(ids: string[]) {
  if (ids.length) await db().from("tracks").update({ status: "ready", song_id: null }).in("id", ids).eq("status", "reserved");
}

/** Start time of each track inside the mix (seconds). */
export function trackStarts(m: MixManifest) {
  const starts: number[] = [];
  let t = 0;
  for (const tr of m.tracks) { starts.push(t); t += tr.seconds - m.crossfade; }
  return starts;
}
export const mixDuration = (m: MixManifest) => m.tracks.reduce((s, t) => s + t.seconds, 0) - m.crossfade * (m.tracks.length - 1);

export function stamp(sec: number, long: boolean) {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return long ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}

/** Download the tracks and join them with equal-power crossfades into one FLAC file. */
export async function buildMixAudio(m: MixManifest, dir: string, getFile?: (tr: MixTrack) => Promise<Buffer>): Promise<string> {
  const files: string[] = [];
  for (const [i, tr] of m.tracks.entries()) {
    let bytes: Buffer;
    if (getFile) bytes = await getFile(tr);
    else {
      const { data, error } = await db().storage.from("audio").download(tr.path);
      if (error || !data) throw new Error(`Track ${tr.title} is missing from storage (${tr.path}): ${error?.message}`);
      bytes = Buffer.from(await data.arrayBuffer());
    }
    const f = path.join(dir, `track-${String(i).padStart(2, "0")}.mp3`);
    await fs.writeFile(f, bytes);
    files.push(f);
  }
  const out = path.join(dir, "mix.flac");
  if (files.length === 1) {
    await ffmpeg(["-i", files[0], "-ar", "48000", "-ac", "2", out]);
    return out;
  }
  const chain: string[] = [];
  let prev = "0:a";
  for (let i = 1; i < files.length; i++) {
    const outLabel = i === files.length - 1 ? "mix" : `x${i}`;
    chain.push(`[${prev}][${i}:a]acrossfade=d=${m.crossfade}:c1=qsin:c2=qsin[${outLabel}]`);
    prev = outLabel;
  }
  chain.push(`[mix]aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo[out]`);
  await ffmpeg([...files.flatMap((f) => ["-i", f]), "-filter_complex", chain.join(";"), "-map", "[out]", out]);
  return out;
}

const fpath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
const assEsc = (s: string) => s.replace(/[{}\\]/g, "");
function assColor(hex: string, alpha = 0) {
  const h = hex.replace("#", "");
  return `&H${alpha.toString(16).padStart(2, "0").toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}

/** A small, calm on-screen label (style name + channel) shown for the whole loop. */
function labelAss(W: number, H: number, L: number, st: VideoStyle, title: string, sub: string) {
  const sc = H / 1080;
  const end = `0:${String(Math.floor(L / 60)).padStart(2, "0")}:${String(Math.floor(L % 60)).padStart(2, "0")}.00`;
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: T,Lyrics Poppins,${Math.round(46 * sc)},${assColor("FFFFFF", 0x10)},&H00000000,${assColor("000000", 0x80)},&H00000000,1,0,0,0,100,100,${(3 * sc).toFixed(1)},0,1,${(1.2 * sc).toFixed(1)},${(2 * sc).toFixed(1)},1,${Math.round(80 * sc)},40,${Math.round(118 * sc)},1
Style: S,Lyrics Poppins,${Math.round(28 * sc)},${assColor(st.palette.highlight.replace("#", ""), 0x20)},&H00000000,${assColor("000000", 0x80)},&H00000000,0,0,0,0,100,100,${(5 * sc).toFixed(1)},0,1,${(1 * sc).toFixed(1)},${(1.5 * sc).toFixed(1)},1,${Math.round(82 * sc)},40,${Math.round(76 * sc)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${end},T,,0,0,0,,${assEsc(title.toUpperCase())}
Dialogue: 0,0:00:00.00,${end},S,,0,0,0,,${assEsc(sub.toUpperCase())}
`;
}

export interface MixProduceInput {
  jobDir: string; manifest: MixManifest; theme: Theme; quality: Quality; styleOptions: StyleOptions;
  recentStyles: Partial<VideoStyle>[]; brand: { primary: string; accent: string; watermark: string }; channel: string;
  aiImage?: ((prompt: string) => Promise<Buffer | null>) | null; libraryPhoto?: (() => Promise<string | null>) | null;
  seed?: number; /** song title, e.g. "Rainy Night Lofi Vol. 2" (shown as VOL 2 on the thumbnail) */ title?: string; onStage?: (stage: "background" | "rendering" | "checking", progress: number) => Promise<void> | void;
  log?: (msg: string, data?: unknown) => Promise<void> | void;
  /** tests only: read track bytes from somewhere other than Supabase storage */
  getFile?: (tr: MixTrack) => Promise<Buffer>;
}

/** Mix audio → background loop → full video by repeating the loop (no re-encode) → checks → thumbnail. */
/** prompt for a mix illustration (background + thumbnail); open space on the left keeps room for the title */
export const artPrompt = (t: Theme) =>
  `${t.art}, wide cinematic 16:9 composition, main subject on the right side, calm open space on the left, masterpiece, highly detailed, beautiful soft lighting, studio ghibli inspired colours, no text, no letters, no watermark, no logo`;

export async function produceMix(inp: MixProduceInput) {
  const [W, H] = RES[inp.quality];
  await inp.onStage?.("background", 8);
  const audio = await buildMixAudio(inp.manifest, inp.jobDir, inp.getFile);
  const D = (await probe(audio)).duration;

  let style = chooseStyle(inp.theme.mood, inp.styleOptions, inp.recentStyles, { ai: !!inp.aiImage, library: !!inp.libraryPhoto }, inp.seed);
  let photo: string | undefined;
  // with an image AI configured, every mix gets its own illustration (also used for the thumbnail)
  if (inp.aiImage) style = { ...style, background: "ai_image" };
  if (style.background === "ai_image" && inp.aiImage) {
    try {
      const bytes = await inp.aiImage(inp.theme.art ? artPrompt(inp.theme) : `${imagePrompt(style)}, cozy ${inp.theme.name.toLowerCase()} atmosphere, lofi aesthetic`);
      if (bytes && bytes.length > 10_000) { photo = path.join(inp.jobDir, "ai-bg.png"); await fs.writeFile(photo, bytes); }
    } catch (e) { await inp.log?.("AI background failed — using generated scene art instead", { error: String(e) }); }
  } else if (style.background === "library" && inp.libraryPhoto) {
    photo = (await inp.libraryPhoto()) ?? undefined;
  }
  if ((style.background === "ai_image" || style.background === "library") && !photo) style = { ...style, background: "scene" };
  const bg = await prepareBackground(style, W, H, inp.jobDir, photo);

  // ---- seamless loop: the crop window travels a closed ellipse over L seconds, film grain is random per frame ----
  await inp.onStage?.("rendering", 20);
  const L = 120;
  const ss = H > 1080 ? 1.5 : 2, CW = Math.round(W * ss), CH = Math.round(H * ss);
  const label = path.join(inp.jobDir, "label.ass");
  await fs.writeFile(label, labelAss(W, H, L, style, inp.theme.name, `${inp.theme.tag} · ${inp.channel}`));
  const loop = path.join(inp.jobDir, "loop.mp4");
  await ffmpeg(["-loop", "1", "-framerate", "30", "-t", String(L), "-i", bg, "-vf",
    `crop=${CW}:${CH}:x='(iw-ow)*(0.5+0.42*sin(2*PI*t/${L}))':y='(ih-oh)*(0.5+0.42*cos(2*PI*t/${L}))',scale=${W}:${H}:flags=bicubic,setsar=1,` +
    `vignette=angle=PI/5,eq=brightness='0.012*sin(2*PI*t/4)':eval=frame,ass='${fpath(label)}':fontsdir='${fpath(config.fontsDir)}',format=yuv420p`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-tune", "film", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-r", "30", "-an", loop]);

  await inp.onStage?.("rendering", 60);
  const outPath = path.join(inp.jobDir, "video-mix.mp4");
  await ffmpeg(["-stream_loop", "-1", "-i", loop, "-i", audio, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
    "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-t", D.toFixed(2), "-movflags", "+faststart", outPath],
    undefined, 4 * 3600_000);

  // ---- checks: length, picture, sound ----
  await inp.onStage?.("checking", 85);
  const p = await probe(outPath);
  const checks = [
    { name: "length", ok: Math.abs(p.duration - D) < 3, detail: `${p.duration.toFixed(1)}s of ${D.toFixed(1)}s` },
    { name: "resolution", ok: p.width === W && p.height === H, detail: `${p.width}x${p.height}` },
    { name: "audio", ok: p.hasAudio, detail: p.hasAudio ? "present" : "missing" },
  ];
  const qc: QcReport = { ok: checks.every((c) => c.ok), checks: checks.map((c) => ({ ...c, fixable: "none" as const })), measured: { duration: p.duration, tracks: inp.manifest.tracks.length } };
  if (!qc.ok) throw Object.assign(new Error(`Mix check failed — ${checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join("; ")}`), { qc });

  const hrs = D >= 3300 ? `${Math.round(D / 3600)} HOUR` : `${Math.round(D / 60)} MIN`;
  const vol = inp.title?.match(/Vol\. (\d+)/)?.[1];
  const thumbPath = path.join(inp.jobDir, "thumbnail.jpg");
  await makeMixThumbnail(photo ?? bg, inp.theme, `${hrs} MIX${vol ? ` · VOL ${vol}` : ""}`, inp.jobDir, thumbPath, style.seed);
  await fs.rm(loop, { force: true });
  return { outPath, thumbPath, style, qc, introDuration: 0, audioDuration: D, attempts: 1 };
}

/** YouTube title, description (with tracklist + timestamps) and tags for a mix. */
export function mixMetadata(m: MixManifest, theme: Theme, channel: string, songTitle: string) {
  const D = mixDuration(m), long = D >= 3600;
  const title = `${songTitle} ${theme.emoji} [${theme.tag}]`.slice(0, 100);
  const starts = trackStarts(m);
  const list = m.tracks.map((t, i) => `${stamp(starts[i], long)} ${t.title}`);
  const mins = Math.round(D / 60);
  const description = [
    `${theme.emoji} ${theme.name} — ${mins} minutes of original ${theme.tag}. Made for: ${theme.uses.replaceAll(" / ", " · ")}.`,
    "Put on your headphones, get comfy and let the music carry you. 🎧",
    "",
    "🎵 Tracklist",
    ...list,
    "",
    `🎧 All music is original, made for ${channel}.`,
    "🤖 Created with AI music generation (ACE-Step 1.5) and mixed, mastered and curated by NightWave.",
    "",
    "🔔 Subscribe for a new mix every day.",
    "",
    [`#${theme.tag.replace(/\s+/g, "")}`, "#lofi", "#studymusic", "#chillbeats", "#relaxingmusic", "#AIMusic"].join(" "),
  ].join("\n").slice(0, 4900);
  const tags = [theme.name, theme.tag, "lofi", "lofi hip hop", "study music", "chill beats", "relaxing music", "focus music", "beats to study to",
    "lofi mix", `${theme.tag} mix`, ...theme.uses.split(" / ").map((u) => `music to ${u}`), "background music", "instrumental"];
  const fit: string[] = [];
  let len = 0;
  for (const t of [...new Set(tags)]) { if (len + t.length + 1 > 480) break; fit.push(t); len += t.length + 1; }
  return { title, description, tags: fit, hook: "" };
}
