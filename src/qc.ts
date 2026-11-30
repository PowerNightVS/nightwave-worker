import { run, probe } from "./ffmpeg.js";
import type { AssReport } from "./ass.js";
import { RES, type Quality } from "./render.js";
import { config } from "./config.js";

const fpath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

export interface QcCheck { name: string; ok: boolean; detail: string; fixable?: "layout" | "background" | "audio" | "none" }
export interface QcReport { ok: boolean; checks: QcCheck[]; measured: Record<string, number | string> }

/**
 * Full quality check of the finished video:
 * audio present / no long silence / no clipping / loudness, lyrics sync + no missing glyphs + nothing cut off,
 * no frozen frames, correct length & resolution, intro included.
 */
export async function qualityCheck(o: {
  file: string; quality: Quality; audioDuration: number; introDuration: number;
  assReport: AssReport; syncProblems: string[]; sinhalaProblems: string[]; lyricsAssPath?: string; instrumental?: boolean;
}): Promise<QcReport> {
  const checks: QcCheck[] = [];
  const measured: Record<string, number | string> = {};
  const add = (c: QcCheck) => checks.push(c);
  const [W, H] = RES[o.quality];

  // 1. container / streams / length / resolution
  const info = await probe(o.file);
  measured.duration = +info.duration.toFixed(2);
  const expected = o.audioDuration + o.introDuration;
  add({ name: "Video & audio streams", ok: info.hasVideo && info.hasAudio, detail: `video=${info.hasVideo} audio=${info.hasAudio}`, fixable: "none" });
  add({ name: "Correct length", ok: Math.abs(info.duration - expected) < 1.5, detail: `${info.duration.toFixed(1)}s (expected ${expected.toFixed(1)}s)`, fixable: "none" });
  add({ name: `Resolution ${o.quality}`, ok: info.width === W && info.height === H, detail: `${info.width}×${info.height}`, fixable: "none" });
  add({ name: "Intro included", ok: o.introDuration === 0 ? true : info.duration >= o.introDuration + o.audioDuration - 1.5,
    detail: o.introDuration ? `intro ${o.introDuration.toFixed(1)}s at start` : "no intro uploaded (skipped)", fixable: "none" });

  // 2. audio analysis (song part only, after the intro)
  const ss = o.introDuration.toFixed(2);
  const a = await run("ffmpeg", ["-hide_banner", "-nostats", "-ss", ss, "-i", o.file, "-vn",
    "-af", "silencedetect=noise=-50dB:d=6,volumedetect,ebur128=peak=true", "-f", "null", "-"]);
  const err = a.stderr;
  const silences = [...err.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
  // allow quiet fade-in at the very start and fade-out at the very end
  const midSilence = silences.filter(([s, e]) => s > 3 && e < o.audioDuration - 3);
  add({ name: "No silence gaps", ok: midSilence.length === 0, detail: midSilence.length ? `silence at ${midSilence.map(([s, e]) => `${s.toFixed(0)}–${e.toFixed(0)}s`).join(", ")}` : "no gaps over 6s", fixable: "audio" });
  const maxVol = parseFloat(err.match(/max_volume: (-?[\d.]+) dB/)?.[1] ?? "-99");
  const meanVol = parseFloat(err.match(/mean_volume: (-?[\d.]+) dB/)?.[1] ?? "-99");
  const lufs = parseFloat(err.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/(-?[\d.]+)/)?.[1] ?? "-99");
  const truePeak = parseFloat(err.match(/Peak:\s+(-?[\d.]+) dBFS/g)?.pop()?.match(/(-?[\d.]+)/)?.[1] ?? "0");
  Object.assign(measured, { maxVol, meanVol, lufs, truePeak });
  add({ name: "Audio plays (not silent)", ok: meanVol > -45, detail: `mean ${meanVol} dB`, fixable: "audio" });
  add({ name: "No clipping", ok: maxVol < -0.1 && truePeak < -0.5, detail: `max ${maxVol} dB, true peak ${truePeak} dBFS`, fixable: "audio" });
  add({ name: "Correct loudness", ok: lufs > -18 && lufs < -10, detail: `${lufs} LUFS (target −14)`, fixable: "audio" });

  // 3. frozen frames (song part; the scene always moves slowly)
  const f = await run("ffmpeg", ["-hide_banner", "-nostats", "-ss", ss, "-i", o.file, "-an", "-vf", "scale=480:-2,freezedetect=n=0.0008:d=10", "-f", "null", "-"]);
  const freezes = [...f.stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => +m[1]);
  add({ name: "No frozen frames", ok: freezes.length === 0, detail: freezes.length ? `frozen at ${freezes.map((x) => x.toFixed(0) + "s").join(", ")}` : "motion OK", fixable: "background" });

  // 4. lyrics
  if (!o.instrumental) {
    add({ name: "Lyrics in sync", ok: o.syncProblems.length === 0, detail: o.syncProblems.join(" ") || "timestamps valid", fixable: "none" });
    add({ name: "Sinhala script", ok: o.sinhalaProblems.length === 0, detail: o.sinhalaProblems.join(" ") || "lyrics are Sinhala letters", fixable: "none" });
  }
  add({ name: "No broken letters (glyphs)", ok: o.assReport.missing.length === 0, detail: o.assReport.missing.length ? `missing glyphs: ${o.assReport.missing.join(" ")}` : "all characters shaped by HarfBuzz", fixable: "none" });
  const overflow = o.assReport.fitted.filter((l) => l.text.split("\\N").length > 2 || l.width > o.assReport.maxWidth * 1.02);
  add({ name: "Nothing cut off", ok: overflow.length === 0, detail: overflow.length ? `${overflow.length} line(s) too wide: "${overflow[0].text.slice(0, 40)}"` : `all ${o.assReport.fitted.length} text line(s) fit inside safe area`, fixable: "layout" });

  // 5. pixel check: render only the text layer on black and make sure nothing touches the frame edges
  if (o.lyricsAssPath) {
    const px = await run("ffmpeg", ["-hide_banner", "-nostats", "-f", "lavfi", "-i", `color=black:s=${W}x${H}:r=2:d=${o.audioDuration.toFixed(2)}`,
      "-vf", `ass='${fpath(o.lyricsAssPath)}':fontsdir='${fpath(config.fontsDir)}',cropdetect=limit=20:round=2:reset=1`, "-f", "null", "-"]);
    let minX: number = W, maxX = 0, minY: number = H, maxY = 0, frames = 0;
    for (const m of px.stderr.matchAll(/x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)/g)) {
      const [x1, x2, y1, y2] = [+m[1], +m[2], +m[3], +m[4]];
      if (x2 <= x1 || y2 <= y1) continue; // empty frame
      frames++; minX = Math.min(minX, x1); maxX = Math.max(maxX, x2); minY = Math.min(minY, y1); maxY = Math.max(maxY, y2);
    }
    const m = 3;
    const ok = frames === 0 || (minX > m && maxX < W - m && minY > m && maxY < H - m);
    measured.textBox = frames ? `${minX},${minY} → ${maxX},${maxY}` : "none";
    add({ name: "Text inside frame (pixel check)", ok, detail: frames ? `text area x ${minX}–${maxX}, y ${minY}–${maxY} of ${W}×${H}` : "no text drawn", fixable: "layout" });
  }

  return { ok: checks.every((c) => c.ok), checks, measured };
}
