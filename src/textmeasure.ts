import fs from "node:fs";
import path from "node:path";
import * as hb from "harfbuzzjs";
import { config } from "./config.js";

const FILES: Record<string, string> = {
  "Lyrics Sans Sinhala|0": "LyricsSansSinhala-Regular.ttf",
  "Lyrics Sans Sinhala|1": "LyricsSansSinhala-Bold.ttf",
  "Lyrics Serif Sinhala|0": "LyricsSerifSinhala-Regular.ttf",
  "Lyrics Serif Sinhala|1": "LyricsSerifSinhala-Bold.ttf",
  "Lyrics Yaldevi|0": "LyricsYaldevi-Regular.ttf",
  "Lyrics Yaldevi|1": "LyricsYaldevi-Bold.ttf",
  "Lyrics Abhaya|0": "LyricsAbhaya-Regular.ttf",
  "Lyrics Abhaya|1": "LyricsAbhaya-Bold.ttf",
  "Lyrics Gemunu|0": "LyricsGemunu-Regular.ttf",
  "Lyrics Gemunu|1": "LyricsGemunu-Bold.ttf",
  "Lyrics Poppins|0": "LyricsPoppins-Regular.ttf",
  "Lyrics Poppins|1": "LyricsPoppins-Bold.ttf",
  "Playfair Display Italic|0": "PlayfairDisplay-Italic.ttf",
  "Playfair Display|0": "PlayfairDisplay.ttf",
};

const cache = new Map<string, { font: any; upem: number; k: number }>();

function load(family: string, bold: boolean) {
  const key = `${family}|${bold ? 1 : 0}`;
  let f = cache.get(key);
  if (!f) {
    const file = FILES[key];
    if (!file) throw new Error(`Unknown font ${key}`);
    const data = fs.readFileSync(path.join(config.fontsDir, file));
    const face = new (hb as any).Face(new (hb as any).Blob(data), 0);
    // libass scales a font so (OS/2 winAscent + winDescent) == font size → px per em = size * upem / (asc+desc)
    const os2 = data.indexOf(Buffer.from("OS/2"));
    let k = 0.674;
    if (os2 >= 0) {
      const off = data.readUInt32BE(os2 + 8);
      const winAsc = data.readUInt16BE(off + 74), winDesc = data.readUInt16BE(off + 76);
      if (winAsc + winDesc > 0) k = face.upem / (winAsc + winDesc);
    }
    f = { font: new (hb as any).Font(face), upem: face.upem, k };
    cache.set(key, f);
  }
  return f;
}

/**
 * Shape text with HarfBuzz (the same engine libass uses) and return its width at `fontSize` px,
 * plus any characters that have no glyph in the font (they would render as boxes).
 */
export function measure(text: string, family: string, bold: boolean, fontSize: number): { width: number; missing: string[] } {
  const { font, upem, k } = load(family, bold);
  const buf = new (hb as any).Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  (hb as any).shape(font, buf);
  const infos = buf.getGlyphInfos();
  const pos = buf.getGlyphPositions();
  const missing: string[] = [];
  const chars = [...text];
  infos.forEach((g: any) => {
    if (g.codepoint === 0) {
      // cluster is a UTF-16 index into the original text
      const ch = text.slice(g.cluster).codePointAt(0);
      if (ch && !/\s/.test(String.fromCodePoint(ch))) missing.push(String.fromCodePoint(ch));
    }
  });
  void chars;
  const adv = pos.reduce((a: number, p: any) => a + p.xAdvance, 0);
  // libass scales the font so ascender+descender = fontSize; calibrated against a real libass render of the merged Noto font
  return { width: (adv / upem) * fontSize * k, missing: [...new Set(missing)] };
}

/** Pick a font size (≤ base) so the line fits `maxWidth`; wrap into 2 lines if it would get too small. */
export function fitLine(text: string, family: string, bold: boolean, base: number, maxWidth: number, minSize: number) {
  const m = measure(text, family, bold, base);
  if (m.width <= maxWidth) return { text, size: base, width: m.width, missing: m.missing };
  const scaled = Math.floor((base * maxWidth) / m.width);
  if (scaled >= minSize) return { text, size: scaled, width: maxWidth, missing: m.missing };
  // wrap at the space nearest the middle
  const words = text.split(" ");
  let best = text, bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const d = Math.abs(a.length - b.length);
    if (d < bestDiff) { bestDiff = d; best = `${a}\\N${b}`; }
  }
  const parts = best.split("\\N");
  const w = Math.max(...parts.map((p) => measure(p, family, bold, base).width));
  const size = w <= maxWidth ? base : Math.max(Math.floor((base * maxWidth) / w), Math.floor(minSize * 0.8));
  const finalW = Math.max(...parts.map((p) => measure(p, family, bold, size).width));
  return { text: best, size, width: finalW, missing: m.missing };
}
