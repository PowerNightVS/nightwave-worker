import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { ffmpeg, probe } from "./ffmpeg.js";
import { renderDreamy, renderScene } from "./scene.js";
import type { VideoStyle } from "./style.js";

export const RES = { "1080p": [1920, 1080], "1440p": [2560, 1440] } as const;
export type Quality = keyof typeof RES;

const hex = (h: string) => "0x" + h.replace("#", "");
/** escape a path for use inside an ffmpeg filtergraph */
const fpath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/** The background image is 18% larger than the frame so it can drift slowly (Ken Burns). */
const OVERSCAN = 1.18;
/** Pan happens at SS× resolution and is scaled down → sub-pixel smooth motion (no stepping). */
const supersample = (H: number) => (H > 1080 ? 1.5 : 2);

/**
 * Build the background still once, pre-graded, at overscan × supersample resolution.
 * - scene / dreamy: generated original artwork
 * - ai_image / library photo: cover-scaled, softly blurred, slightly darkened & desaturated
 */
export async function prepareBackground(st: VideoStyle, W: number, H: number, dir: string, photo?: string): Promise<string> {
  const ss = supersample(H);
  const BW = Math.round((W * OVERSCAN * ss) / 2) * 2, BH = Math.round((H * OVERSCAN * ss) / 2) * 2;
  const out = path.join(dir, `bg-${W}x${H}.png`);
  if (photo) {
    await ffmpeg(["-i", photo, "-vf",
      `scale=${BW}:${BH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${BW}:${BH},gblur=sigma=${(1.4 * ss).toFixed(1)},eq=brightness=-0.07:saturation=0.9:contrast=1.03,noise=alls=2:allf=u,format=rgb24`,
      "-frames:v", "1", out]);
    return out;
  }
  if (st.background === "dreamy") return renderDreamy(st.palette, st.seed, BW, BH, out);
  return renderScene(st.scene, BW, BH, out);
}

/** Input args + filter chain that turn the prepared still into a slowly drifting background. */
export function backgroundInput(st: VideoStyle, W: number, H: number, D: number, preparedPng: string, inputIndex: number): { args: string[]; chain: string } {
  const ss = supersample(H);
  const CW = Math.round(W * ss), CH = Math.round(H * ss);
  const period = (Math.max(90, D * 1.1) / st.panSpeed).toFixed(1);
  const ph = ((st.seed % 628) / 100).toFixed(2);
  return {
    args: ["-loop", "1", "-framerate", "30", "-t", D.toFixed(2), "-i", preparedPng],
    chain: `[${inputIndex}:v]crop=${CW}:${CH}:x='(iw-ow)*(0.5+0.5*sin(2*PI*t/${period}+${ph}))':y='(ih-oh)*(0.5+0.5*sin(2*PI*t/${(+period * 1.37).toFixed(1)}+${ph}*1.7))',` +
      `scale=${W}:${H}:flags=bicubic,setsar=1`,
  };
}

function visualizer(st: VideoStyle, W: number, H: number): string {
  if (st.visualizer === "none") return "";
  return `showwaves=s=${Math.round(W * 0.42)}x${Math.round(H * 0.06)}:mode=p2p:rate=30:colors=${hex(st.palette.highlight)}@0.35:draw=full`;
}

export interface RenderInput {
  jobDir: string;
  quality: Quality;
  style: VideoStyle;
  audioPath: string;
  audioDuration: number;
  lyricsAssPath: string;
  particlesAssPath: string;
  bgPrepared: string;
  introPath?: string;
  outPath: string;
  onProgress?: (fraction: number) => void;
  /** instrumental mode: big centred spectrum visualizer */
  spectrum?: { y: number; w: number; h: number; startAt: number; endAt?: number };
}

/** Chunky mirrored spectrum bars with a soft glow (FFmpeg filter chain from [a_viz] to [viz]). */
function spectrumChain(color: string, w: number, h: number, startAt: number, endAt?: number): string {
  const bars = 48, barW = Math.floor(w / bars), gap = Math.max(2, Math.round(barW * 0.32));
  const W2 = barW * bars, hh = Math.round(h / 2) * 2;
  const up = Math.round(hh * 0.62), down = hh - up;
  // symmetric: bass in the middle, mirrored outward. Log amplitude, with the bottom 62% (the noise floor) cropped
  // away so quiet passages drop low and peaks jump. rate=30 + setpts keep it frame-exact with the audio.
  const half = bars / 2, srcH = Math.round(up / 0.38);
  return `[a_viz]aformat=channel_layouts=mono,showfreqs=s=${Math.round(half * 1.33)}x${srcH}:rate=30:mode=bar:ascale=log:fscale=log:win_size=1024:averaging=3:minamp=1e-6:colors=white,setpts=N/(30*TB),` +
    `crop=${half}:${up}:0:0,scale=${W2 / 2}:${up}:flags=neighbor,split[vr][vl];[vl]hflip[vlf];[vlf][vr]hstack,format=rgba,geq=r=255:g=255:b=255:a='if(lt(mod(X\,${barW})\,${barW - gap})\,alpha(X\,Y)\,0)',` +
    `colorchannelmixer=rr=${(parseInt(color.slice(0, 2), 16) / 255).toFixed(2)}:gg=${(parseInt(color.slice(2, 4), 16) / 255).toFixed(2)}:bb=${(parseInt(color.slice(4, 6), 16) / 255).toFixed(2)},split[sb][sr];` +
    `[sr]vflip,scale=${W2}:${down},colorchannelmixer=aa=0.22[refl];` +
    `[sb][refl]vstack,split[sharp][glow];[glow]gblur=sigma=${Math.max(4, Math.round(barW * 0.6))},colorchannelmixer=aa=0.7[g];` +
    `[g][sharp]overlay=format=auto,colorchannelmixer=aa=0.92,fade=t=in:st=${startAt.toFixed(2)}:d=1.6:alpha=1${endAt ? `,fade=t=out:st=${endAt.toFixed(2)}:d=0.9:alpha=1` : ""}[viz]`;
}

export async function renderVideo(inp: RenderInput): Promise<{ introDuration: number }> {
  const [W, H] = RES[inp.quality];
  const D = inp.audioDuration;
  const bg = backgroundInput(inp.style, W, H, D, inp.bgPrepared, 1);
  const args: string[] = ["-i", inp.audioPath, ...bg.args];
  let introIdx = -1, introDuration = 0, introHasAudio = false;
  if (inp.introPath) {
    const pi = await probe(inp.introPath);
    introDuration = pi.duration;
    introHasAudio = pi.hasAudio;
    introIdx = 2;
    args.push("-i", inp.introPath);
  }

  const fonts = fpath(config.fontsDir);
  const total = D + introDuration;
  const base = inp.outPath.replace(/\.mp4$/, "");

  // ---- pass 1: audio only (loudness-normalised song, intro audio in front) ----
  // Kept separate from the video pass: audio encodes far faster than video, and in one shared graph the
  // visualizer frames would pile up in memory waiting for the slower video side.
  const audioOut = `${base}.audio.m4a`;
  const ag: string[] = [`[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${D.toFixed(3)},asetpts=PTS-STARTPTS[ma]`];
  const aArgs = ["-i", inp.audioPath];
  let aout = "ma";
  if (introIdx >= 0) {
    aArgs.push("-i", inp.introPath!);
    if (introHasAudio) ag.push(`[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${introDuration.toFixed(3)},asetpts=PTS-STARTPTS[ia]`);
    else ag.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${introDuration.toFixed(3)},aformat=sample_fmts=fltp[ia]`);
    ag.push(`[ia][ma]concat=n=2:v=0:a=1[aout]`);
    aout = "aout";
  }
  await ffmpeg([...aArgs, "-filter_complex", ag.join(";"), "-map", `[${aout}]`, "-c:a", "aac", "-b:a", "320k", "-ar", "48000", audioOut]);

  // ---- pass 2: video only (the song audio only feeds the visualizer, so frames are made on demand) ----
  const fg: string[] = [];
  fg.push(`${bg.chain},vignette=angle=PI/6,ass='${fpath(inp.particlesAssPath)}',format=yuv420p[bg1]`);
  const viz = visualizer(inp.style, W, H);
  let vcur = "bg1";
  if (inp.spectrum) {
    const sp = inp.spectrum;
    fg.push(`[0:a]anull[a_viz]`);
    fg.push(spectrumChain(inp.style.palette.highlight.replace("#", ""), sp.w, sp.h, sp.startAt, sp.endAt));
    fg.push(`[bg1][viz]overlay=(W-w)/2:${Math.round(sp.y)}:format=auto:eof_action=pass[bg2]`);
    vcur = "bg2";
  } else if (viz) {
    fg.push(`[0:a]aformat=channel_layouts=mono,${viz},format=rgba[viz]`);
    fg.push(`[bg1][viz]overlay=(W-w)/2:${Math.round(H * 0.86)}:format=auto:eof_action=pass[bg2]`);
    vcur = "bg2";
  }
  fg.push(`[${vcur}]ass='${fpath(inp.lyricsAssPath)}':fontsdir='${fonts}',fade=t=in:st=0:d=1.2,fade=t=out:st=${Math.max(0, D - 2).toFixed(2)}:d=2,trim=duration=${D.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p,setsar=1[mv]`);
  let vout = "mv";
  if (introIdx >= 0) {
    fg.push(`[${introIdx}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,format=yuv420p,setsar=1,trim=duration=${introDuration.toFixed(3)},setpts=PTS-STARTPTS[iv]`);
    fg.push(`[iv][mv]concat=n=2:v=1:a=0[vout]`);
    vout = "vout";
  }
  const videoOut = `${base}.video.mp4`;
  await ffmpeg([
    ...args,
    "-filter_complex", fg.join(";"),
    "-map", `[${vout}]`, "-an",
    "-c:v", "libx264", "-preset", config.preset, "-crf", inp.quality === "1440p" ? "19" : "18", "-tune", "film",
    "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", "30", "-g", "60", "-bf", "2",
    videoOut,
  ], (sec) => inp.onProgress?.(Math.min(1, sec / total)));

  // ---- pass 3: join (no re-encode) ----
  await ffmpeg(["-i", videoOut, "-i", audioOut, "-map", "0:v", "-map", "1:a", "-c", "copy", "-shortest", "-movflags", "+faststart", inp.outPath]);
  await fs.rm(videoOut, { force: true });
  await fs.rm(audioOut, { force: true });
  return { introDuration };
}

/** Small preview for the review page (fits Supabase's 50 MB free upload limit). */
export async function makePreview(src: string, out: string, duration: number) {
  const len = duration > 600 ? 180 : duration; // long mixes: preview the first 3 minutes
  const kbps = Math.max(350, Math.min(1400, Math.floor((40 * 8192) / Math.max(len, 1)) - 96));
  await ffmpeg(["-i", src, ...(len < duration ? ["-t", String(len)] : []), "-vf", "scale=-2:540", "-c:v", "libx264", "-preset", "veryfast", "-b:v", `${kbps}k`, "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`,
    "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out]);
}

/** Thumbnail 1280×720: the same background art (a little brighter) + clean text layer. */
export async function makeThumbnail(thumbAssPath: string, out: string, bgPrepared: string) {
  const fonts = fpath(config.fontsDir);
  await ffmpeg(["-i", bgPrepared, "-vf",
    `scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720,eq=saturation=1.12:contrast=1.04:brightness=0.02,ass='${fpath(thumbAssPath)}':fontsdir='${fonts}'`,
    "-frames:v", "1", "-q:v", "2", out]);
}

export async function ensureDir(d: string) { await fs.mkdir(d, { recursive: true }); return d; }
export const jobPath = (id: string, ...p: string[]) => path.join(config.dataDir, "jobs", id, ...p);
