/**
 * Local end-to-end render test — no Supabase / YouTube needed.
 *   npm run test-render -- [1080p|1440p] [style-seed]
 * Creates a synthetic test song (generated tones) + an original test lyric sheet,
 * renders intro + lyrics video, runs the full quality check, makes thumbnail + preview.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg } from "../src/ffmpeg.js";
import { produce } from "../src/produce.js";
import { makePreview, ensureDir } from "../src/render.js";
import { templateTitle, creditsBlock } from "../src/metadata.js";
import { config } from "../src/config.js";

const quality = (process.argv[2] as "1080p" | "1440p") || "1080p";
const dir = await ensureDir(path.join(config.dataDir, "test-render"));

// 1) synthetic 70-second "song": soft chord pad + gentle pulse (original, generated — no copyright)
const audio = path.join(dir, "test-song.wav");
await ffmpeg(["-f", "lavfi", "-i",
  "aevalsrc='0.18*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.12*sin(2*PI*277.18*t)+0.10*sin(2*PI*329.63*t)+0.08*sin(2*PI*(110+55*mod(floor(t/4),2))*t)*(0.5+0.5*sin(2*PI*2*t))|0.18*sin(2*PI*220.5*t)*(0.6+0.4*sin(2*PI*0.25*t+1))+0.12*sin(2*PI*277.5*t)+0.10*sin(2*PI*330*t)+0.08*sin(2*PI*(110+55*mod(floor(t/4),2))*t)*(0.5+0.5*sin(2*PI*2*t+0.5))':s=48000:d=70",
  "-af", "afade=t=in:d=2,afade=t=out:st=66:d=4", audio]);

// 2) intro clip (stand-in for the channel intro you will upload)
const intro = path.join(dir, "intro.mp4");
await ffmpeg(["-f", "lavfi", "-i", "gradients=s=1280x720:c0=0x7c5cff:c1=0xff7eb6:speed=0.02:d=3:r=30",
  "-f", "lavfi", "-i", "sine=f=660:d=3", "-vf", "drawtext=text='CHANNEL INTRO':fontsize=72:fontcolor=white:x=(w-tw)/2:y=(h-th)/2",
  "-af", "volume=0.2,afade=t=out:st=2:d=1", "-shortest", "-c:v", "libx264", "-c:a", "aac", intro]).catch(async () => {
  // drawtext may be unavailable without a default font; fall back to plain gradient
  await ffmpeg(["-f", "lavfi", "-i", "gradients=s=1280x720:c0=0x7c5cff:c1=0xff7eb6:speed=0.02:d=3:r=30", "-f", "lavfi", "-i", "sine=f=660:d=3", "-af", "volume=0.2", "-shortest", "-c:v", "libx264", "-c:a", "aac", intro]);
});

// 3) original test lyrics (written for this test only)
const lrc = `[00:08.00]සඳ එළියේ මීදුම අතරින්
[00:12.50]හීනයක් වගේ ඔබ ආවා
[00:17.00]ශ්‍රී ලංකා නිල් කඳු මුදුනේ
[00:21.50]ප්‍රේමයේ ගීතය මා ගැයුවා
[00:26.00]
[00:33.00]ක්‍ෂණිකව නැවතුණු සුළඟේ
[00:37.50]ඔබේ නම මා හදවතේ ලිව්වා
[00:42.00]ස්වර්ගයක් වූ මේ මොහොතේ දී අපි දෙදෙනා පමණක් ලෝකය අමතක කරලා
[00:48.00]දෑස් පියාගෙන සිහින දකින්නම්
[00:53.00]සඳ එළියේ මීදුම අතරින්
[00:58.00]ඔබ මගේ ළඟින්ම සිටියා`;

const song = { title: "සඳ එළියේ", title_en: "Sanda Eliye", singer: "Test Singer", lyricist: "Test Lyricist", composer: "Test Composer",
  label_owner: "My Own Label", required_credit: "Test credit line required by license.", lyrics_lrc: lrc, license_type: "own",
  monetization_allowed: true, lyrics: lrc.replace(/\[[^\]]+\]/g, "") };

const t0 = Date.now();
const res = await produce({
  jobDir: dir, song, audioPath: audio, introPath: intro, quality, mood: (process.env.MOOD as any) ?? "love",
  styleOptions: { backgrounds: (process.env.BGS ?? "scene").split(","), fonts: ["Lyrics Yaldevi", "Lyrics Abhaya"], animations: ["rise", "focus", "fade", "karaoke"], visualizer: false, particles: true, info_card: true },
  recentStyles: [], brand: { primary: "#7c5cff", accent: "#ff7eb6", watermark: "My Sinhala Lyrics" }, hook: "ආදරයේ මතකය",
  aiImage: null,
  seed: process.env.SEED ? Number(process.env.SEED) : undefined,
  onStage: (st, p) => { process.stdout.write(`\r${st} ${p}%   `); },
  log: (m, d) => console.log("\n" + m, JSON.stringify(d ?? "")),
});
console.log(`\nRendered in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${res.outPath}`);
console.log("Style:", JSON.stringify(res.style));
console.log("\nQuality check:", res.qc.ok ? "PASSED" : "FAILED");
for (const c of res.qc.checks) console.log(` ${c.ok ? "✅" : "❌"} ${c.name} — ${c.detail}`);
await makePreview(res.outPath, path.join(dir, "preview.mp4"), res.audioDuration + res.introDuration);
console.log("\nTitle:", templateTitle(song as any));
console.log("Description credits:\n" + creditsBlock(song as any));
// frames for visual inspection
for (const t of [1.5, 6, 15, 26, 39]) await ffmpeg(["-ss", String(t), "-i", res.outPath, "-frames:v", "1", "-vf", "scale=960:-2", path.join(dir, `frame-${t}.jpg`)]);
await fs.writeFile(path.join(dir, "qc-report.json"), JSON.stringify(res.qc, null, 2));
console.log("Thumbnail:", res.thumbPath);
