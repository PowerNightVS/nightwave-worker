export interface LyricLine {
  start: number; // seconds from song start
  end: number;
  text: string;
}

const TIME_RE = /\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

/** Parse LRC text ("[01:23.45] line"). Supports several timestamps per line. */
export function parseLrc(lrc: string): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_RE)];
    if (!stamps.length) continue;
    const text = raw.replace(TIME_RE, "").trim();
    for (const s of stamps) {
      const sec = parseInt(s[1], 10) * 60 + parseFloat(s[2].replace(":", "."));
      out.push({ start: sec, text });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Turn timed lines into display windows. Empty text lines act as "instrumental" markers.
 * A line stays on screen until the next line starts, but at most `maxHold` seconds.
 */
export function toLines(timed: { start: number; text: string }[], audioDuration: number, maxHold = 9): LyricLine[] {
  const lines: LyricLine[] = [];
  for (let i = 0; i < timed.length; i++) {
    const t = timed[i];
    if (!t.text) continue;
    const next = timed[i + 1]?.start ?? audioDuration;
    const est = 2.5 + t.text.length * 0.12;
    const end = Math.min(next, t.start + Math.max(maxHold, est), audioDuration);
    lines.push({ start: t.start, end: Math.max(end, t.start + 0.4), text: t.text });
  }
  return lines;
}

const SINHALA = /[඀-෿]/g;
const LATIN = /[A-Za-z]/g;

/** Lyrics must be in Sinhala script, not "Singlish" (English letters). */
export function sinhalaCheck(lines: string[]): { ok: boolean; sinhalaRatio: number; problems: string[] } {
  const all = lines.join(" ");
  const si = (all.match(SINHALA) ?? []).length;
  const la = (all.match(LATIN) ?? []).length;
  const ratio = si + la === 0 ? 0 : si / (si + la);
  const problems: string[] = [];
  if (si === 0) problems.push("No Sinhala letters found in the lyrics.");
  else if (ratio < 0.8) problems.push(`Only ${(ratio * 100).toFixed(0)}% of letters are Sinhala — lyrics look like they are written in English letters.`);
  lines.forEach((l, i) => {
    if (/[�]/.test(l)) problems.push(`Line ${i + 1} contains a broken character (�).`);
    // a Sinhala vowel sign or virama with no consonant before it = broken text
    if (/(^|[\s])[්-ෟ]/.test(l)) problems.push(`Line ${i + 1} starts with a loose vowel sign: "${l.slice(0, 30)}"`);
  });
  return { ok: problems.length === 0, sinhalaRatio: ratio, problems };
}

/** Basic sync sanity checks. */
export function syncCheck(timed: { start: number; text: string }[], audioDuration: number): string[] {
  const p: string[] = [];
  const withText = timed.filter((t) => t.text);
  if (withText.length < 3) p.push("Fewer than 3 timed lyric lines — sync the lyrics first.");
  for (let i = 1; i < timed.length; i++) if (timed[i].start < timed[i - 1].start) p.push(`Timestamps go backwards at line ${i + 1}.`);
  const last = withText[withText.length - 1];
  if (last && last.start > audioDuration) p.push(`Last lyric (${last.start.toFixed(1)}s) starts after the song ends (${audioDuration.toFixed(1)}s).`);
  if (withText[0] && withText[0].start < 0) p.push("First lyric has a negative time.");
  const dupes = new Set<number>();
  for (const t of withText) {
    if (dupes.has(t.start)) p.push(`Two lines share the same time ${t.start}s.`);
    dupes.add(t.start);
  }
  return p;
}
