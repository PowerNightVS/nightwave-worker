// Local test: npx tsx scripts/test-thumb.ts <background png> <out dir>
import fs from "node:fs/promises";
import path from "node:path";
import { themes } from "../src/mix.js";
import { makeMixThumbnail } from "../src/thumb.js";
const [bg, out] = process.argv.slice(2);
await fs.mkdir(out, { recursive: true });
for (const t of await themes()) await makeMixThumbnail(bg, t, "1 HOUR MIX", out, path.join(out, `${t.id}.jpg`), 42);
console.log("done");
