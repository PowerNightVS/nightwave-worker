/**
 * Original procedural landscape art (layered mountains, sky gradient, sun/moon glow, mist, lake reflection, pine trees).
 * Every scene is generated from a seed, so each video gets a unique, copyright-free background.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg } from "./ffmpeg.js";

export type TimeOfDay = "night" | "sunset" | "dawn" | "dusk" | "golden";
export type Terrain = "mountains" | "lake" | "hills" | "sea";

export interface SceneSpec {
  seed: number;
  time: TimeOfDay;
  terrain: Terrain;
  sky: [string, string, string]; // top, middle, horizon
  land: [string, string];        // far haze colour, near silhouette colour
  glow: string;                  // sun / moon colour
  layers: number;
  trees: boolean;
  celestialX: number;            // 0..1
}

const SKIES: Record<TimeOfDay, { sky: [string, string, string]; land: [string, string]; glow: string }[]> = {
  night: [
    { sky: ["070b1f", "1b2252", "4a3a78"], land: ["3a3768", "07081a"], glow: "f4f1ff" },
    { sky: ["040a18", "0e2a4a", "2f5d7c"], land: ["2b4a66", "040b16"], glow: "e8f3ff" },
    { sky: ["0b0718", "2a1840", "6b3a6e"], land: ["4a2e5c", "0a0614"], glow: "fff0f6" },
  ],
  sunset: [
    { sky: ["1d1442", "8a3a74", "ff9a6b"], land: ["9a4a6e", "1a0d24"], glow: "ffd6a0" },
    { sky: ["2a1a4a", "c24f6e", "ffc27a"], land: ["b05a6e", "200d1e"], glow: "fff0c0" },
    { sky: ["180f33", "6a2c78", "f77ea0"], land: ["7a3a78", "140a20"], glow: "ffd0e0" },
  ],
  dawn: [
    { sky: ["2a3a6a", "8fa0c8", "f6d2c0"], land: ["9aa6c4", "1c2440"], glow: "fff4e6" },
    { sky: ["1f4a5e", "7fb2b8", "f2e6c8"], land: ["8fb8b6", "12302e"], glow: "fffbea" },
  ],
  dusk: [
    { sky: ["0f1430", "3a3a78", "b07aa8"], land: ["5a4a86", "0c0c22"], glow: "ffe6f2" },
    { sky: ["101a2c", "2f4a6a", "8a9ab8"], land: ["4a5f7c", "0a1220"], glow: "eef4ff" },
  ],
  golden: [
    { sky: ["3a5a9a", "f0a86a", "ffe0a0"], land: ["d08a6a", "2a1a1a"], glow: "fff6d8" },
    { sky: ["2f6a8a", "f6c27a", "fff0c4"], land: ["c09a6a", "1e2418"], glow: "fffbe6" },
  ],
};

export const MOOD_TIMES: Record<string, TimeOfDay[]> = {
  sad: ["night", "dusk", "dawn"],
  love: ["sunset", "night", "dusk"],
  happy: ["golden", "dawn", "sunset"],
  calm: ["dawn", "night", "dusk", "golden"],
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}

export function chooseScene(mood: string, seed: number): SceneSpec {
  const r = rng(seed * 31 + 7);
  const times = MOOD_TIMES[mood] ?? MOOD_TIMES.calm;
  const time = times[Math.floor(r() * times.length)];
  const set = SKIES[time][Math.floor(r() * SKIES[time].length)];
  const terrains: Terrain[] = ["mountains", "lake", "hills", "sea", "mountains", "lake"];
  return {
    seed, time, terrain: terrains[Math.floor(r() * terrains.length)],
    sky: set.sky, land: set.land, glow: set.glow,
    layers: 3 + Math.floor(r() * 3), trees: r() > 0.45, celestialX: 0.2 + r() * 0.6,
  };
}

const hex = (h: string) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
const mix = (a: string, b: string, t: number) => {
  const A = hex(a), B = hex(b);
  return A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("");
};
const assC = (h: string) => `&H${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}&`.toUpperCase();
function circle(r: number): string {
  // drawn inside 0..2r so libass centres it correctly with \an5
  const k = +(0.5523 * r).toFixed(1), R = +r.toFixed(1), D = +(2 * r).toFixed(1);
  return `m ${R} 0 b ${+(R + k).toFixed(1)} 0 ${D} ${+(R - k).toFixed(1)} ${D} ${R} b ${D} ${+(R + k).toFixed(1)} ${+(R + k).toFixed(1)} ${D} ${R} ${D} b ${+(R - k).toFixed(1)} ${D} 0 ${+(R + k).toFixed(1)} 0 ${R} b 0 ${+(R - k).toFixed(1)} ${+(R - k).toFixed(1)} 0 ${R} 0`;
}

/** smooth 1-D fractal noise ridge */
function ridge(r: () => number, n: number, rough: number): number[] {
  const oct = [1, 2, 4, 8, 16].map((f, i) => ({ f, a: Math.pow(rough, i), p: r() * Math.PI * 2, q: r() * Math.PI * 2 }));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    let v = 0, norm = 0;
    for (const o of oct) { v += o.a * (Math.sin(x * o.f * 3.1 + o.p) * 0.6 + Math.sin(x * o.f * 5.3 + o.q) * 0.4); norm += o.a; }
    out.push(v / norm);
  }
  return out;
}

/** Builds the scene vector layer (ASS) drawn on top of the sky gradient. */
function sceneAss(W: number, H: number, s: SceneSpec): string {
  const r = rng(s.seed);
  const ev: string[] = [];
  const add = (layer: number, tags: string, shape: string) => ev.push(`Dialogue: ${layer},0:00:00.00,0:00:10.00,S,,0,0,0,,{\\an7\\pos(0,0)\\p1\\bord0\\shad0${tags}}${shape}`);
  const addC = (layer: number, x: number, y: number, tags: string, shape: string) => ev.push(`Dialogue: ${layer},0:00:00.00,0:00:10.00,S,,0,0,0,,{\\an5\\pos(${x.toFixed(0)},${y.toFixed(0)})\\p1\\bord0\\shad0${tags}}${shape}`);
  const water = s.terrain === "lake" || s.terrain === "sea";
  const horizon = H * (water ? 0.71 : 0.72);

  // stars
  if (s.time === "night" || s.time === "dusk") {
    const count = s.time === "night" ? 260 : 90;
    for (let i = 0; i < count; i++) {
      const y = Math.pow(r(), 1.6) * horizon * 0.9;
      const a = Math.floor(0x30 + r() * 0xb0).toString(16).padStart(2, "0");
      addC(1, r() * W, y, `\\1c&HFFFFFF&\\1a&H${a}&\\blur${(0.6 + r()).toFixed(1)}`, circle(Math.max(1, (0.6 + r() * 1.6) * H / 1080)));
    }
  }
  // sun / moon with layered glow
  const cx = s.celestialX * W;
  const isMoon = s.time === "night" || s.time === "dusk";
  const cy = isMoon ? H * (0.16 + r() * 0.14) : horizon - H * (s.time === "golden" ? 0.18 : 0.03 + r() * 0.06);
  const R = H * (isMoon ? 0.045 : 0.075);
  for (const [k, a, b] of [[9, 0xf2, 0.9], [5, 0xe4, 0.6], [2.6, 0xc8, 0.35], [1.5, 0x90, 0.15]] as const) {
    addC(2, cx, cy, `\\1c${assC(s.glow)}\\1a&H${a.toString(16)}&\\blur${Math.round(R * k * b)}`, circle(R * k));
  }
  addC(3, cx, cy, `\\1c${assC(s.glow)}\\blur${isMoon ? 1.5 : 3}`, circle(R));

  // mountain / hill layers, far → near (atmospheric perspective)
  const N = 160;
  const layers = water ? Math.min(s.layers, 3) : s.layers;
  for (let L = 0; L < layers; L++) {
    // water scenes keep only soft, distant hills (no dark foreground band across the text area)
    const t = (layers === 1 ? 1 : L / (layers - 1)) * (water ? 0.55 : 1);
    const col = mix(mix(s.sky[2], s.land[0], 0.55), s.land[1], Math.pow(t, 0.8));
    const amp = H * (s.terrain === "hills" || water ? 0.05 + 0.05 * (1 - t) : 0.16 * (1 - t * 0.55));
    const base = horizon + (water ? -H * 0.004 * (layers - L) : H * (0.02 + t * 0.2));
    const pts = ridge(r, N, s.terrain === "mountains" ? 0.55 : 0.35);
    const shift = s.terrain === "mountains" ? 0 : 0.3;
    let d = `m 0 ${H}`;
    pts.forEach((v, i) => { d += ` l ${(i / N * W).toFixed(1)} ${(base - (v + shift) * amp - amp * 0.4).toFixed(1)}`; });
    d += ` l ${W} ${H} l 0 ${H}`;
    if (water) d = d.replace(new RegExp(`l 0 ${H}$`), `l 0 ${H}`);
    add(10 + L * 2, `\\1c${assC(col)}\\blur${(t < 0.5 ? 2.5 * (1 - t) : 0.8).toFixed(1)}`, d);
    // mist band in front of the layer
    if (L < layers - 1) {
      const my = base - amp * 0.2;
      add(11 + L * 2, `\\1c${assC(mix(s.sky[2], "ffffff", 0.25))}\\1a&H${(0xd0 + Math.floor(r() * 0x18)).toString(16)}&\\blur${Math.round(H / 18)}`,
        `m 0 ${(my - H * 0.03).toFixed(0)} l ${W} ${(my - H * 0.05).toFixed(0)} l ${W} ${(my + H * 0.06).toFixed(0)} l 0 ${(my + H * 0.07).toFixed(0)}`);
    }
    // pine trees on the nearest ridge
    if (s.trees && L === layers - 1 && !water) {
      for (let i = 0; i < N; i += 1 + Math.floor(r() * 3)) {
        if (r() > 0.55) continue;
        const x = (i / N) * W, y = base - (pts[i] + shift) * amp - amp * 0.4;
        const h = H * (0.03 + r() * 0.06), w = h * 0.32;
        let tree = `m ${x.toFixed(1)} ${(y - h).toFixed(1)}`;
        for (let k = 0; k < 4; k++) {
          const yy = y - h + (h * (k + 1)) / 4, ww = w * (0.45 + k * 0.2);
          tree += ` l ${(x + ww).toFixed(1)} ${yy.toFixed(1)} l ${(x + ww * 0.35).toFixed(1)} ${(yy - h * 0.06).toFixed(1)}`;
        }
        tree += ` l ${(x + w * 0.08).toFixed(1)} ${(y + 4).toFixed(1)} l ${(x - w * 0.08).toFixed(1)} ${(y + 4).toFixed(1)}`;
        for (let k = 3; k >= 0; k--) {
          const yy = y - h + (h * (k + 1)) / 4, ww = w * (0.45 + k * 0.2);
          tree += ` l ${(x - ww * 0.35).toFixed(1)} ${(yy - h * 0.06).toFixed(1)} l ${(x - ww).toFixed(1)} ${yy.toFixed(1)}`;
        }
        add(10 + L * 2 + 1, `\\1c${assC(s.land[1])}\\blur0.6`, tree);
      }
    }
  }
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n` +
    `Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: S,Lyrics Yaldevi,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n[Events]\n` +
    `Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${ev.join("\n")}\n`;
}

const fp = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/**
 * Render the scene to a PNG (W×H). Sky = 3-stop vertical gradient (geq), then vector layers,
 * then (for lake / sea) a mirrored, softened reflection below the horizon, then light grain.
 */
export async function renderScene(s: SceneSpec, W: number, H: number, outPng: string): Promise<string> {
  const dir = path.dirname(outPng);
  const assPath = path.join(dir, `scene-${s.seed}.ass`);
  await fs.writeFile(assPath, sceneAss(W, H, s));
  const [t, m, h] = s.sky.map(hex);
  const water = s.terrain === "lake" || s.terrain === "sea";
  const hy = Math.round(H * (water ? 0.71 : 0.72));
  // smoothstep-ish 3-stop gradient: top→middle (0..0.55·horizon) → horizon colour
  const ch = (i: number) => {
    const a = t[i], b = m[i], c = h[i];
    return `'if(lt(Y,${Math.round(hy * 0.55)}),${a}+(${b - a})*pow(Y/${Math.round(hy * 0.55)},1.2),${b}+(${c - b})*min(1,pow((Y-${Math.round(hy * 0.55)})/${Math.round(hy * 0.5)},1.4)))'`;
  };
  const sky = `geq=r=${ch(0)}:g=${ch(1)}:b=${ch(2)}`;
  let chain = `[0:v]format=rgb24,${sky},format=yuv444p,ass='${fp(assPath)}'`;
  if (water) {
    chain += `,split[top][ref];[ref]crop=${W}:${H - hy}:0:${hy - (H - hy)},vflip,gblur=sigma=${(H / 300).toFixed(1)}:sigmaV=${(H / 90).toFixed(1)},eq=brightness=-0.07:saturation=0.9[r];[top][r]overlay=0:${hy}`;
    // thin horizon highlight
    chain += `,drawbox=x=0:y=${hy - 1}:w=${W}:h=2:color=white@0.12:t=fill`;
  }
  chain += `,noise=alls=3:allf=u,format=rgb24[o]`;
  await ffmpeg(["-f", "lavfi", "-i", `color=black:s=${W}x${H}:d=0.04`, "-filter_complex", chain, "-map", "[o]", "-frames:v", "1", outPng]);
  return outPng;
}

/** "Dreamy" background: deep base colour with huge, very soft light blobs (calm wallpaper feel). */
export async function renderDreamy(palette: { c0: string; c1: string; c2: string; highlight: string }, seed: number, W: number, H: number, outPng: string): Promise<string> {
  const r = rng(seed * 17 + 3);
  const ev: string[] = [];
  const cols = [palette.c1, palette.c2, palette.highlight, palette.c2, palette.c1, palette.c2];
  cols.forEach((col, i) => {
    const R = H * (0.35 + r() * 0.35);
    const alpha = i === 2 ? 0x90 : 0x30 + Math.floor(r() * 0x38);
    ev.push(`Dialogue: ${i},0:00:00.00,0:00:10.00,S,,0,0,0,,{\\an5\\pos(${(r() * W).toFixed(0)},${(H * (0.2 + r() * 0.8)).toFixed(0)})\\p1\\bord0\\shad0\\1c${assC(col)}\\1a&H${alpha.toString(16)}&\\blur${Math.round(R * 0.6)}}${circle(R)}`);
  });
  const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n` +
    `Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: S,Lyrics Yaldevi,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n[Events]\n` +
    `Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${ev.join("\n")}\n`;
  const assPath = path.join(path.dirname(outPng), `dreamy-${seed}.ass`);
  await fs.writeFile(assPath, ass);
  await ffmpeg(["-f", "lavfi", "-i", `color=0x${palette.c0}:s=${W}x${H}:d=0.04`, "-vf",
    `format=yuv444p,ass='${fp(assPath)}',gblur=sigma=${Math.round(H / 40)},noise=alls=3:allf=u,format=rgb24`, "-frames:v", "1", outPng]);
  return outPng;
}
