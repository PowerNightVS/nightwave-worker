// npx tsx scripts/test-fx.ts <art.png> <out.mp4> <fx,fx> [seconds]
import fs from "node:fs/promises";
import { fxAss, type Fx } from "../src/fx.js";
import { ffmpeg } from "../src/ffmpeg.js";
const [art, out, fx, secs = "12"] = process.argv.slice(2);
const L = 120, W = 1920, H = 1080, CW = W * 2, CH = H * 2;
await fs.writeFile(out + ".ass", fxAss(fx.split(",") as Fx[], W, H, L, "#FFD9A0", 3));
await ffmpeg(["-loop", "1", "-framerate", "30", "-t", secs, "-i", art, "-vf",
  `scale=${CW}:${CH}:flags=lanczos,crop=${W * 1.6}:${H * 1.6}:x='(iw-ow)*(0.5+0.42*sin(2*PI*t/${L}))':y='(ih-oh)*(0.5+0.42*cos(2*PI*t/${L}))',scale=${W}:${H},format=yuv420p,vignette=angle=PI/5,` +
  `ass='${out}.ass':fontsdir='fonts',format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-tune", "film", "-r", "30", out]);
