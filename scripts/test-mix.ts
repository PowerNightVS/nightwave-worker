// Local test of the long-mix renderer: node --import tsx scripts/test-mix.ts <dir with mp3s> <out dir>
import fs from "node:fs/promises";
import path from "node:path";
import { mixMetadata, produceMix, themes, type MixManifest } from "../src/mix.js";

const [src, out] = [process.argv[2], process.argv[3]];
const files = (await fs.readdir(src)).filter((f) => f.endsWith(".mp3")).sort();
const all = await themes();
const theme = all.find((t) => t.id === process.env.THEME) ?? all[0];
// TEST_ART_DIR: folder with <theme>-art.png files to stand in for the image AI (one per scene, cycling through styles)
const artDir = process.env.TEST_ART_DIR;
let n = 0;
const aiImage = artDir ? async () => fs.readFile(path.join(artDir, `${n++ === 0 ? theme.id : all[(n * 3) % all.length].id}-art.png`)) : null;
const m: MixManifest = { kind: "mix", theme: theme.id, crossfade: 4, tracks: files.map((f, i) => ({ id: f, path: path.join(src, f), seconds: 150, title: theme.words[i], bpm: 74, keyscale: "F major", caption: "", seed: i })) };
await fs.mkdir(out, { recursive: true });
const t0 = Date.now();
const r = await produceMix({ jobDir: out, manifest: m, theme, quality: "1080p", styleOptions: { backgrounds: ["scene"] } as any, recentStyles: [],
  brand: { primary: "#7c5cff", accent: "#22d3ee", watermark: "" }, channel: "NightWave", aiImage, art: process.env.TEST_ART, anim: process.env.TEST_ANIM, getFile: (tr) => fs.readFile(tr.path) });
console.log(JSON.stringify({ seconds: (Date.now() - t0) / 1000, out: r.outPath, D: r.audioDuration, qc: r.qc.ok }));
console.log(mixMetadata(m, theme, "NightWave", theme.name).description);
