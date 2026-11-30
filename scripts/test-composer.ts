// Renders one track per style so you can listen: npx tsx scripts/test-composer.ts [seconds] [styles...]
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { compose, makeBrief, describe, type Style } from "../src/composer/compose.js";
import { rng } from "../src/composer/dsp.js";

const seconds = Number(process.argv[2] ?? 45);
const styles = (process.argv.slice(3).length ? process.argv.slice(3) : ["lofi", "ambient", "synthwave", "piano", "cinematic", "house"]) as Style[];
const out = path.resolve("data/composer-test"); await fs.mkdir(out, { recursive: true });
for (const [i, style] of styles.entries()) {
  const seed = 1000 + i * 77;
  const brief = makeBrief(rng(seed), { style }, seconds);
  const t0 = Date.now();
  const res = compose(brief, seed);
  const wav = path.join(out, `${style}.wav`), mp3 = path.join(out, `${style}.mp3`);
  await fs.writeFile(wav, res.wav);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", wav, "-b:a", "192k", mp3]);
  console.log(`${style.padEnd(10)} ${describe(brief)} · ${res.seconds.toFixed(0)}s audio in ${((Date.now() - t0) / 1000).toFixed(1)}s · ${res.sections.map((s) => s.name + ":" + s.bars).join(" ")}`);
}
