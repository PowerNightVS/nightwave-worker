/**
 * Fast visual preview of many styles as still frames (no audio, no full render).
 *   npx tsx scripts/preview-styles.ts <outDir> [count] [mood]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { buildLyricsAss, buildParticlesAss, buildThumbAss } from "../src/ass.js";
import { ffmpeg } from "../src/ffmpeg.js";
import { prepareBackground, backgroundInput, makeThumbnail } from "../src/render.js";
import { chooseStyle, type Mood } from "../src/style.js";
import { config } from "../src/config.js";

const out = process.argv[2] ?? "preview";
const count = Number(process.argv[3] ?? 6);
const moods: Mood[] = process.argv[4] ? [process.argv[4] as Mood] : ["love", "sad", "calm", "happy"];
const bgs = (process.env.BGS ?? "scene,dreamy").split(",");
await fs.mkdir(out, { recursive: true });
const W = 1920, H = 1080, D = 30;
const lines = [
  { start: 8, end: 12.5, text: "සඳ එළියේ මීදුම අතරින්" }, { start: 12.5, end: 17, text: "හීනයක් වගේ ඔබ ආවා" },
  { start: 17, end: 21.5, text: "ශ්‍රී ලංකා නිල් කඳු මුදුනේ" }, { start: 21.5, end: 26, text: "ප්‍රේමයේ ගීතය මා ගැයුවා" },
];
const song = { title: "සඳ එළියේ", singer: "Test Singer", lyricist: "Test Lyricist", composer: "Test Composer", label_owner: "My Label", required_credit: "" };
const fp = (p: string) => p.replace(/:/g, "\\:");
const recent: any[] = [];
for (let i = 0; i < count; i++) {
  const mood = moods[i % moods.length];
  const st = chooseStyle(mood, { backgrounds: bgs, fonts: ["Lyrics Yaldevi", "Lyrics Abhaya"], animations: ["rise", "focus", "fade"], visualizer: false, particles: true, info_card: true }, recent, { ai: false, library: false }, 4242 + i * 101);
  recent.unshift(st);
  const dir = path.join(out, `s${i}`); await fs.mkdir(dir, { recursive: true });
  const bg = await prepareBackground(st, W, H, dir);
  await fs.writeFile(path.join(dir, "l.ass"), buildLyricsAss({ W, H, lines, style: st, duration: D, song, brand: { primary: "#7c5cff", accent: "#ff7eb6", watermark: "My Sinhala Lyrics" }, infoCard: true }).ass);
  await fs.writeFile(path.join(dir, "p.ass"), buildParticlesAss(W, H, D, st));
  const b = backgroundInput(st, W, H, D, bg, 0);
  for (const t of [3, 14]) {
    await ffmpeg([...b.args, "-filter_complex", `${b.chain},vignette=angle=PI/6,ass='${fp(path.join(dir, "p.ass"))}',ass='${fp(path.join(dir, "l.ass"))}':fontsdir='${fp(config.fontsDir)}',trim=start=${t},setpts=PTS-STARTPTS[v]`,
      "-map", "[v]", "-frames:v", "1", path.join(out, `s${i}-t${t}.jpg`)]);
  }
  await fs.writeFile(path.join(dir, "t.ass"), buildThumbAss(st, song, "ආදරයේ මතකය", { primary: "#7c5cff", accent: "#ff7eb6" }).ass);
  await makeThumbnail(path.join(dir, "t.ass"), path.join(out, `s${i}-thumb.jpg`), bg);
  console.log(i, mood, st.background, st.scene.time, st.scene.terrain, st.font, st.animation, st.particles, st.palette.name);
}
