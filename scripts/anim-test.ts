// Test the Kaggle image-to-video for one style end to end (picture → Kaggle → seamless loop preview).
// npx tsx scripts/anim-test.ts <theme id> <out dir>   (run by the "Thumbnail samples" workflow with themes=anim:<id>)
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "../src/db.js";
import { artRoute, generateImage } from "../src/ai.js";
import { artPrompt, themes } from "../src/mix.js";
import { animationStatus, fetchAnimation, kaggleKey, startAnimation } from "../src/kaggle.js";
import { ffmpeg } from "../src/ffmpeg.js";
const [id, out] = process.argv.slice(2);
await fs.mkdir(out, { recursive: true });
const theme = (await themes()).find((t) => t.id === id)!;
const k = await kaggleKey();
if (!k) throw new Error("No Kaggle key (with username) saved on the AI Keys page");
// picture: a fresh AI one if possible, else the starter picture
let bytes: Buffer;
try { const r = await artRoute(); if (!r) throw new Error("no image key"); bytes = await generateImage(r.provider, r.key, r.model, artPrompt(theme)); }
catch (e) { console.log(`image AI unavailable (${String(e).slice(0, 120)}), using the starter picture`); bytes = await fs.readFile(`music/art/${id}.jpg`); }
await fs.writeFile(path.join(out, `${id}-art.jpg`), bytes);
const key = `anim/test-${id}.jpg`;
await db().storage.from("media").upload(key, bytes, { contentType: "image/jpeg", upsert: true });
const { data: signed } = await db().storage.from("media").createSignedUrl(key, 6 * 3600);
const prompt = `${theme.art}. ${theme.motion}. Static camera, no camera movement, slow calm looping motion, cozy lofi anime animation, high quality, detailed`;
const frames = Number(process.env.ANIM_FRAMES) || 81, steps = Number(process.env.ANIM_STEPS) || 30;
const kernel = await startAnimation(k, { image_url: signed!.signedUrl, prompt, negative: "camera movement, zoom, pan, shaky, fast motion, flicker, distorted, deformed, blurry, low quality, text, watermark", width: 1280, height: 704, frames, steps, fps: 24 }, out);
console.log(`started ${kernel} (${frames} frames, ${steps} steps)`);
const t0 = Date.now();
for (;;) {
  await new Promise((r) => setTimeout(r, 60_000));
  const st = await animationStatus(k, kernel).catch((e) => ({ state: "running" as const, raw: String(e) }));
  console.log(`${Math.round((Date.now() - t0) / 60000)} min: ${st.raw.replace(/\s+/g, " ").slice(0, 160)}`);
  if (st.state !== "running") break;
  if (Date.now() - t0 > 5.5 * 3600_000) throw new Error("timed out");
}
try {
  const { clip, info } = await fetchAnimation(k, kernel, out);
  console.log(`clip ok: ${JSON.stringify({ seconds: info.seconds, gpu: info.gpu })}`);
  await fs.copyFile(clip, path.join(out, `${id}-clip.mp4`));
  await ffmpeg(["-i", clip, "-vf", "scale=960:-2", "-c:v", "libx264", "-crf", "24", path.join(out, `${id}-preview.mp4`)]);
} catch (e: any) {
  console.log(`FAILED ${e?.message}`);
  const r = await fs.readFile(path.join(out, "kaggle-out", "result.json"), "utf8").catch(() => "");
  console.log(r.slice(0, 4000));
}
await db().storage.from("media").remove([key]);
