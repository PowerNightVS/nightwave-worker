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
import { fxAss, type Fx } from "./fx.js";
import { config } from "./config.js";
import { prepareBackground, RES, type Quality } from "./render.js";
import { chooseStyle, imagePrompt, type Mood, type StyleOptions, type VideoStyle } from "./style.js";
import type { QcReport } from "./qc.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const CROSSFADE = 4; // seconds of overlap between tracks

export interface Theme {
  id: string; name: string; emoji: string; tag: string; uses: string; mood: Mood;
  bpm: [number, number]; base: string; leads: string[]; textures: string[]; keys: string[]; words: string[];
  accent?: string; accent2?: string; art?: string; fx?: Fx[]; motion?: string;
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
/** the mix is waiting for its picture to be animated on Kaggle; the job is retried on the next run */
export class WaitForAnimation extends Error {}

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
  /** a ready-made picture (skips the image AI) and its image-to-video clip, if one was made */
  art?: string; anim?: string;
  seed?: number; /** song title, e.g. "Rainy Night Lofi Vol. 2" (shown as VOL 2 on the thumbnail) */ title?: string; onStage?: (stage: "background" | "rendering" | "checking", progress: number) => Promise<void> | void;
  log?: (msg: string, data?: unknown) => Promise<void> | void;
  /** tests only: read track bytes from somewhere other than Supabase storage */
  getFile?: (tr: MixTrack) => Promise<Buffer>;
}

/** Mix audio → background loop → full video by repeating the loop (no re-encode) → checks → thumbnail. */
/** prompt for one mix illustration (background + thumbnail); open space on the left keeps room for the title */
const VARIANTS = ["", ", a different view of the same place, closer and more intimate", ", a wider view of the same place showing more of the surroundings",
  ", the same place at a slightly different moment with different light"];
export const artPrompt = (t: Theme, variant = 0) =>
  `${t.art}${VARIANTS[variant % VARIANTS.length]}, wide cinematic 16:9 composition, main subject on the right side, calm open space on the left, masterpiece, highly detailed, beautiful soft lighting, studio ghibli inspired colours, no text, no letters, no watermark, no logo`;

const L = 120;               // seamless loop length (s)
const XF = 4;                // crossfade between scenes (s, a multiple of the 2 s keyframe interval)
const X264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "22", "-tune", "film", "-pix_fmt", "yuv420p", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-r", "30", "-an"];

/** crisp, slightly larger copy of an illustration for the drifting camera (no blur — the art is the show) */
async function prepareArt(photo: string, W: number, H: number, out: string) {
  const ss = H > 1080 ? 1.5 : 2, BW = Math.round((W * 1.12 * ss) / 2) * 2, BH = Math.round((H * 1.12 * ss) / 2) * 2;
  await ffmpeg(["-i", photo, "-vf", `scale=${BW}:${BH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${BW}:${BH},unsharp=5:5:0.5,eq=saturation=1.06,format=rgb24`, "-frames:v", "1", out]);
  return out;
}

export async function produceMix(inp: MixProduceInput) {
  const [W, H] = RES[inp.quality];
  await inp.onStage?.("background", 8);
  const audio = await buildMixAudio(inp.manifest, inp.jobDir, inp.getFile);
  const D = (await probe(audio)).duration;

  let style = chooseStyle(inp.theme.mood, inp.styleOptions, inp.recentStyles, { ai: !!inp.aiImage, library: !!inp.libraryPhoto }, inp.seed);
  // ---- picture: one AI illustration for the whole video, else library photo / generated scene ----
  const photos: string[] = [];
  if (inp.art) {
    style = { ...style, background: "ai_image" };
    photos.push(inp.art);
  } else if (inp.aiImage) {
    style = { ...style, background: "ai_image" };
    // one illustration for the whole video (Lofi Girl style); MIX_SCENES lets you go back to several scenes
    const want = Math.max(1, Math.min(4, Number(process.env.MIX_SCENES) || 1));
    for (let i = 0; i < want; i++) {
      try {
        const bytes = await inp.aiImage(inp.theme.art ? artPrompt(inp.theme, i) : `${imagePrompt(style)}, cozy ${inp.theme.name.toLowerCase()} atmosphere, lofi aesthetic`);
        if (bytes && bytes.length > 10_000) { const f = path.join(inp.jobDir, `ai-art-${i}.png`); await fs.writeFile(f, bytes); photos.push(f); }
      } catch (e) { await inp.log?.(`AI picture ${i + 1} failed`, { error: String(e).slice(0, 300) }); }
    }
    if (!photos.length) await inp.log?.("AI pictures failed — using generated scene art instead");
  } else if (style.background === "library" && inp.libraryPhoto) {
    const ph = await inp.libraryPhoto();
    if (ph) photos.push(ph);
  }
  if ((style.background === "ai_image" || style.background === "library") && !photos.length) style = { ...style, background: "scene" };
  const bgs = photos.length
    ? await Promise.all(photos.map((ph, i) => prepareArt(ph, W, H, path.join(inp.jobDir, `scene-${i}.png`))))
    : [await prepareBackground(style, W, H, inp.jobDir)];

  // ---- one seamless 120 s loop per scene: drifting camera + weather/light effects + label ----
  await inp.onStage?.("rendering", 20);
  const ss = H > 1080 ? 1.5 : 2, CW = Math.round(W * ss), CH = Math.round(H * ss);
  const label = path.join(inp.jobDir, "label.ass");
  await fs.writeFile(label, labelAss(W, H, L, style, inp.theme.name, `${inp.theme.tag} · ${inp.channel}`));
  const loops: string[] = [];
  if (inp.anim) {
    // ---- animated picture (image-to-video): make the clip a seamless short loop, repeat it for L seconds ----
    const T = (await probe(inp.anim)).duration;
    const c = Math.min(1, T / 4), lp = T - c;
    // short-loop length in frames must divide the 120 s loop exactly (3600 frames at 30 fps)
    const divisors = Array.from({ length: 3600 }, (_, i) => i + 1).filter((n) => 3600 % n === 0);
    const n = divisors.reduce((best, d) => Math.abs(L / d - lp) < Math.abs(L / best - lp) ? d : best, 1);
    const frames = 3600 / n, factor = (L / n) / lp;
    const short = path.join(inp.jobDir, "anim-loop.mp4");
    await ffmpeg(["-i", inp.anim, "-filter_complex",
      `[0:v]setpts=PTS-STARTPTS,split[a][b];[a]trim=start=${c.toFixed(3)},setpts=PTS-STARTPTS[p1];[b]trim=end=${c.toFixed(3)},setpts=PTS-STARTPTS[p2];` +
      `[p1][p2]xfade=transition=fade:duration=${c.toFixed(3)}:offset=${(lp - c).toFixed(3)},setpts=${factor.toFixed(5)}*PTS,fps=30,` +
      `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},unsharp=5:5:0.6,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},format=yuv420p[v]`,
      "-map", "[v]", ...X264, short]);
    const fxFile = path.join(inp.jobDir, "fx-0.ass");
    const soft = (inp.theme.fx ?? ["dust"]).filter((f) => f === "dust" || f === "stars");   // the clip already has the weather
    await fs.writeFile(fxFile, fxAss(soft.length ? soft : ["dust"], W, H, L, inp.theme.accent ?? "#FFD9A0", style.seed ?? 1));
    const loop = path.join(inp.jobDir, "loop-0.mp4");
    await ffmpeg(["-stream_loop", "-1", "-i", short, "-t", String(L), "-vf",
      `vignette=angle=PI/5,ass='${fpath(fxFile)}':fontsdir='${fpath(config.fontsDir)}',ass='${fpath(label)}':fontsdir='${fpath(config.fontsDir)}',format=yuv420p`,
      ...X264, loop], undefined, 3600_000);
    loops.push(loop);
  }
  for (let i = 0; i < (inp.anim ? 0 : bgs.length); i++) {
    const fxFile = path.join(inp.jobDir, `fx-${i}.ass`);
    await fs.writeFile(fxFile, fxAss(inp.theme.fx ?? ["dust"], W, H, L, inp.theme.accent ?? "#FFD9A0", (style.seed ?? 1) + i * 101));
    const loop = path.join(inp.jobDir, `loop-${i}.mp4`);
    // each scene drifts on its own path (phase shift) so cuts between scenes feel like a new camera move
    const ph = (i * 0.37).toFixed(2);
    await ffmpeg(["-loop", "1", "-framerate", "30", "-t", String(L), "-i", bgs[i], "-vf",
      `crop=${CW}:${CH}:x='(iw-ow)*(0.5+0.42*sin(2*PI*(t/${L}+${ph})))':y='(ih-oh)*(0.5+0.42*cos(2*PI*(t/${L}+${ph})))',scale=${W}:${H}:flags=bicubic,setsar=1,format=yuv420p,` +
      `vignette=angle=PI/5,eq=brightness='0.012*sin(2*PI*t/4)':eval=frame,ass='${fpath(fxFile)}':fontsdir='${fpath(config.fontsDir)}',ass='${fpath(label)}':fontsdir='${fpath(config.fontsDir)}',format=yuv420p`,
      ...X264, loop], undefined, 3600_000);
    loops.push(loop);
    await inp.onStage?.("rendering", 20 + Math.round((35 * (i + 1)) / bgs.length));
  }

  // ---- timeline: scene 1 loops, crossfade, scene 2 loops, ... (only the 4 s crossfades are re-encoded) ----
  const list: string[] = [];
  const per = Math.max(1, Math.round(D / bgs.length / L));
  for (let i = 0; i < loops.length; i++) {
    const last = i === loops.length - 1;
    const reps = last ? Math.ceil(D / L) + 1 : per;
    if (i === 0) for (let k = 0; k < reps; k++) list.push(loops[0]);
    else {
      const trans = path.join(inp.jobDir, `xfade-${i}.mp4`), tail = path.join(inp.jobDir, `tail-${i}.mp4`);
      await ffmpeg(["-t", String(XF), "-i", loops[i - 1], "-t", String(XF), "-i", loops[i], "-filter_complex",
        `[0:v][1:v]xfade=transition=fade:duration=${XF}:offset=0,format=yuv420p`, ...X264, trans]);
      await ffmpeg(["-ss", String(XF), "-i", loops[i], "-c", "copy", "-an", tail]);
      list.push(trans, tail);
      for (let k = 1; k < reps; k++) list.push(loops[i]);
    }
  }
  const listFile = path.join(inp.jobDir, "timeline.txt");
  await fs.writeFile(listFile, list.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n");

  await inp.onStage?.("rendering", 60);
  const outPath = path.join(inp.jobDir, "video-mix.mp4");
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", listFile, "-i", audio, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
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
  await makeMixThumbnail(photos[0] ?? bgs[0], inp.theme, `${hrs} MIX${vol ? ` · VOL ${vol}` : ""}`, inp.jobDir, thumbPath, style.seed);
  for (const f of list) await fs.rm(f, { force: true }).catch(() => {});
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
