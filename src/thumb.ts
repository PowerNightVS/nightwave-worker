/**
 * Mix thumbnails in the style of the big lofi channels: the illustration is the star and fills the frame,
 * with a small amount of elegant text: a spaced-out label, the style name in an italic serif, and a thin
 * accent line. No outlines, stickers or clutter — soft shadows and a gentle gradient keep the text readable.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { ffmpeg } from "./ffmpeg.js";
import type { Theme } from "./mix.js";
import { measure } from "./textmeasure.js";

const W = 1280, H = 720;
const fpath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
const clean = (s: string) => s.replace(/[{}\\]/g, "");
/** "#RRGGBB" → ASS "&HBBGGRR&" */
const col = (hex: string) => { const h = hex.replace("#", ""); return `&H${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}&`.toUpperCase(); };
const STOP = new Set(["in", "of", "the", "a", "an", "on", "at", "to", "and"]);
const rect = (w: number, h: number) => `m 0 0 l ${w} 0 l ${w} ${h} l 0 ${h}`;

/** Split a long style name into two balanced lines, never ending line 1 on a small word. */
export function splitTitle(name: string): [string, string] {
  const w = name.split(/\s+/).filter(Boolean);
  if (w.length < 3) return [name, ""];
  let best: [string, string] = [name, ""], score = Infinity;
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(" "), b = w.slice(i).join(" ");
    const s = Math.abs(a.length - b.length) + (STOP.has(w[i - 1].toLowerCase()) ? 8 : 0);
    if (s < score) { score = s; best = [a, b]; }
  }
  return best;
}

export function mixThumbAss(theme: Theme, badge: string) {
  const name = theme.name.replace(/\bA\.M\b/i, "a.m.");
  const oneLine = measure(name, "Playfair Display Italic", false, 100).width;
  // one line if it fits nicely at a big size, otherwise two balanced lines
  const [l1, l2] = oneLine * 1.32 <= 760 ? [name, ""] : splitTitle(name);
  const widest = Math.max(...[l1, l2].filter(Boolean).map((t) => measure(t, "Playfair Display Italic", false, 100).width));
  const size = Math.max(84, Math.min(150, Math.floor((100 * 740) / widest)));
  const accent = col(theme.accent ?? "#FFB86B");
  const label = clean(`${theme.tag.toUpperCase()}  ·  ${badge.toUpperCase()}`);
  const x = 78;
  const lineH = size * 1.02;
  const bottom = 640;
  const ruleY = bottom - 8;
  const titleBottom = ruleY - 26;
  const t2y = titleBottom, t1y = l2 ? titleBottom - lineH : titleBottom;
  const labelY = t1y - size * 0.98 - 18;

  const ev: string[] = [];
  const add = (layer: number, style: string, tags: string, text: string) => ev.push(`Dialogue: ${layer},0:00:00.00,0:00:05.00,${style},,0,0,0,,{${tags}}${text}`);
  // gentle gradient from the bottom-left so the text reads on any picture
  add(0, "D", `\\an7\\pos(-200,${H - 420})\\p1\\1c&H0A0610&\\1a&H38&\\blur120`, rect(1150, 560));
  add(0, "D", `\\an7\\pos(-100,${H - 200})\\p1\\1c&H0A0610&\\1a&H60&\\blur60`, rect(W + 200, 300));
  // label (spaced capitals, in the style colour)
  add(2, "L", `\\an1\\pos(${x + 4},${labelY.toFixed(0)})\\1c&H000000&\\1a&H30&\\bord6\\3c&H000000&\\3a&H70&\\blur10`, label);
  add(3, "L", `\\an1\\pos(${x + 4},${labelY.toFixed(0)})\\1c${accent}`, label);
  // title: soft shadow + crisp white italic serif
  const title = (y: number, t: string) => {
    add(2, "T", `\\an1\\pos(${x + 3},${(y + 6).toFixed(0)})\\fs${size}\\1c&H000000&\\1a&H48&\\blur16`, clean(t));
    add(3, "T", `\\an1\\pos(${x},${y.toFixed(0)})\\fs${size}\\1c&HFFFFFF&`, clean(t));
  };
  title(t1y, l1);
  if (l2) title(t2y, l2);
  // thin accent rule + small channel-style caption
  add(3, "D", `\\an7\\pos(${x + 6},${ruleY})\\p1\\1c${accent}\\blur0.6`, rect(120, 4));
  add(3, "C", `\\an4\\pos(${x + 146},${ruleY + 2})\\1c&HFFFFFF&\\1a&H30&`, clean(theme.uses.replaceAll(" / ", "  ·  ")));

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: D,Lyrics Poppins,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: T,Playfair Display,130,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,1,0,0,100,100,0,0,1,0,0,1,0,0,0,1
Style: L,Lyrics Poppins,34,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,7,0,1,0,0,1,0,0,0,1
Style: C,Lyrics Poppins,30,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,3,0,1,0,0,4,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  return header + ev.join("\n") + "\n";
}

/** Light grade (the art already looks good), then the text on top. */
export async function makeMixThumbnail(bg: string, theme: Theme, badge: string, dir: string, out: string, _seed?: number) {
  const assPath = path.join(dir, "thumb-mix.ass");
  await fs.writeFile(assPath, mixThumbAss(theme, badge));
  await ffmpeg(["-i", bg, "-vf",
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},eq=saturation=1.12:contrast=1.04,vignette=angle=PI/6,` +
    `ass='${fpath(assPath)}':fontsdir='${fpath(config.fontsDir)}',unsharp=3:3:0.4`,
    "-frames:v", "1", "-q:v", "2", out]);
  return out;
}
