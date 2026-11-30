import fs from "node:fs/promises";
import path from "node:path";
import { buildLyricsAss, buildMusicAss, buildParticlesAss, buildThumbAss, sinhalaSpacingViolations } from "./ass.js";
import { parseLrc, sinhalaCheck, syncCheck, toLines } from "./lyrics.js";
import { probe } from "./ffmpeg.js";
import { qualityCheck, type QcReport } from "./qc.js";
import { ensureDir, makeThumbnail, prepareBackground, renderVideo, RES, type Quality } from "./render.js";
import { chooseStyle, imagePrompt, type Mood, type StyleOptions, type VideoStyle } from "./style.js";

export interface ProduceInput {
  jobDir: string;
  song: { title: string; singer: string; lyricist: string; composer: string; label_owner: string; required_credit: string; lyrics_lrc: string };
  audioPath: string;
  introPath?: string;
  quality: Quality;
  mood: Mood;
  styleOptions: StyleOptions;
  recentStyles: Partial<VideoStyle>[];
  brand: { primary: string; accent: string; watermark: string };
  hook?: string;
  /** returns image bytes, or null if no AI image provider is configured */
  aiImage?: ((prompt: string) => Promise<Buffer | null>) | null;
  /** returns a local path to one of your uploaded background photos (matching the mood), or null */
  libraryPhoto?: (() => Promise<string | null>) | null;
  seed?: number;
  /** no lyrics: title card + spectrum visualizer (original / instrumental music) */
  instrumental?: { title: string; subtitle: string; artist: string };
  onStage?: (stage: "background" | "rendering" | "checking", progress: number) => Promise<void> | void;
  log?: (msg: string, data?: unknown) => Promise<void> | void;
}

export interface ProduceResult {
  outPath: string; thumbPath: string; bgPrepared: string; style: VideoStyle; qc: QcReport; introDuration: number; audioDuration: number; attempts: number;
}

/** Background → render → quality check. On a fixable failure, adjust and render again (max 2 attempts). */
export async function produce(inp: ProduceInput): Promise<ProduceResult> {
  await ensureDir(inp.jobDir);
  const audioInfo = await probe(inp.audioPath);
  if (!audioInfo.hasAudio) throw new Error("Audio file has no audio stream");
  const D = audioInfo.duration;
  const timed = inp.instrumental ? [] : parseLrc(inp.song.lyrics_lrc);
  const syncProblems = inp.instrumental ? [] : syncCheck(timed, D);
  const lines = toLines(timed, D);
  const sinhalaProblems = inp.instrumental ? [] : sinhalaCheck(lines.map((l) => l.text)).problems;
  if (syncProblems.length || sinhalaProblems.length) {
    throw new Error(`Lyrics problem: ${[...syncProblems, ...sinhalaProblems].join(" ")}`);
  }

  let style = chooseStyle(inp.mood, inp.styleOptions, inp.recentStyles, { ai: !!inp.aiImage, library: !!inp.libraryPhoto }, inp.seed);
  let lastQc: QcReport | null = null;
  const [W, H] = RES[inp.quality];

  for (let attempt = 1; attempt <= 2; attempt++) {
    // ---------- background ----------
    await inp.onStage?.("background", 10);
    let photo: string | undefined;
    if (style.background === "ai_image" && inp.aiImage) {
      try {
        const bytes = await inp.aiImage(imagePrompt(style));
        if (bytes && bytes.length > 10_000) { photo = path.join(inp.jobDir, "ai-bg.png"); await fs.writeFile(photo, bytes); }
      } catch (e) { await inp.log?.("AI background failed — using generated scene art instead", { error: String(e) }); }
    } else if (style.background === "library" && inp.libraryPhoto) {
      photo = (await inp.libraryPhoto()) ?? undefined;
    }
    if ((style.background === "ai_image" || style.background === "library") && !photo) style = { ...style, background: "scene" };
    const bgPrepared = await prepareBackground(style, W, H, inp.jobDir, photo);

    const lyricsAssPath = path.join(inp.jobDir, `lyrics-${attempt}.ass`);
    const particlesAssPath = path.join(inp.jobDir, `particles-${attempt}.ass`);
    const endScreen = (inp.styleOptions as { end_screen?: boolean }).end_screen !== false;
    const spectrum = inp.instrumental ? { y: H * 0.36, w: W * 0.56, h: H * 0.34, startAt: Math.min(8, D * 0.3) + 0.3, endAt: endScreen ? Math.max(D - 20, D * 0.75) : undefined } : undefined;
    const { ass, report } = inp.instrumental
      ? buildMusicAss({ W, H, duration: D, style, track: inp.instrumental, brand: inp.brand, vizY: spectrum!.y, vizH: spectrum!.h, endScreen })
      : buildLyricsAss({ W, H, lines, style, duration: D, song: inp.song, brand: inp.brand, infoCard: inp.styleOptions.info_card !== false, endScreen });
    const spacingBad = sinhalaSpacingViolations(ass);
    if (spacingBad.length) report.missing.push(...spacingBad.map((t) => `letter-spacing on "${t}"`));
    await fs.writeFile(lyricsAssPath, ass);
    await fs.writeFile(particlesAssPath, buildParticlesAss(W, H, D, style));

    // ---------- render ----------
    const outPath = path.join(inp.jobDir, `video-${attempt}.mp4`);
    await inp.onStage?.("rendering", 20);
    let lastPct = 0;
    const r = await renderVideo({
      jobDir: inp.jobDir, quality: inp.quality, style, audioPath: inp.audioPath, audioDuration: D,
      lyricsAssPath, particlesAssPath, bgPrepared, introPath: inp.introPath, outPath, spectrum,
      onProgress: (f) => {
        const pct = 20 + Math.round(f * 60);
        if (pct >= lastPct + 5) { lastPct = pct; void inp.onStage?.("rendering", pct); }
      },
    });

    // ---------- quality check ----------
    await inp.onStage?.("checking", 85);
    const qc = await qualityCheck({ file: outPath, quality: inp.quality, audioDuration: D, introDuration: r.introDuration, assReport: report, syncProblems, sinhalaProblems, lyricsAssPath, instrumental: !!inp.instrumental });
    lastQc = qc;
    if (qc.ok) {
      const thumbAss = path.join(inp.jobDir, "thumb.ass");
      await fs.writeFile(thumbAss, (inp.instrumental
        ? buildThumbAss(style, { title: inp.instrumental.title, singer: inp.instrumental.subtitle }, "", inp.brand, { latin: "ORIGINAL MUSIC", sinhala: "" })
        : buildThumbAss(style, inp.song, inp.hook ?? "", inp.brand)).ass);
      const thumbPath = path.join(inp.jobDir, "thumbnail.jpg");
      await makeThumbnail(thumbAss, thumbPath, bgPrepared);
      return { outPath, thumbPath, bgPrepared, style, qc, introDuration: r.introDuration, audioDuration: D, attempts: attempt };
    }

    await inp.log?.(`Quality check failed (attempt ${attempt})`, qc.checks.filter((c) => !c.ok));
    const failed = qc.checks.filter((c) => !c.ok);
    if (failed.some((c) => c.fixable === "background")) style = { ...style, panSpeed: Math.max(style.panSpeed, 1.4), particles: style.particles === "none" ? "dust" : style.particles };
    if (failed.some((c) => c.fixable === "layout")) style = { ...style, layout: "center", animation: "fade", font: "Lyrics Yaldevi" };
    if (failed.every((c) => c.fixable === "none")) break;
  }
  const failedChecks = lastQc!.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join("; ");
  const err = new Error(`Quality check failed twice — ${failedChecks}`) as Error & { qc?: QcReport };
  err.qc = lastQc!;
  throw err;
}
