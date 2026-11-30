import type { LyricLine } from "./lyrics.js";
import type { VideoStyle } from "./style.js";
import { fitLine } from "./textmeasure.js";

/**
 * Design rules (premium lyrics-channel look):
 *  - clean white text, NO hard outlines — a soft blurred shadow layer underneath instead
 *  - current line bold & bright, previous/next lines smaller & translucent
 *  - edge-less soft darkening behind the lyrics (never a visible box)
 *  - NEVER letter-spacing on Sinhala text: libass then shapes glyph-by-glyph and breaks the letters.
 *    Letter-spacing is only used on Latin-only labels (Poppins).
 */

/** "#RRGGBB" → ASS "&HAABBGGRR" (alpha 00 = opaque, FF = invisible) */
export function assColor(hex: string, alpha = 0): string {
  const h = hex.replace("#", "");
  return `&H${alpha.toString(16).padStart(2, "0")}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}
const c = (hex: string) => { const h = hex.replace("#", ""); return `&H${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}&`.toUpperCase(); };
const a = (alpha: number) => `&H${alpha.toString(16).padStart(2, "0").toUpperCase()}&`;

function ts(t: number): string {
  if (t < 0) t = 0;
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}
export const esc = (s: string) => s.replace(/[{}\\]/g, "").replace(/\s+/g, " ").trim();
const hasSinhala = (s: string) => /[඀-෿]/.test(s);

function circle(r: number): string {
  // drawn inside 0..2r so libass centres it correctly with \an5
  const k = +(0.5523 * r).toFixed(1), R = +r.toFixed(1), D = +(2 * r).toFixed(1);
  return `m ${R} 0 b ${+(R + k).toFixed(1)} 0 ${D} ${+(R - k).toFixed(1)} ${D} ${R} b ${D} ${+(R + k).toFixed(1)} ${+(R + k).toFixed(1)} ${D} ${R} ${D} b ${+(R - k).toFixed(1)} ${D} 0 ${+(R + k).toFixed(1)} 0 ${R} b 0 ${+(R - k).toFixed(1)} ${+(R - k).toFixed(1)} 0 ${R} 0`;
}
function ellipse(w: number, h: number): string {
  const rx = w / 2, ry = h / 2, kx = 0.5523 * rx, ky = 0.5523 * ry;
  const f = (n: number) => n.toFixed(1);
  return `m ${f(rx)} 0 b ${f(rx + kx)} 0 ${f(w)} ${f(ry - ky)} ${f(w)} ${f(ry)} b ${f(w)} ${f(ry + ky)} ${f(rx + kx)} ${f(h)} ${f(rx)} ${f(h)} b ${f(rx - kx)} ${f(h)} 0 ${f(ry + ky)} 0 ${f(ry)} b 0 ${f(ry - ky)} ${f(rx - kx)} 0 ${f(rx)} 0`;
}
function rect(w: number, h: number, rad = 0): string {
  if (!rad) return `m 0 0 l ${w} 0 l ${w} ${h} l 0 ${h}`;
  const r = rad, k = +(r * 0.45).toFixed(1);
  return `m ${r} 0 l ${w - r} 0 b ${w - k} 0 ${w} ${k} ${w} ${r} l ${w} ${h - r} b ${w} ${h - k} ${w - k} ${h} ${w - r} ${h} ` +
    `l ${r} ${h} b ${k} ${h} 0 ${h - k} 0 ${h - r} l 0 ${r} b 0 ${k} ${k} 0 ${r} 0`;
}

function header(W: number, H: number, styles: string[]): string {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join("\n")}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}
/** text style — spacing is always 0 except for Latin-only label styles */
const sty = (name: string, font: string, size: number, primary: string, secondary: string, bold: number, align = 5, spacing = 0) =>
  `Style: ${name},${font},${size},${primary},${secondary},&H00000000,&H00000000,${bold},0,0,0,100,100,${spacing},0,1,0,0,${align},40,40,40,1`;

/** Two layers: a soft blurred dark copy (shadow/glow) + the clean text on top. */
function softText(ev: string[], layer: number, t0: number, t1: number, style: string, tags: string, text: string, H: number, shadowAlpha = 0x70) {
  ev.push(`Dialogue: ${layer},${ts(t0)},${ts(t1)},${style},,0,0,0,,{${tags}\\bord${Math.max(2, Math.round(H / 140))}\\3c&H000000&\\3a${a(shadowAlpha)}\\1a&HFF&\\blur${Math.round(H / 50)}}${text}`);
  ev.push(`Dialogue: ${layer + 1},${ts(t0)},${ts(t1)},${style},,0,0,0,,{${tags}}${text}`);
}

export interface LyricsAssInput {
  W: number; H: number;
  lines: LyricLine[];
  style: VideoStyle;
  duration: number;
  song: { title: string; singer: string; lyricist: string; composer: string; label_owner: string; required_credit: string };
  brand: { primary: string; accent: string; watermark: string };
  infoCard: boolean;
  endScreen?: boolean;
}
export interface AssReport { fitted: { text: string; size: number; width: number }[]; missing: string[]; maxWidth: number }

export function buildLyricsAss(inp: LyricsAssInput): { ass: string; report: AssReport } {
  const { W, H, lines, style: st, duration } = inp;
  const font = st.font;
  const curSize = Math.round(H * 0.095), dimSize = Math.round(H * 0.06), minSize = Math.round(H * 0.06);
  const maxW = W * 0.82;
  const cx = W / 2;
  const cy = st.layout === "center" ? H * 0.52 : H * 0.62;
  const gap = H * 0.13;
  const hi = st.palette.highlight;

  const styles = [
    sty("Cur", font, curSize, assColor("FFFFFF"), assColor("FFFFFF", 0x9a), 1),
    sty("Dim", font, dimSize, assColor("FFFFFF", 0x88), assColor("FFFFFF", 0x88), 0),
    sty("Title", font, Math.round(H * 0.12), assColor("FFFFFF"), assColor("FFFFFF"), 1),
    sty("Sub", font, Math.round(H * 0.05), assColor("FFFFFF", 0x30), assColor("FFFFFF"), 0),
    sty("Small", font, Math.round(H * 0.03), assColor("FFFFFF", 0x50), assColor("FFFFFF"), 0, 7),
    sty("Label", "Lyrics Poppins", Math.round(H * 0.022), assColor(hi), assColor(hi), 1, 5, Math.round(H * 0.008)),
    sty("Shape", font, 20, assColor("000000"), assColor("000000"), 0, 7),
    sty("ES", "Lyrics Poppins", 30, assColor("FFFFFF"), assColor("FFFFFF"), 1, 5),
  ];
  const ev: string[] = [];
  const report: AssReport = { fitted: [], missing: [], maxWidth: maxW };

  const fitted = lines.map((l) => {
    const f = fitLine(esc(l.text), font, true, curSize, maxW, minSize);
    const d = fitLine(esc(l.text), font, false, dimSize, maxW, Math.round(dimSize * 0.75));
    report.fitted.push({ text: f.text, size: f.size, width: f.width });
    report.missing.push(...f.missing);
    return { ...l, cur: f, dim: d };
  });

  // soft, edge-less darkening behind the lyric area (fades in with the first line)
  if (lines.length) {
    const t0 = Math.max(0, lines[0].start - 1.5);
    const ew = W * 1.15, eh = H * 0.62;
    ev.push(`Dialogue: 0,${ts(t0)},${ts(duration)},Shape,,0,0,0,,{\\an5\\pos(${cx},${cy})\\p1\\1c&H000000&\\1a&HA8&\\blur${Math.round(H / 7)}\\fad(1500,1200)}${ellipse(ew, eh)}`);
  }

  fitted.forEach((l, i) => {
    const dur = l.end - l.start;
    const fs = l.cur.size !== curSize ? `\\fs${l.cur.size}` : "";
    let anim = `\\pos(${cx},${cy})\\fad(280,220)`;
    let body = l.cur.text;
    switch (st.animation) {
      case "rise": anim = `\\move(${cx},${(cy + H * 0.022).toFixed(0)},${cx},${cy},0,420)\\fad(320,220)`; break;
      case "focus": anim = `\\pos(${cx},${cy})\\fad(250,220)\\blur5\\t(0,450,\\blur0)`; break;
      case "karaoke": {
        const words = l.cur.text.split(" ");
        const singTime = Math.min(dur * 0.9, 1.2 + l.text.length * 0.11);
        const total = words.reduce((s, w) => s + w.replace("\\N", "").length, 0) || 1;
        body = words.map((w) => `{\\kf${Math.max(8, Math.round((w.replace("\\N", "").length / total) * singTime * 100))}}${w}`).join(" ");
        break;
      }
    }
    softText(ev, 4, l.start, l.end, "Cur", `${anim}${fs}`, body, H, 0x60);
    const prev = fitted[i - 1], next = fitted[i + 1];
    if (prev && l.start - prev.end < 4) {
      ev.push(`Dialogue: 3,${ts(l.start)},${ts(l.end)},Dim,,0,0,0,,{\\pos(${cx},${(cy - gap).toFixed(0)})\\fad(150,0)${prev.dim.size !== dimSize ? `\\fs${prev.dim.size}` : ""}}${prev.dim.text}`);
    }
    if (next && next.start - l.end < 4) {
      ev.push(`Dialogue: 3,${ts(l.start)},${ts(l.end)},Dim,,0,0,0,,{\\pos(${cx},${(cy + gap).toFixed(0)})\\fad(150,0)${next.dim.size !== dimSize ? `\\fs${next.dim.size}` : ""}}${next.dim.text}`);
    }
    // instrumental gap → three softly pulsing dots
    const gapLen = (next ? next.start : duration) - l.end;
    if (gapLen > 5) {
      const g0 = l.end + 0.5, g1 = (next ? next.start : duration) - 0.6;
      [-1, 0, 1].forEach((k, j) => {
        const p = 1400, off = j * 250;
        ev.push(`Dialogue: 3,${ts(g0)},${ts(g1)},Shape,,0,0,0,,{\\an5\\pos(${(cx + k * H * 0.028).toFixed(0)},${cy})\\p1\\1c&HFFFFFF&\\1a&H60&\\blur1.5\\fad(600,400)` +
          Array.from({ length: Math.min(60, Math.ceil(((g1 - g0) * 1000) / p)) }, (_, n) => `\\t(${n * p + off},${n * p + off + p / 2},\\1a&HC0&)\\t(${n * p + off + p / 2},${(n + 1) * p + off},\\1a&H40&)`).join("") +
          `}${circle(Math.round(H / 170))}`);
      });
    }
  });

  // ---- title card ----
  const first = lines[0]?.start ?? 8;
  const titleFit = fitLine(esc(inp.song.title), font, true, Math.round(H * 0.12), W * 0.8, Math.round(H * 0.07));
  report.missing.push(...titleFit.missing);
  if (inp.infoCard && first >= 5.5) {
    const t0 = 0.6, t1 = Math.min(first - 0.6, 9);
    const tr = st.transition === "rise" ? (y: number) => `\\move(${cx},${(y + H * 0.02).toFixed(0)},${cx},${y.toFixed(0)},0,700)`
      : (y: number) => `\\pos(${cx},${y.toFixed(0)})${st.transition === "focus" ? "\\blur6\\t(0,700,\\blur0)" : ""}`;
    const y0 = H * 0.36;
    ev.push(`Dialogue: 7,${ts(t0)},${ts(t1)},Label,,0,0,0,,{${tr(y0 - H * 0.1)}\\fad(700,500)}SINHALA LYRICS`);
    softText(ev, 7, t0 + 0.15, t1, "Title", `${tr(y0)}\\fad(700,500)${titleFit.size !== Math.round(H * 0.12) ? `\\fs${titleFit.size}` : ""}`, titleFit.text, H, 0x70);
    ev.push(`Dialogue: 7,${ts(t0 + 0.35)},${ts(t1)},Shape,,0,0,0,,{\\an5\\pos(${cx},${(y0 + H * 0.085).toFixed(0)})\\p1\\1c${c(hi)}\\1a&H30&\\fad(700,500)}${rect(Math.round(H * 0.11), Math.max(2, Math.round(H / 400)))}`);
    softText(ev, 7, t0 + 0.4, t1, "Sub", `${tr(y0 + H * 0.15)}\\fad(700,500)`, esc(inp.song.singer), H, 0x80);
    const credits = [inp.song.lyricist && `පද: ${esc(inp.song.lyricist)}`, inp.song.composer && `සංගීතය: ${esc(inp.song.composer)}`].filter(Boolean).join("   •   ");
    if (credits) softText(ev, 7, t0 + 0.6, t1, "Sub", `${tr(y0 + H * 0.22)}\\fad(700,500)\\fs${Math.round(H * 0.03)}\\1a&H28&`, credits, H, 0x50);
  } else if (inp.infoCard) {
    ev.push(`Dialogue: 7,${ts(0.5)},${ts(7)},Small,,0,0,0,,{\\an7\\pos(${W * 0.04},${H * 0.05})\\fad(600,600)\\fs${Math.round(H * 0.036)}\\1a&H10&\\b1}${esc(inp.song.title)}`);
    ev.push(`Dialogue: 7,${ts(0.7)},${ts(7)},Small,,0,0,0,,{\\an7\\pos(${W * 0.04},${H * 0.05 + H * 0.05})\\fad(600,600)}${esc(inp.song.singer)}`);
  }

  // small persistent "title · singer" bottom-left after the intro
  const tag = `${esc(inp.song.title)}  ·  ${esc(inp.song.singer)}`;
  ev.push(`Dialogue: 2,${ts(Math.max(first, 6))},${ts(Math.max(first + 1, duration - 7.5))},Small,,0,0,0,,{\\an1\\pos(${W * 0.035},${H * 0.955})\\1a&H90&\\fs${Math.round(H * 0.026)}\\fad(1200,800)}${tag}`);

  // license credit at the end + small watermark
  const credit = [inp.song.label_owner && `Used with permission from ${esc(inp.song.label_owner)}`, esc(inp.song.required_credit)].filter(Boolean).join("  ·  ");
  if (credit) ev.push(`Dialogue: 6,${ts(Math.max(0, duration - 7))},${ts(duration)},Small,,0,0,0,,{\\an2\\pos(${cx},${H * 0.955})\\fad(900,700)\\fs${Math.round(H * 0.026)}\\1a&H60&}${credit}`);
  if (inp.brand.watermark) {
    const wm = esc(inp.brand.watermark);
    ev.push(`Dialogue: 1,${ts(0)},${ts(duration)},${hasSinhala(wm) ? "Small" : "Label"},,0,0,0,,{\\an9\\pos(${W * 0.965},${H * 0.045})\\1c&HFFFFFF&\\1a&H90&\\fs${Math.round(H * 0.02)}}${hasSinhala(wm) ? wm : wm.toUpperCase()}`);
  }

  if (inp.endScreen) {
    const lastEnd = lines.length ? lines[lines.length - 1].end : 0;
    ev.push(...endScreenEvents(W, H, Math.max(lastEnd + 0.5, duration - 20), duration, hi, inp.brand.watermark || "our channel"));
  }
  const ass = header(W, H, styles) + ev.join("\n") + "\n";
  return { ass, report: { ...report, missing: [...new Set(report.missing)] } };
}

export interface MusicAssInput {
  W: number; H: number; duration: number; style: VideoStyle;
  track: { title: string; subtitle: string; artist: string };
  brand: { primary: string; accent: string; watermark: string };
  vizY: number; vizH: number;
  endScreen?: boolean;
}

/**
 * Overlay for instrumental / original-music videos (no lyrics):
 * elegant title card → "now playing" tag + thin progress bar; the spectrum visualizer itself is drawn by FFmpeg.
 */
export function buildMusicAss(inp: MusicAssInput): { ass: string; report: AssReport } {
  const { W, H, duration, style: st, track } = inp;
  const latin = !hasSinhala(track.title);
  const tFont = latin ? "Lyrics Poppins" : st.font;
  const hi = st.palette.highlight;
  const styles = [
    sty("Title", tFont, Math.round(H * (latin ? 0.085 : 0.11)), assColor("FFFFFF"), assColor("FFFFFF"), 1),
    sty("Sub", "Lyrics Poppins", Math.round(H * 0.03), assColor("FFFFFF", 0x40), assColor("FFFFFF"), 0, 5, latin ? Math.round(H * 0.004) : 0),
    sty("Label", "Lyrics Poppins", Math.round(H * 0.022), assColor(hi), assColor(hi), 1, 5, Math.round(H * 0.008)),
    sty("NP", tFont, Math.round(H * 0.034), assColor("FFFFFF", 0x10), assColor("FFFFFF"), 1, 1),
    sty("NPs", "Lyrics Poppins", Math.round(H * 0.022), assColor("FFFFFF", 0x60), assColor("FFFFFF"), 0, 1),
    sty("Shape", "Lyrics Poppins", 20, assColor("000000"), assColor("000000"), 0, 7),
    sty("ES", "Lyrics Poppins", 30, assColor("FFFFFF"), assColor("FFFFFF"), 1, 5),
  ];
  const ev: string[] = [];
  const report: AssReport = { fitted: [], missing: [], maxWidth: W * 0.8 };
  const cx = W / 2;
  const titleSize = Math.round(H * (latin ? 0.085 : 0.11));
  const tf = fitLine(esc(track.title), tFont, true, titleSize, W * 0.8, Math.round(titleSize * 0.6));
  report.fitted.push({ text: tf.text, size: tf.size, width: tf.width });
  report.missing.push(...tf.missing);
  const titleText = latin ? tf.text.toUpperCase() : tf.text;

  // soft darkening behind the centre (where the visualizer lives)
  ev.push(`Dialogue: 0,${ts(0)},${ts(duration)},Shape,,0,0,0,,{\\an5\\pos(${cx},${(inp.vizY + inp.vizH / 2).toFixed(0)})\\p1\\1c&H000000&\\1a&HB0&\\blur${Math.round(H / 7)}\\fad(1500,1500)}${ellipse(W * 1.1, H * 0.7)}`);

  // title card (first ~7 s)
  const t0 = 0.8, t1 = Math.min(8, duration * 0.3);
  const y0 = H * 0.42;
  const tr = st.transition === "rise" ? (y: number) => `\\move(${cx},${(y + H * 0.02).toFixed(0)},${cx},${y.toFixed(0)},0,800)` : (y: number) => `\\pos(${cx},${y.toFixed(0)})${st.transition === "focus" ? "\\blur8\\t(0,800,\\blur0)" : ""}`;
  ev.push(`Dialogue: 7,${ts(t0)},${ts(t1)},Label,,0,0,0,,{${tr(y0 - H * 0.1)}\\fad(800,600)}ORIGINAL MUSIC`);
  softText(ev, 7, t0 + 0.2, t1, "Title", `${tr(y0)}\\fad(800,600)${tf.size !== titleSize ? `\\fs${tf.size}` : ""}`, titleText, H, 0x70);
  ev.push(`Dialogue: 7,${ts(t0 + 0.4)},${ts(t1)},Shape,,0,0,0,,{\\an5\\pos(${cx},${(y0 + H * 0.08).toFixed(0)})\\p1\\1c${c(hi)}\\1a&H30&\\fad(800,600)}${rect(Math.round(H * 0.11), Math.max(2, Math.round(H / 400)))}`);
  softText(ev, 7, t0 + 0.5, t1, "Sub", `${tr(y0 + H * 0.14)}\\fad(800,600)`, latin ? esc(track.subtitle).toUpperCase() : esc(track.subtitle), H, 0x80);

  // now playing (bottom-left) + progress bar
  const np0 = t1 + 0.5;
  const bx = W * 0.04, by = H * 0.93, bw = W * 0.92, bh = Math.max(2, Math.round(H / 360));
  softText(ev, 6, np0, duration, "NP", `\\an1\\pos(${bx.toFixed(0)},${(by - H * 0.045).toFixed(0)})\\fad(1200,1000)`, latin ? esc(track.title).toUpperCase() : esc(track.title), H, 0x80);
  ev.push(`Dialogue: 6,${ts(np0)},${ts(duration)},NPs,,0,0,0,,{\\an1\\pos(${bx.toFixed(0)},${(by - H * 0.015).toFixed(0)})\\fad(1200,1000)}${esc(track.artist)}  ·  ${esc(track.subtitle)}`);
  ev.push(`Dialogue: 5,${ts(np0)},${ts(duration)},Shape,,0,0,0,,{\\an7\\pos(${bx.toFixed(0)},${by.toFixed(0)})\\p1\\1c&HFFFFFF&\\1a&HC8&\\fad(1200,1000)}${rect(Math.round(bw), bh)}`);
  // fill grows from where the song is at np0 to the end
  const startPct = Math.round((np0 / duration) * 100);
  ev.push(`Dialogue: 6,${ts(np0)},${ts(duration)},Shape,,0,0,0,,{\\an7\\pos(${bx.toFixed(0)},${by.toFixed(0)})\\p1\\1c${c(hi)}\\1a&H20&\\fscx${startPct}\\t(0,${Math.round((duration - np0) * 1000)},\\fscx100)\\fad(1200,1000)}${rect(Math.round(bw), bh)}`);

  if (inp.brand.watermark) {
    const wm = esc(inp.brand.watermark);
    ev.push(`Dialogue: 1,${ts(0)},${ts(duration)},Label,,0,0,0,,{\\an9\\pos(${W * 0.965},${H * 0.045})\\1c&HFFFFFF&\\1a&H90&\\fs${Math.round(H * 0.02)}${hasSinhala(wm) ? "\\fsp0" : ""}}${hasSinhala(wm) ? wm : wm.toUpperCase()}`);
  }
  if (inp.endScreen) ev.push(...endScreenEvents(W, H, Math.max(duration - 20, duration * 0.75), duration, hi, inp.brand.watermark || "our channel"));
  return { ass: header(W, H, styles) + ev.join("\n") + "\n", report: { ...report, missing: [...new Set(report.missing)] } };
}


/**
 * End screen (last 5–20 s): dims the scene and draws the layout YouTube's end-screen elements sit on
 * (video | subscribe | video). Positions match brand/nightwave-endscreen-template.png, scaled to W×H.
 * Returns [] if there is not at least 5 s free at the end.
 */
export function endScreenEvents(W: number, H: number, start: number, D: number, hi: string, channel: string): string[] {
  if (D - start < 5) return [];
  const k = W / 1920, s = (n: number) => Math.round(n * k), ev: string[] = [];
  const t0 = ts(start), t1 = ts(D);
  const shape = (layer: number, tags: string, d: string) => ev.push(`Dialogue: ${layer},${t0},${t1},Shape,,0,0,0,,{\\p1\\bord0\\shad0\\fad(900,0)${tags}}${d}`);
  shape(8, `\\an7\\pos(0,0)\\1c&H000000&\\1a&H78&`, rect(W, H));
  for (const x of [180, 1132]) {
    shape(9, `\\an7\\pos(${s(x)},${s(400)})\\1c&H000000&\\1a&HA0&`, rect(s(608), s(342), s(18)));
    // outline = slightly larger accent rect behind a dark rect
    shape(9, `\\an7\\pos(${s(x) - s(3)},${s(400) - s(3)})\\1c${c(hi)}\\1a&H50&`, rect(s(614), s(348), s(20)));
    shape(9, `\\an7\\pos(${s(x)},${s(400)})\\1c&H200C0A&\\1a&H18&`, rect(s(608), s(342), s(18)));
  }
  shape(9, `\\an5\\pos(${s(960)},${s(571)})\\1c${c(hi)}\\1a&H50&`, circle(s(125)));
  shape(9, `\\an5\\pos(${s(960)},${s(571)})\\1c&H200C0A&\\1a&H18&`, circle(s(122)));
  const txt = (layer: number, x: number, y: number, size: number, sp: number, alpha: string, text: string, color = "&HFFFFFF&") =>
    ev.push(`Dialogue: ${layer},${t0},${t1},ES,,0,0,0,,{\\an5\\pos(${s(x)},${s(y)})\\fs${s(size)}\\fsp${s(sp)}\\1c${color}\\1a${alpha}\\fad(900,0)}${text}`);
  txt(10, 960, 205, 64, 8, "&H00&", "THANKS FOR LISTENING");
  txt(10, 960, 282, 26, 8, "&H10&", `MORE ORIGINAL MUSIC FROM ${esc(channel).toUpperCase()}`, c(hi));
  txt(10, 484, 782, 22, 7, "&H50&", "WATCH NEXT");
  txt(10, 960, 782, 22, 7, "&H50&", "SUBSCRIBE");
  txt(10, 1436, 782, 22, 7, "&H50&", "BEST FOR YOU");
  return ev;
}

/** QC helper: lines containing Sinhala that would be drawn with letter-spacing (breaks shaping). */
export function sinhalaSpacingViolations(ass: string): string[] {
  const spacing = new Map<string, number>();
  for (const m of ass.matchAll(/^Style: ([^,]+),(?:[^,]*,){12}(-?[\d.]+),/gm)) spacing.set(m[1], parseFloat(m[2]));
  const bad: string[] = [];
  for (const m of ass.matchAll(/^Dialogue: [^,]*,[^,]*,[^,]*,([^,]*),(?:[^,]*,){5}(.*)$/gm)) {
    const [, styleName, text] = m;
    if (!hasSinhala(text)) continue;
    const fsp = text.match(/\\fsp(-?[\d.]+)/);
    if ((spacing.get(styleName) ?? 0) !== 0 || (fsp && parseFloat(fsp[1]) !== 0)) bad.push(text.replace(/\{[^}]*\}/g, "").slice(0, 40));
  }
  return bad;
}

/** Subtle animated particles: dust, fireflies, twinkling stars, snow or soft bokeh. */
export function buildParticlesAss(W: number, H: number, duration: number, st: VideoStyle): string {
  const styles = [sty("P", "Lyrics Yaldevi", 20, assColor("FFFFFF"), assColor("FFFFFF"), 0, 5)];
  const ev: string[] = [];
  let s = st.seed >>> 0 || 7;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  const u = H / 1080;
  const add = (t0: number, t1: number, tags: string, shape: string) => {
    if (t0 >= duration) return;
    ev.push(`Dialogue: 0,${ts(Math.max(0, t0))},${ts(Math.min(t1, duration))},P,,0,0,0,,{\\an5\\p1${tags}}${shape}`);
  };
  switch (st.particles) {
    case "dust":
      for (let t = -20; t < duration; t += 0.9) {
        const life = 16 + r() * 10, x = r() * W, y = r() * H;
        add(t, t + life, `\\move(${x.toFixed(0)},${y.toFixed(0)},${(x + (r() - 0.5) * 140 * u).toFixed(0)},${(y - (40 + r() * 120) * u).toFixed(0)})\\1c&HFFFFFF&\\1a&H${(0xa0 + Math.floor(r() * 0x40)).toString(16)}&\\blur${(1 + r() * 1.5).toFixed(1)}\\fad(3000,3000)`, circle(Math.max(1, (1 + r() * 2.2) * u)));
      }
      break;
    case "fireflies":
      for (let t = -20; t < duration; t += 1.6) {
        const life = 10 + r() * 8, x = r() * W, y = H * (0.45 + r() * 0.5);
        const per = 1200 + Math.floor(r() * 1400);
        const pulses = Array.from({ length: Math.ceil((life * 1000) / per) }, (_, n) => `\\t(${n * per},${n * per + per / 2},\\1a&HD0&)\\t(${n * per + per / 2},${(n + 1) * per},\\1a&H40&)`).join("");
        add(t, t + life, `\\move(${x.toFixed(0)},${y.toFixed(0)},${(x + (r() - 0.5) * 220 * u).toFixed(0)},${(y - (r() - 0.3) * 160 * u).toFixed(0)})\\1c&H8AE8FF&\\1a&H40&\\blur${(3 * u).toFixed(1)}\\fad(1500,1500)${pulses}`, circle(Math.max(2, 3.2 * u)));
      }
      break;
    case "stars":
      for (let i = 0; i < 60; i++) {
        const x = r() * W, y = r() * H * 0.5, per = 3 + r() * 5, sz = Math.max(1, (1 + r() * 1.6) * u);
        for (let t = r() * per; t < duration; t += per) {
          add(t, t + per, `\\pos(${x.toFixed(0)},${y.toFixed(0)})\\1c&HFFFFFF&\\1a&HFF&\\blur1\\t(0,${(per * 500).toFixed(0)},\\1a&H40&)\\t(${(per * 500).toFixed(0)},${(per * 1000).toFixed(0)},\\1a&HFF&)`, circle(sz));
        }
      }
      break;
    case "snow":
      for (let t = -14; t < duration; t += 0.45) {
        const life = 12 + r() * 8, x = r() * W, sz = (1.5 + r() * 3) * u;
        add(t, t + life, `\\move(${x.toFixed(0)},${(-20 * u).toFixed(0)},${(x + (r() - 0.5) * 200 * u).toFixed(0)},${(H + 20 * u).toFixed(0)})\\1c&HFFFFFF&\\1a&H${(0x70 + Math.floor(sz * 10)).toString(16)}&\\blur${(sz * 0.6).toFixed(1)}`, circle(sz));
      }
      break;
    case "bokeh":
      for (let t = -24; t < duration; t += 2.4) {
        const life = 20 + r() * 14, x = r() * W, y = r() * H;
        add(t, t + life, `\\move(${x.toFixed(0)},${y.toFixed(0)},${(x + (r() - 0.5) * W * 0.08).toFixed(0)},${(y - H * (0.03 + r() * 0.06)).toFixed(0)})\\1c${c(r() > 0.5 ? st.palette.highlight : "FFFFFF")}\\1a&H${(0xd8 + Math.floor(r() * 0x20)).toString(16)}&\\blur${Math.round((8 + r() * 14) * u)}\\fad(4000,4000)`, circle(Math.round((24 + r() * 60) * u)));
      }
      break;
    default:
      break;
  }
  return header(W, H, styles) + ev.join("\n") + "\n";
}

/** Thumbnail text layer (1280×720): full-bleed scene, soft dark fade, big clean title. */
export function buildThumbAss(st: VideoStyle, song: { title: string; singer: string }, hook: string, brand: { primary: string; accent: string }, label: { latin: string; sinhala: string } = { latin: "LYRICS", sinhala: "සිංහල" }) {
  const W = 1280, H = 720, font = !hasSinhala(song.title) ? "Lyrics Poppins" : st.font === "Lyrics Abhaya" ? "Lyrics Abhaya" : "Lyrics Yaldevi";
  if (!hasSinhala(song.title)) song = { ...song, title: song.title.toUpperCase() };
  const styles = [
    sty("T", font, 150, assColor("FFFFFF"), assColor("FFFFFF"), 1, 4),
    sty("S", font, 52, assColor("FFFFFF", 0x20), assColor("FFFFFF"), 0, 4),
    sty("H", font, 40, assColor(st.palette.highlight), assColor("FFFFFF"), 0, 4),
    sty("L", "Lyrics Poppins", 24, assColor("FFFFFF"), assColor("FFFFFF"), 1, 4, 6),
    sty("Shape", font, 20, assColor("000000"), assColor("000000"), 0, 7),
  ];
  const title = fitLine(esc(song.title), font, true, 160, W * 0.78, 96);
  const two = title.text.includes("\\N");
  const ty = two ? 300 : 330;
  const ev: string[] = [];
  const add = (l: number, st2: string, tags: string, text: string) => ev.push(`Dialogue: ${l},0:00:00.00,0:00:10.00,${st2},,0,0,0,,{${tags}}${text}`);
  // soft left-side darkening + bottom fade (no hard edges)
  add(0, "Shape", `\\an7\\pos(${-W * 0.3},${-H * 0.2})\\p1\\1c&H000000&\\1a&H78&\\blur140`, ellipse(W * 1.05, H * 1.4));
  add(0, "Shape", `\\an7\\pos(0,${H * 0.7})\\p1\\1c&H000000&\\1a&H80&\\blur80`, rect(W, H * 0.4));
  // label: "LYRICS" (Latin, letter-spaced) + "සිංහල" (Sinhala, never spaced)
  const pillW = 60 + label.latin.length * 21 + (label.sinhala ? 100 : 0);
  add(1, "Shape", `\\an7\\pos(72,112)\\p1\\1c${c(brand.primary)}\\1a&H10&`, rect(pillW, 48, 24));
  add(2, "L", `\\pos(96,136)`, label.latin);
  if (label.sinhala) add(2, "S", `\\pos(${96 + label.latin.length * 21 + 18},134)\\fs30\\b1\\1a&H00&`, label.sinhala);
  // title with soft shadow
  add(3, "T", `\\pos(66,${ty})\\fs${title.size}\\bord6\\3c&H000000&\\3a&H70&\\1a&HFF&\\blur22`, title.text);
  add(4, "T", `\\pos(66,${ty})\\fs${title.size}`, title.text);
  const sy = ty + (two ? title.size * 1.25 : title.size * 0.72) + 30;
  add(4, "Shape", `\\an7\\pos(72,${(sy - 34).toFixed(0)})\\p1\\1c${c(brand.accent)}`, rect(90, 4));
  add(4, "S", `\\pos(70,${sy.toFixed(0)})`, esc(song.singer));
  if (hook) add(4, "H", `\\pos(70,${(sy + 62).toFixed(0)})\\1a&H10&`, esc(hook));
  return { ass: header(W, H, styles) + ev.join("\n") + "\n", missing: title.missing };
}
