// Make AI artwork + thumbnails for a few styles, using the saved image key (run on GitHub Actions: "Thumbnail samples").
// npx tsx scripts/thumb-samples.ts <out dir> [theme ids, comma separated]
import fs from "node:fs/promises";
import path from "node:path";
import { artRoute, generateImage } from "../src/ai.js";
import { artPrompt, themes } from "../src/mix.js";
import { makeMixThumbnail } from "../src/thumb.js";
const [out, only] = process.argv.slice(2);
await fs.mkdir(out, { recursive: true });
const art = await artRoute();
if (!art) throw new Error("No image AI key saved (add NVIDIA or Cloudflare on the AI Keys page)");
console.log(`image AI: ${art.provider} ${art.model ?? "(default model)"}`);
const list = (await themes()).filter((t) => !only || only.split(",").includes(t.id));
for (const t of list) {
  try {
    const t0 = Date.now();
    const img = await generateImage(art.provider, art.key, art.model, artPrompt(t));
    const bg = path.join(out, `${t.id}-art.png`);
    await fs.writeFile(bg, img);
    await makeMixThumbnail(bg, t, "1 hour mix", out, path.join(out, `${t.id}.jpg`));
    console.log(`${t.id}: ok in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e: any) {
    console.log(`${t.id}: FAILED ${String(e?.message ?? e).slice(0, 300)}`);
  }
}
