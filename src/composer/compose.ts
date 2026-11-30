/**
 * NightWave Composer — writes and renders an original instrumental track from a seed.
 *
 *  brief (genre, key, mode, tempo, progression)  ->  song form with an energy arc
 *  -> voice-led chords, motif-based melodies (best of 8, scored), bass + drum grooves
 *  -> synthesised instruments -> buses with reverb / delay / tape / sidechain -> master
 */
import { SR, type Stereo, type Rng, rng, stereo, reverb, delay, chorus, tape, duck, mixInto, eq, master, toWav } from "./dsp.js";
import * as I from "./instruments.js";

export type Style = "lofi" | "ambient" | "synthwave" | "piano" | "cinematic" | "house";
export type Mode = "ionian" | "dorian" | "aeolian" | "lydian" | "mixolydian";
const MODES: Record<Mode, number[]> = {
  ionian: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], aeolian: [0, 2, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
const NOTE = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** What the AI (or the dice) decides before a single note is written. */
export interface Brief {
  style: Style; key: number; mode: Mode; bpm: number; seconds: number;
  progA: number[]; progB: number[]; // scale degrees 0..6
  feel?: string; // free text, e.g. "rainy night, nostalgic"
}

interface StyleDef {
  bpm: [number, number]; modes: Mode[]; swing: number; barsPerChord: number;
  sevenths: number; ninths: number; reverb: number; delay: number;
  progs: { major: number[][]; minor: number[][] };
}
const STYLES: Record<Style, StyleDef> = {
  lofi: { bpm: [70, 86], modes: ["ionian", "dorian", "aeolian"], swing: 0.58, barsPerChord: 1, sevenths: 1, ninths: 0.7, reverb: 0.22, delay: 0.12,
    progs: { major: [[1, 4, 0, 0], [0, 5, 1, 4], [3, 2, 1, 0], [0, 2, 3, 4], [3, 4, 2, 5], [1, 4, 2, 5]], minor: [[0, 5, 2, 6], [0, 3, 6, 2], [5, 6, 0, 0], [0, 6, 5, 6], [3, 4, 0, 0], [0, 3, 4, 0]] } },
  ambient: { bpm: [60, 74], modes: ["lydian", "ionian", "aeolian"], swing: 0.5, barsPerChord: 2, sevenths: 0.5, ninths: 0.9, reverb: 0.55, delay: 0.25,
    progs: { major: [[0, 3, 5, 4], [0, 1, 3, 0], [0, 4, 5, 3], [3, 0, 4, 5]], minor: [[0, 5, 3, 6], [0, 2, 5, 6], [5, 3, 0, 6]] } },
  synthwave: { bpm: [96, 112], modes: ["aeolian", "dorian"], swing: 0.5, barsPerChord: 1, sevenths: 0.15, ninths: 0.3, reverb: 0.3, delay: 0.2,
    progs: { major: [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4]], minor: [[0, 5, 2, 6], [0, 6, 5, 6], [5, 6, 0, 0], [0, 3, 5, 6], [5, 3, 0, 6]] } },
  piano: { bpm: [64, 80], modes: ["ionian", "aeolian"], swing: 0.5, barsPerChord: 1, sevenths: 0.35, ninths: 0.4, reverb: 0.38, delay: 0,
    progs: { major: [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 2, 5], [0, 2, 3, 4], [5, 3, 0, 4]], minor: [[0, 5, 2, 6], [0, 3, 6, 2], [5, 3, 0, 4], [0, 6, 5, 4]] } },
  cinematic: { bpm: [78, 96], modes: ["aeolian", "dorian", "lydian"], swing: 0.5, barsPerChord: 1, sevenths: 0.1, ninths: 0.35, reverb: 0.5, delay: 0.15,
    progs: { major: [[0, 4, 5, 3], [3, 4, 5, 5], [0, 3, 1, 4]], minor: [[0, 5, 2, 6], [5, 3, 0, 6], [0, 6, 5, 6], [5, 6, 0, 0]] } },
  house: { bpm: [118, 124], modes: ["dorian", "aeolian"], swing: 0.52, barsPerChord: 1, sevenths: 0.9, ninths: 0.6, reverb: 0.25, delay: 0.18,
    progs: { major: [[1, 4, 0, 5], [0, 5, 3, 4]], minor: [[0, 6, 5, 3], [0, 3, 0, 6], [0, 5, 6, 0], [3, 4, 0, 0]] } },
};

/** Map the dashboard's genre names onto composer styles. */
export function styleFor(genre: string): Style {
  const g = genre.toLowerCase();
  if (g.includes("lofi") || g.includes("lo-fi") || g.includes("jazz")) return "lofi";
  if (g.includes("ambient") || g.includes("sleep") || g.includes("meditat")) return "ambient";
  if (g.includes("synthwave") || g.includes("retro") || g.includes("future") || g.includes("outrun")) return "synthwave";
  if (g.includes("piano")) return "piano";
  if (g.includes("house") || g.includes("dance") || g.includes("club")) return "house";
  return "cinematic";
}

/** Fill in any missing part of a brief from the seed. */
export function makeBrief(r: Rng, partial: Partial<Brief> & { style: Style }, seconds: number): Brief {
  const d = STYLES[partial.style];
  const mode = partial.mode && MODES[partial.mode] ? partial.mode : r.pick(d.modes);
  const minor = mode === "aeolian" || mode === "dorian";
  const pool = minor ? d.progs.minor : d.progs.major;
  const progA = partial.progA?.length === 4 ? partial.progA : r.pick(pool);
  let progB = partial.progB?.length === 4 ? partial.progB : r.pick(pool);
  for (let k = 0; k < 6 && progB.join() === progA.join(); k++) progB = r.pick(pool);
  return {
    style: partial.style, mode, progA, progB, seconds, feel: partial.feel,
    key: partial.key ?? r.int(0, 11),
    bpm: Math.round(partial.bpm && partial.bpm > 40 && partial.bpm < 180 ? partial.bpm : r.range(d.bpm[0], d.bpm[1])),
  };
}

// ---------------------------------------------------------------- harmony
interface Chord { degree: number; tones: number[]; root: number } // tones = MIDI pitch classes relative to C (absolute pcs)
function chordOf(b: Brief, deg: number, r: Rng): Chord {
  const sc = MODES[b.mode], d = STYLES[b.style];
  const at = (k: number) => b.key + sc[(deg + k) % 7] + 12 * Math.floor((deg + k) / 7);
  const tones = [at(0), at(2), at(4)];
  if (r.chance(d.sevenths)) tones.push(at(6));
  if (r.chance(d.ninths)) tones.push(at(8));
  return { degree: deg, tones, root: at(0) };
}
/** Voice-lead: pick the inversion of `pcs` closest to the previous voicing, inside [lo, hi]. */
function voice(pcs: number[], prev: number[] | null, lo = 52, hi = 74): number[] {
  const cands: number[][] = [];
  for (let inv = 0; inv < pcs.length; inv++) {
    for (let base = lo - 12; base <= hi; base += 12) {
      const v: number[] = []; let last = -Infinity;
      for (let k = 0; k < pcs.length; k++) {
        let n = base + (((pcs[(k + inv) % pcs.length] % 12) + 12) % 12);
        while (n <= last) n += 12;
        v.push(n); last = n;
      }
      if (v[0] >= lo && v[v.length - 1] <= hi + 4) cands.push(v);
    }
  }
  if (!cands.length) return pcs.map((p) => lo + (((p % 12) + 12) % 12));
  if (!prev) return cands.sort((a, b2) => Math.abs(a[0] - 60) - Math.abs(b2[0] - 60))[0];
  const cost = (v: number[]) => v.reduce((a, n) => a + Math.min(...prev.map((p) => Math.abs(p - n))), 0) + Math.abs(v[0] - prev[0]) * 0.5;
  return cands.sort((a, b2) => cost(a) - cost(b2))[0];
}

// ---------------------------------------------------------------- form
interface Section { name: string; bars: number; energy: number; prog: "A" | "B"; drums: boolean; melody: boolean }
function form(b: Brief, r: Rng): Section[] {
  const bar = (4 * 60) / b.bpm, total = Math.max(16, Math.round(b.seconds / bar / 4) * 4);
  const ambient = b.style === "ambient", piano = b.style === "piano";
  const intro: Section = { name: "intro", bars: ambient ? 8 : 4, energy: 0.25, prog: "A", drums: false, melody: ambient || piano };
  const outro: Section = { name: "outro", bars: ambient ? 8 : 4, energy: 0.2, prog: "A", drums: false, melody: false };
  const body: Section[] = [];
  const bodyBars = total - intro.bars - outro.bars;
  const k = Math.max(1, Math.round(bodyBars / 72)); // longer tracks get longer sections
  const plan: [string, number, number, "A" | "B", boolean][] = [ // name, bars, energy, progression, melody
    ["verse", 8 * k, 0.55, "A", true], ["chorus", 8 * k, 0.85, "B", true], ["breakdown", 4 * k, 0.35, "A", r.chance(0.5)],
    ["verse 2", 8 * k, 0.65, "A", true], ["chorus", 8 * k, 0.95, "B", true], ["bridge", 8 * k, 0.6, "B", true], ["final chorus", 8 * k, 1, "B", true],
  ];
  let used = 0;
  for (const [name, bars, energy, prog, melody] of plan) {
    if (used + bars > bodyBars) break;
    body.push({ name, bars, energy, prog, drums: !(piano && name === "verse") && name !== "breakdown", melody });
    used += bars;
  }
  let rest = bodyBars - used;
  // leftover bars: repeat the last chorus or stretch it (keeps sections ≥ 8 bars)
  while (rest >= 8) { const last = body[body.length - 1]; body.push({ ...last, name: "final chorus" }); rest -= last.bars; if (rest < 0) { body[body.length - 1].bars += rest; rest = 0; } }
  if (rest > 0 && body.length) body[body.length - 1].bars += rest;
  return [intro, ...body, outro];
}

// ---------------------------------------------------------------- melody (motif + scoring)
interface Note { t: number; dur: number; midi: number; vel: number }
const RHYTHMS = [ // 16th-note onsets in a 2-bar motif (32 steps), with lengths
  [[0, 6], [6, 2], [8, 4], [12, 4], [16, 8], [24, 8]],
  [[0, 3], [3, 3], [6, 2], [8, 8], [20, 4], [24, 8]],
  [[2, 2], [4, 4], [8, 2], [10, 6], [16, 4], [20, 4], [24, 8]],
  [[0, 8], [8, 4], [12, 4], [16, 12]],
  [[0, 2], [2, 2], [4, 4], [10, 2], [12, 4], [16, 6], [22, 2], [24, 8]],
  [[4, 4], [8, 4], [12, 8], [22, 2], [24, 8]],
];
function scaleNotes(b: Brief, lo: number, hi: number) {
  const sc = MODES[b.mode], out: number[] = [];
  for (let m = lo; m <= hi; m++) if (sc.includes((((m - b.key) % 12) + 12) % 12)) out.push(m);
  return out;
}
function writeMelody(b: Brief, r: Rng, chords: Chord[], bars: number, stepSec: number, t0: number, energy: number, lo: number, hi: number): Note[] {
  const scale = scaleNotes(b, lo, hi);
  const nearest = (m: number, pool: number[]) => pool.reduce((a, c) => (Math.abs(c - m) < Math.abs(a - m) ? c : a), pool[0]);
  const chordPool = (bar: number) => {
    const ch = chords[Math.floor(bar / STYLES[b.style].barsPerChord) % chords.length];
    return scale.filter((m) => ch.tones.some((t) => (((t - m) % 12) + 12) % 12 === 0));
  };
  const best = { score: -Infinity, notes: [] as Note[] };
  for (let cand = 0; cand < 8; cand++) {
    const rhythm = r.pick(RHYTHMS).filter(() => r.chance(0.55 + energy * 0.45));
    if (rhythm.length < 3) continue;
    // motif as scale-step movements
    const steps = rhythm.map(() => r.weighted([[0, 2], [1, 4], [-1, 4], [2, 2], [-2, 2], [3, 1], [-3, 1], [4, 0.5], [-4, 0.5]] as [number, number][]));
    const notes: Note[] = [];
    const cp0 = chordPool(0);
    let cur = nearest((lo + hi) / 2 + r.int(-3, 3), cp0.length ? cp0 : scale);
    for (let phrase = 0; phrase < bars / 2; phrase++) {
      const answer = phrase % 4 === 3 || (phrase % 2 === 1 && r.chance(0.35));
      rhythm.forEach(([step, len], k) => {
        const bar = phrase * 2 + Math.floor(step / 16);
        const strong = step % 8 === 0;
        let idx = scale.indexOf(nearest(cur, scale)) + (answer && k === rhythm.length - 1 ? 0 : steps[k]);
        idx = Math.max(0, Math.min(scale.length - 1, idx));
        let m = scale[idx];
        const cp = chordPool(bar);
        if ((strong || k === rhythm.length - 1) && cp.length) m = nearest(m, cp);
        if (answer && k === rhythm.length - 1) {
          const ch = chords[Math.floor(bar / STYLES[b.style].barsPerChord) % chords.length];
          const roots = scale.filter((x) => (((x - ch.root) % 12) + 12) % 12 === 0);
          if (roots.length) m = nearest(m, roots);
        }
        cur = m;
        const human = (r() - 0.5) * 0.012;
        notes.push({ t: t0 + (phrase * 32 + step) * stepSec + human, dur: len * stepSec * 0.92, midi: m, vel: 0.55 + 0.3 * (strong ? 1 : r()) * (0.7 + 0.3 * energy) });
      });
    }
    // score: smooth lines, some leaps that resolve, good range, few same-note runs, chord tones on strong beats
    let score = 0, stepsOk = 0, same = 0;
    for (let k = 1; k < notes.length; k++) {
      const iv = Math.abs(notes[k].midi - notes[k - 1].midi);
      if (iv <= 2) stepsOk++;
      if (iv === 0) same++;
      if (iv > 7) score -= 3;
      if (iv > 4 && k + 1 < notes.length && Math.sign(notes[k + 1].midi - notes[k].midi) === -Math.sign(notes[k].midi - notes[k - 1].midi)) score += 1.5;
    }
    const range = Math.max(...notes.map((n) => n.midi)) - Math.min(...notes.map((n) => n.midi));
    score += 10 * (1 - Math.abs(stepsOk / Math.max(1, notes.length - 1) - 0.62)) - 2 * Math.max(0, same / notes.length - 0.25) * 10 - Math.abs(range - 10) * 0.6;
    if (score > best.score) { best.score = score; best.notes = notes; }
  }
  return best.notes;
}

// ---------------------------------------------------------------- render
export interface ComposeResult { wav: Buffer; seconds: number; brief: Brief; sections: { name: string; bars: number }[]; seed: number }

export function compose(brief: Brief, seed: number): ComposeResult {
  const r = rng(seed); I.seedNoise(seed ^ 0x5bd1e995);
  const b = brief, d = STYLES[b.style];
  const beat = 60 / b.bpm, bar = beat * 4, step = beat / 4;
  const sw = (i: number) => (i % 2 === 1 ? (d.swing - 0.5) * 2 * step : 0); // swing odd 16ths
  const secs = form(b, r);
  const totalBars = secs.reduce((a, s) => a + s.bars, 0);
  const length = totalBars * bar + 2.2, N = Math.ceil(length * SR);
  const bus = { drums: stereo(N), bass: stereo(N), chords: stereo(N), melody: stereo(N), pad: stereo(N), fx: stereo(N) };
  const kicks: number[] = [];
  const chordsA = b.progA.map((dg) => chordOf(b, dg, r)), chordsB = b.progB.map((dg) => chordOf(b, dg, r));

  // instrument palette per style
  const melodyInst = b.style === "lofi" ? r.pick(["epiano", "pluck", "lead"]) : b.style === "ambient" ? r.pick(["bell", "piano"]) : b.style === "synthwave" ? "lead"
    : b.style === "piano" ? "piano" : b.style === "cinematic" ? r.pick(["bell", "piano", "lead"]) : r.pick(["pluck", "epiano"]);
  const chordInst = b.style === "lofi" || b.style === "house" ? "epiano" : b.style === "piano" || b.style === "cinematic" ? "piano" : "pad";
  const melLo = b.style === "piano" ? 67 : 64, melHi = b.style === "piano" ? 86 : 81;

  let t = 0.25, prevVoicing: number[] | null = null, crash = false;
  for (let si = 0; si < secs.length; si++) {
    const sec = secs[si], chords = sec.prog === "A" ? chordsA : chordsB, e = sec.energy;
    const next = secs[si + 1];
    if (crash && b.style !== "piano" && b.style !== "ambient") I.cymbal(bus.drums, t, 0.6 * e);
    crash = !!next && next.energy > e + 0.2;
    const sweeps = b.style === "synthwave" || b.style === "house" || b.style === "cinematic";
    if (crash && next.drums && sweeps) I.riser(bus.fx, t + (sec.bars - 2) * bar, 2 * bar, 0.4);
    // one groove per section (real songs repeat a pattern), with small variations
    const comp = b.style === "house" ? [[2, 1], [6, 1], [10, 1], [14, 1]] : r.pick([[[0, 6], [6, 2]], [[0, 3], [3, 5], [10, 4]], [[0, 8], [10, 6]], [[0, 16]], [[0, 4], [6, 4], [12, 4]]]);
    const bassFifth = r.chance(0.6), bassPickup = r.chance(0.5), kickAnd = r.chance(0.6);

    for (let bi = 0; bi < sec.bars; bi++) {
      const tb = t + bi * bar, ch = chords[Math.floor(bi / d.barsPerChord) % chords.length];
      const chordStart = bi % d.barsPerChord === 0;
      const v = voice(ch.tones, prevVoicing); if (chordStart) prevVoicing = v;
      const root = 36 + ((((ch.root - 36) % 12) + 12) % 12);
      const fillBar = bi === sec.bars - 1 && !!next;

      // ---- chords
      if (chordStart) {
        const len = bar * d.barsPerChord;
        if (chordInst === "pad" || b.style === "cinematic" || b.style === "synthwave" || (b.style === "ambient")) {
          for (const m of v) I.pad(bus.pad, tb, len * 0.98, m, 0.5 + 0.3 * e, { cutoff: b.style === "synthwave" ? 2600 : b.style === "lofi" ? 1500 : 2100, attack: b.style === "ambient" ? 2 : 0.4, release: b.style === "ambient" ? 3 : 1, bright: 0.6 + 0.6 * e });
        }
        if (chordInst === "epiano") {
          const hits = (bi % 4 === 3 && r.chance(0.3)) ? [[0, 6], [8, 2], [11, 5]] : comp;
          for (const [s16, l16] of hits as number[][]) for (const [k, m] of v.entries()) I.epiano(bus.chords, tb + s16 * step + sw(s16) + k * 0.006, l16 * step, m, 0.45 + 0.25 * e - k * 0.03, (k - 1.5) * 0.25);
        }
        if (chordInst === "piano") {
          // broken chord: low root then rolling chord tones
          I.piano(bus.chords, tb, len, root + 12, 0.55 + 0.2 * e, -0.2);
          const pattern = b.style === "cinematic" ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 4, 6, 8, 12];
          for (const [k, s8] of pattern.entries()) for (let rep = 0; rep < d.barsPerChord; rep++) {
            const m = v[(k + rep) % v.length] + (k % 4 === 3 ? 12 : 0);
            I.piano(bus.chords, tb + rep * bar + s8 * (step * 2) / 2, step * 6, m, 0.35 + 0.2 * e, 0.15);
          }
        }
      }

      // ---- bass
      if (b.style !== "piano" && (sec.drums || b.style === "ambient" || b.style === "cinematic") && sec.name !== "intro") {
        if (b.style === "ambient" || b.style === "cinematic") { if (chordStart) I.bass(bus.bass, tb, bar * d.barsPerChord * 0.95, root, 0.55 + 0.2 * e, "sub"); }
        else if (b.style === "lofi") {
          I.bass(bus.bass, tb, beat * 1.6, root, 0.75, "sub");
          I.bass(bus.bass, tb + beat * 2 + sw(1), beat * 1.2, bassFifth ? root + 7 : root, 0.6, "sub");
          if (bassPickup && (bi % 2 === 1 || r.chance(0.2))) I.bass(bus.bass, tb + beat * 3.5 + sw(1), beat * 0.4, root + (bi % 4 === 3 ? -1 : 2), 0.45, "sub");
        } else if (b.style === "synthwave") {
          for (let k = 0; k < 8; k++) I.bass(bus.bass, tb + k * beat / 2, beat * 0.42, root + (k % 2 && r.chance(0.3) ? 12 : 0), 0.6 + 0.2 * e, "pluck");
        } else { // house: offbeat bass
          for (let k = 0; k < 4; k++) I.bass(bus.bass, tb + k * beat + beat / 2, beat * 0.4, root + (k === 3 && r.chance(0.4) ? 7 : 0), 0.7, "saw");
        }
      }

      // ---- arpeggio sparkle (synthwave / ambient / cinematic in high energy)
      if ((b.style === "synthwave" && sec.drums) || (b.style === "ambient" && e > 0.5) || (b.style === "cinematic" && e > 0.7)) {
        const notes = [...v, v[1] + 12, v[0] + 12];
        const rate = b.style === "ambient" ? 2 : 1; // 8ths vs 16ths
        for (let k = 0; k < 16 / rate; k++) {
          const m = notes[(k * (r.chance(0.15) ? 2 : 1)) % notes.length] + 12;
          if (b.style === "ambient") I.bell(bus.fx, tb + k * step * rate * 2, step * 3, m, 0.18, (k % 2 ? 0.5 : -0.5));
          else I.pluck(bus.fx, tb + k * step * rate, step * 0.9, m, 0.32 + 0.1 * e, k % 2 ? 0.4 : -0.4, 0.8);
        }
      }

      // ---- drums
      if (sec.drums) {
        const style = b.style;
        for (let s16 = 0; s16 < 16; s16++) {
          const ts = tb + s16 * step + sw(s16) + (r() - 0.5) * 0.006;
          const onBeat = s16 % 4 === 0;
          if (style === "house") {
            if (onBeat) { I.kick(bus.drums, ts, 0.95, "punch"); kicks.push(ts); }
            if (s16 === 4 || s16 === 12) I.clap(bus.drums, ts, 0.65);
            if (s16 % 4 === 2) I.hat(bus.drums, ts, 0.55, s16 === 14 && fillBar);
            else if (e > 0.7 && s16 % 2 === 1) I.hat(bus.drums, ts, 0.22);
            if (e > 0.6 && s16 % 2 === 1) I.shaker(bus.drums, ts, 0.18);
          } else if (style === "synthwave") {
            if (s16 === 0 || s16 === 8 || (s16 === 10 && r.chance(0.3))) { I.kick(bus.drums, ts, 0.9, "punch"); kicks.push(ts); }
            if (s16 === 4 || s16 === 12) I.snare(bus.drums, ts, 0.8, "gated");
            if (s16 % 2 === 0) I.hat(bus.drums, ts, onBeat ? 0.4 : 0.3);
            if (fillBar && s16 >= 12) I.snare(bus.drums, ts, 0.4 + (s16 - 12) * 0.1, "gated");
          } else if (style === "lofi") {
            if (s16 === 0 || (s16 === 10 && kickAnd) || (s16 === 7 && bi % 4 === 3)) { I.kick(bus.drums, ts, 0.8, "soft"); kicks.push(ts); }
            if (s16 === 4 || s16 === 12) I.snare(bus.drums, ts, 0.6, "soft");
            if (s16 % 2 === 0 || (e > 0.7 && r.chance(0.3))) I.hat(bus.drums, ts, (onBeat ? 0.5 : 0.36) * (0.8 + r() * 0.4));
            if (r.chance(0.06)) I.rim(bus.drums, ts, 0.3);
            if (fillBar && s16 === 15) I.snare(bus.drums, ts, 0.3, "soft");
          } else { // cinematic / ambient / piano: gentle pulse
            if (s16 === 0 || (s16 === 8 && e > 0.6)) { I.kick(bus.drums, ts, 0.6 + 0.3 * e, style === "cinematic" ? "808" : "soft"); kicks.push(ts); }
            if (style === "cinematic" && (s16 === 4 || s16 === 12) && e > 0.6) I.snare(bus.drums, ts, 0.5, "crack");
            if (s16 % 4 === 2 && e > 0.5) I.shaker(bus.drums, ts, 0.18);
            if (style === "cinematic" && fillBar && s16 >= 8 && s16 % 2 === 0) I.kick(bus.drums, ts, 0.4 + s16 * 0.03, "808");
          }
        }
      }
    }

    // ---- melody for the whole section (written as phrases, best of 8)
    if (sec.melody && sec.bars >= 2) {
      const notes = writeMelody(b, r, chords, sec.bars - (sec.bars % 2), step, t, e, melLo, melHi);
      for (const n of notes) {
        const pan = (r() - 0.5) * 0.3;
        if (melodyInst === "epiano") I.epiano(bus.melody, n.t, n.dur, n.midi, n.vel * 0.85, pan);
        else if (melodyInst === "pluck") I.pluck(bus.melody, n.t, n.dur, n.midi, n.vel * 0.9, pan, 0.6);
        else if (melodyInst === "bell") I.bell(bus.melody, n.t, n.dur, n.midi, n.vel, pan);
        else if (melodyInst === "piano") I.piano(bus.melody, n.t, n.dur, n.midi, n.vel * 0.8, 0.25);
        else I.lead(bus.melody, n.t, n.dur, n.midi, n.vel * 0.85, { wave: b.style === "synthwave" ? "saw" : "tri", cutoff: b.style === "lofi" ? 1800 : 3400, pan });
      }
    }
    t += sec.bars * bar;
  }

  // ---------------------------------------------------------------- mix
  if (b.style === "lofi") { I.vinyl(bus.fx, 1, seed); if (r.chance(0.5)) I.rain(bus.fx, 0.6, seed + 1); }
  if (b.style === "ambient" && r.chance(0.5)) I.rain(bus.fx, 0.35, seed + 2);
  eq(bus.bass, "lp", 900); eq(bus.chords, "hp", 160); eq(bus.pad, "hp", 200); eq(bus.melody, "hp", 220); eq(bus.melody, "peak", 3000, 0.8, 2); eq(bus.drums, "hp", 30);
  if (b.style !== "piano") chorus(bus.pad, 0.003, 0.4, 0.4);
  if (b.style === "lofi" || b.style === "house") chorus(bus.chords, 0.002, 0.8, 0.25);
  if (b.style === "house" || b.style === "synthwave") { duck(bus.pad, kicks, 0.55); duck(bus.chords, kicks, 0.4); duck(bus.bass, kicks, 0.6, 0.12); }

  const send = stereo(N);
  mixInto(send, bus.chords, d.reverb); mixInto(send, bus.melody, d.reverb * 1.1); mixInto(send, bus.pad, d.reverb * 1.3); mixInto(send, bus.fx, d.reverb);
  mixInto(send, bus.drums, d.reverb * (b.style === "synthwave" ? 0.6 : 0.25));
  const verb = reverb(send, { size: b.style === "ambient" || b.style === "cinematic" ? 0.9 : 0.82, damp: 0.4, preDelay: 0.03 });
  const echo = d.delay > 0 ? delay(bus.melody, beat * 0.75, 0.42, 3200) : null;

  const out = stereo(N);
  mixInto(out, bus.drums, b.style === "lofi" ? 0.75 : 0.85); mixInto(out, bus.bass, b.style === "ambient" ? 0.45 : b.style === "cinematic" ? 0.7 : 0.9); mixInto(out, bus.chords, 0.8);
  mixInto(out, bus.pad, b.style === "ambient" ? 0.9 : 0.6); mixInto(out, bus.melody, 0.85); mixInto(out, bus.fx, 0.55);
  mixInto(out, verb, 1); if (echo) mixInto(out, echo, d.delay);
  if (b.style === "lofi") { tape(out, 1, seed); eq(out, "lp", 11000); eq(out, "highshelf", 5000, 0.7, 1.5); }
  else if (b.style === "synthwave" || b.style === "piano") tape(out, 0.35, seed);
  eq(out, "hp", 28);
  if (b.style !== "lofi") eq(out, "highshelf", 6500, 0.7, 3); // air / sparkle
  eq(out, "peak", 280, 0.9, -1.5); // clear low-mid mud

  // fades
  const fi = Math.floor(1.2 * SR), fo = Math.floor(5 * SR);
  for (let i = 0; i < fi; i++) { out.L[i] *= i / fi; out.R[i] *= i / fi; }
  for (let i = 0; i < fo; i++) { const g = i / fo, j = N - 1 - i; out.L[j] *= g; out.R[j] *= g; }
  master(out);
  return { wav: toWav(out), seconds: N / SR, brief: b, sections: secs.map((s) => ({ name: s.name, bars: s.bars })), seed };
}

export const describe = (b: Brief) => `${b.style} in ${NOTE[b.key]} ${b.mode}, ${b.bpm} BPM`;
