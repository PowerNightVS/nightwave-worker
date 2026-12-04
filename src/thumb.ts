/**
 * Mix thumbnails, designed to stand out at the small sizes YouTube shows them:
 * a punchy colour-graded picture with a soft bloom, a huge two-line title with glow, a script-font
 * tagline, a duration badge (top-left, away from YouTube's own timestamp), a glowing moon and floating notes.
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

/** Split a style name into two balanced lines, never ending line 1 on a small word ("Lofi / in Space"). */
export function splitTitle(name: string): [string, string] {
  const w = name.toUpperCase().split(/\s+/).filter(Boolean);
  if (w.length === 1) return [w[0], ""];
  let best: [string, string] = [w[0], w.slice(1).join(" ")], score = Infinity;
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(" "), b = w.slice(i).join(" ");
    // line 1 is drawn bigger, so it should be the shorter one
    const s = Math.max(a.length, b.length) + (STOP.has(w[i - 1].toLowerCase()) ? 6 : 0) + (a.length > b.length ? 5 : 0);
    if (s < score) { score = s; best = [a, b]; }
  }
  return best;
}

const circle = (r: number) => `m ${r} 0 b ${r * 1.552} 0 ${r * 2} ${r * 0.448} ${r * 2} ${r} b ${r * 2} ${r * 1.552} ${r * 1.552} ${r * 2} ${r} ${r * 2} b ${r * 0.448} ${r * 2} 0 ${r * 1.552} 0 ${r} b 0 ${r * 0.448} ${r * 0.448} 0 ${r} 0`;
const rrect = (w: number, h: number, r: number) =>
  `m ${r} 0 l ${w - r} 0 b ${w} 0 ${w} 0 ${w} ${r} l ${w} ${h - r} b ${w} ${h} ${w} ${h} ${w - r} ${h} l ${r} ${h} b 0 ${h} 0 ${h} 0 ${h - r} l 0 ${r} b 0 0 0 0 ${r} 0`;
const sparkle = (s: number) => `m ${s} 0 b ${s * 1.1} ${s * 0.9} ${s * 1.1} ${s * 0.9} ${s * 2} ${s} b ${s * 1.1} ${s * 1.1} ${s * 1.1} ${s * 1.1} ${s} ${s * 2} b ${s * 0.9} ${s * 1.1} ${s * 0.9} ${s * 1.1} 0 ${s} b ${s * 0.9} ${s * 0.9} ${s * 0.9} ${s * 0.9} ${s} 0`;
/** eighth note: oval head + stem + flag, about 60 px tall */
const note = () => `m 0 50 b 0 42 10 38 18 40 b 26 42 28 50 22 56 b 16 62 0 60 0 50 m 20 45 l 24 45 l 24 0 l 20 0 m 24 0 b 34 6 44 12 40 30 b 38 18 32 14 24 12`;

export function mixThumbAss(theme: Theme, badge: string, seed = 1) {
  const [l1, l2] = splitTitle(theme.name);
  const maxW = 720;
  // real text width (HarfBuzz, same shaping as libass) + letter spacing
  const fit = (t: string, max: number) => {
    const w = measure(t, "Lyrics Poppins", true, 100).width + t.length * 3;
    return Math.min(max, Math.floor((100 * maxW) / Math.max(1, w)));
  };
  const size1 = fit(l1, 230);
  const size2 = l2 ? Math.min(fit(l2, 150), Math.round(size1 * 0.8)) : 0;
  const block = size1 * 0.8 + (l2 ? size2 * 0.82 : 0) + 70;
  const x = 74, y1 = Math.round(380 - block / 2 - size1 * 0.12), y2 = y1 + size1 * 0.8;
  const ty = (l2 ? y2 + size2 * 0.86 : y1 + size1 * 0.92) + 6;
  const a1 = col(theme.accent ?? "#FFB86B"), a2 = col(theme.accent2 ?? "#7C5CFF");
  const night = theme.mood !== "happy";
  let s = seed >>> 0 || 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const ev: string[] = [];
  const add = (layer: number, style: string, tags: string, text: string) => ev.push(`Dialogue: ${layer},0:00:00.00,0:00:05.00,${style},,0,0,0,,{${tags}}${text}`);

  // legibility: soft dark wash behind the text side + colour glow behind the title
  add(0, "D", `\\an7\\pos(-380,-260)\\p1\\1c&H000000&\\1a&H58&\\blur150`, circle(560));
  add(0, "D", `\\an7\\pos(0,560)\\p1\\1c&H000000&\\1a&H70&\\blur70`, rrect(W, 220, 0));
  add(1, "D", `\\an7\\pos(10,${y1 - 120})\\p1\\1c${a2}\\1a&H88&\\blur90`, circle(300));

  // glowing crescent moon (night styles) or soft sun (happy styles), top-right
  if (night) {
    add(1, "D", `\\an7\\pos(1000,40)\\p1\\1c&HFFF4E6&\\1a&H90&\\blur60`, circle(120));
    add(2, "D", `\\an7\\pos(1040,80)\\p1\\1c&HFFF4E6&\\blur1.5\\iclip(m 1120 60 b 1170 60 1210 100 1210 150 b 1210 200 1170 240 1120 240 b 1070 240 1060 200 1060 150 b 1060 100 1070 60 1120 60)`, circle(80));
  } else {
    add(1, "D", `\\an7\\pos(990,30)\\p1\\1c&H9BE8FF&\\1a&H70&\\blur70`, circle(130));
    add(2, "D", `\\an7\\pos(1050,90)\\p1\\1c&HB5F0FF&\\blur3`, circle(70));
  }
  // floating notes + sparkles on the right
  for (let i = 0; i < 3; i++) {
    const nx = 900 + rnd() * 260, ny = 300 + rnd() * 260, rot = -20 + rnd() * 40, sc = 70 + rnd() * 50;
    add(2, "D", `\\an7\\pos(${nx.toFixed(0)},${ny.toFixed(0)})\\p1\\frz${rot.toFixed(0)}\\fscx${sc.toFixed(0)}\\fscy${sc.toFixed(0)}\\1c${a1}\\1a&H60&\\blur10`, note());
    add(3, "D", `\\an7\\pos(${nx.toFixed(0)},${ny.toFixed(0)})\\p1\\frz${rot.toFixed(0)}\\fscx${sc.toFixed(0)}\\fscy${sc.toFixed(0)}\\1c&HFFFFFF&\\1a&H18&\\blur0.8`, note());
  }
  for (let i = 0; i < 9; i++) {
    const sx = 620 + rnd() * 640, sy = 30 + rnd() * 640, sz = 4 + rnd() * 9;
    add(2, "D", `\\an7\\pos(${sx.toFixed(0)},${sy.toFixed(0)})\\p1\\1c&HFFFFFF&\\1a&H${(0x10 + Math.floor(rnd() * 0x50)).toString(16)}&\\blur1`, sparkle(sz));
  }

  // badge, top-left (YouTube puts its own timestamp bottom-right)
  const bw = 44 + measure(badge, "Lyrics Poppins", true, 34).width + badge.length * 4;
  add(3, "D", `\\an7\\pos(${x},64)\\p1\\1c${a1}\\blur0.6`, rrect(bw, 62, 31));
  add(4, "B", `\\an4\\pos(${x + 22},95)\\1c&H1A1022&`, clean(badge));

  // title: glow pass + crisp pass, slightly tilted for energy
  const tilt = "\\frz2";
  add(4, "T", `\\an7\\pos(${x},${y1})\\fs${size1}${tilt}\\1c${a1}\\3c${a1}\\bord10\\blur26\\1a&H40&\\3a&H70&`, clean(l1));
  add(5, "T", `\\an7\\pos(${x},${y1})\\fs${size1}${tilt}\\1c${a1}\\3c&H1A1022&\\bord5\\shad0`, clean(l1));
  if (l2) {
    add(4, "T", `\\an7\\pos(${x + 4},${y2.toFixed(0)})\\fs${size2}${tilt}\\1c&HFFFFFF&\\3c${a2}\\bord10\\blur24\\1a&H40&\\3a&H60&`, clean(l2));
    add(5, "T", `\\an7\\pos(${x + 4},${y2.toFixed(0)})\\fs${size2}${tilt}\\1c&HFFFFFF&\\3c&H1A1022&\\bord5`, clean(l2));
  }
  // script-font tagline
  add(5, "S", `\\an7\\pos(${x + 8},${ty.toFixed(0)})${tilt}\\1c&HFFFFFF&\\3c${a2}\\bord3\\blur2`, clean(/beats|hop|synth/i.test(theme.tag) ? theme.tag : `${theme.tag} beats`));

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: D,Lyrics Poppins,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: T,Lyrics Poppins,150,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,3,0,1,5,0,7,0,0,0,1
Style: B,Lyrics Poppins,34,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,4,0,1,0,0,4,0,0,0,1
Style: S,Pacifico,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  return header + ev.join("\n") + "\n";
}

/** Grade the picture (colour pop + bloom), then draw the design on top. */
export async function makeMixThumbnail(bg: string, theme: Theme, badge: string, dir: string, out: string, seed?: number) {
  const assPath = path.join(dir, "thumb-mix.ass");
  await fs.writeFile(assPath, mixThumbAss(theme, badge, seed));
  await ffmpeg(["-i", bg, "-filter_complex",
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},eq=saturation=1.32:contrast=1.08:brightness=0.035,split[a][b];` +
    `[b]gblur=sigma=22[g];[a][g]blend=all_mode=screen:all_opacity=0.32,vignette=angle=PI/4.5,` +
    `ass='${fpath(assPath)}':fontsdir='${fpath(config.fontsDir)}',unsharp=5:5:0.6[out]`,
    "-map", "[out]", "-frames:v", "1", "-q:v", "2", out]);
  return out;
}
