// Diagnostic: which saved keys can make images (prints results only, never keys).
import fs from "node:fs/promises";
import { db } from "../src/db.js";
import { generateImage } from "../src/ai.js";
const { data } = await db().from("ai_keys").select("*");
await fs.mkdir("samples", { recursive: true });
const tries: [string, string][] = [["gemini", "gemini-2.5-flash-image"], ["gemini", "gemini-2.0-flash-preview-image-generation"], ["openrouter", "google/gemini-2.5-flash-image"]];
for (const [p, m] of tries) {
  const key = data?.find((k: any) => k.provider === p);
  if (!key) { console.log(`${p} ${m} -> no key`); continue; }
  const t0 = Date.now();
  try {
    const img = await generateImage(p, key, m, "cozy anime lofi illustration of a rainy bedroom window at night, cat on the sill, wide 16:9");
    await fs.writeFile(`samples/probe-${p}.png`, img);
    console.log(`${p} ${m} -> OK ${img.length} bytes in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  } catch (e: any) { console.log(`${p} ${m} -> ERROR ${String(e?.message ?? e).slice(0, 250)}`); }
}
