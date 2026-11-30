/**
 * Render an original-music video (no lyrics) from an audio file.
 *   npx tsx scripts/test-music.ts <audio> "<Title>" "<Genre line>" [mood] [seed]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { buildMusicAss, buildParticlesAss, buildThumbAss } from "../src/ass.js";
import { ffmpeg, probe } from "../src/ffmpeg.js";
import { qualityCheck } from "../src/qc.js";
import { ensureDir, makeThumbnail, prepareBackground, renderVideo, RES } from "../src/render.js";
import { chooseStyle, type Mood } from "../src/style.js";
import { config } from "../src/config.js";

const [audio, title = "Untitled", subtitle = "Original Music", mood = "calm", seedArg] = process.argv.slice(2);
const quality = (process.env.QUALITY as "1080p" | "1440p") ?? "1080p";
const dir = await ensureDir(path.join(config.dataDir, "music-render"));
const [W, H] = RES[quality];
const D = (await probe(audio)).duration;
const st = chooseStyle(mood as Mood, { backgrounds: ["scene"], fonts: ["Lyrics Yaldevi"], animations: ["rise"], visualizer: false, particles: true, info_card: true }, [], { ai: false, library: false }, seedArg ? Number(seedArg) : Date.now());
const brand = { primary: "#7c5cff", accent: "#ff7eb6", watermark: process.env.CHANNEL ?? "My Channel" };
const bg = await prepareBackground(st, W, H, dir);
const viz = { y: H * 0.36, w: W * 0.56, h: H * 0.34, startAt: Math.min(8, D * 0.3) + 0.3, endAt: Math.max(D - 20, D * 0.75) };
const { ass, report } = buildMusicAss({ W, H, duration: D, style: st, track: { title, subtitle, artist: brand.watermark }, brand, vizY: viz.y, vizH: viz.h, endScreen: true });
const assPath = path.join(dir, "music.ass"), pPath = path.join(dir, "particles.ass");
await fs.writeFile(assPath, ass);
await fs.writeFile(pPath, buildParticlesAss(W, H, D, st));
const out = path.join(dir, "video.mp4");
const t0 = Date.now();
const r = await renderVideo({ jobDir: dir, quality, style: st, audioPath: audio, audioDuration: D, lyricsAssPath: assPath, particlesAssPath: pPath, bgPrepared: bg, outPath: out, spectrum: viz,
  onProgress: (f) => process.stdout.write(`\rrendering ${(f * 100).toFixed(0)}%  `) });
console.log(`\nRendered in ${((Date.now() - t0) / 1000).toFixed(0)}s`, st.scene.time, st.scene.terrain, st.particles);
const qc = await qualityCheck({ file: out, quality, audioDuration: D, introDuration: r.introDuration, assReport: report, syncProblems: [], sinhalaProblems: [], lyricsAssPath: assPath, instrumental: true });
console.log("Quality check:", qc.ok ? "PASSED" : "FAILED");
for (const c of qc.checks) console.log(` ${c.ok ? "✅" : "❌"} ${c.name} — ${c.detail}`);
await fs.writeFile(path.join(dir, "thumb.ass"), buildThumbAss(st, { title, singer: subtitle }, "", brand, { latin: "ORIGINAL MUSIC", sinhala: "" }).ass);
await makeThumbnail(path.join(dir, "thumb.ass"), path.join(dir, "thumbnail.jpg"), bg);
for (const t of [4, 30, 75, 110]) await ffmpeg(["-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "scale=960:-2", path.join(dir, `frame-${t}.jpg`)]);
