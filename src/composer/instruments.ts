/**
 * Synthesised instruments. Each `play*` renders one note straight into a stereo bus.
 * t0 / dur in seconds, vel 0..1, pan -1..1.
 */
import { SR, TAU, type Stereo, type Wave, adsr, mtof, osc, Biquad, OnePole, onePoleCoef, rng } from "./dsp.js";

// seeded noise so a track renders identically from its seed
let noiseGen = rng(1);
export function seedNoise(seed: number) { noiseGen = rng(seed); }
const noise = () => noiseGen() * 2 - 1;

const panGains = (pan: number) => { const a = (pan + 1) * Math.PI / 4; return [Math.cos(a), Math.sin(a)] as const; };
function span(bus: Stereo, t0: number, len: number) {
  const s = Math.max(0, Math.floor(t0 * SR)), e = Math.min(bus.L.length, Math.floor((t0 + len) * SR));
  return [s, e] as const;
}

/** FM electric piano (Rhodes-like): warm bell tone, brighter when played harder. */
export function epiano(bus: Stereo, t0: number, dur: number, midi: number, vel: number, pan = 0) {
  const f = mtof(midi), [gl, gr] = panGains(pan), tail = 0.35;
  const decay = 1.4 + Math.max(0, (60 - midi) / 24);
  const [s, e] = span(bus, t0, dur + tail);
  const detune = 1.0016;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const amp = (t < 0.003 ? t / 0.003 : Math.exp(-(t - 0.003) / decay)) * (t > dur ? Math.max(0, 1 - (t - dur) / tail) : 1);
    if (amp < 1e-4 && t > dur) break;
    const idx = (0.6 + 1.9 * vel) * Math.exp(-t * 2.6) + 0.25;
    const mod = Math.sin(TAU * f * t) * idx + Math.sin(TAU * f * 14 * t) * 0.35 * vel * Math.exp(-t * 28);
    const v = (Math.sin(TAU * f * t + mod) * 0.75 + Math.sin(TAU * f * detune * t + mod * 0.9) * 0.25) * amp * vel * 0.32;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}

/** Additive grand piano: inharmonic partials, two strings per note, hammer thump. */
export function piano(bus: Stereo, t0: number, dur: number, midi: number, vel: number, pan = 0) {
  const f = mtof(midi), [gl, gr] = panGains(pan + (midi - 60) / 60), tail = 0.5;
  const parts = midi > 84 ? 4 : midi > 72 ? 6 : 9, B = 0.00035;
  const decay = 2.6 + Math.max(0, (64 - midi) / 12);
  const [s, e] = span(bus, t0, Math.min(dur + tail, decay * 2.5));
  const freqs = Array.from({ length: parts }, (_, n) => f * (n + 1) * Math.sqrt(1 + B * (n + 1) ** 2));
  const amps = freqs.map((_, n) => Math.pow(n + 1, -(1.6 - vel * 0.6)));
  const decs = freqs.map((_, n) => decay / (1 + n * 0.55));
  const thump = rng(midi * 31 + Math.floor(t0 * 1000));
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const rel = t > dur ? Math.max(0, 1 - (t - dur) / tail) : 1;
    if (rel <= 0) break;
    let v = 0;
    for (let n = 0; n < parts; n++) {
      const a = amps[n] * Math.exp(-t / decs[n]);
      v += a * (Math.sin(TAU * freqs[n] * t) + 0.6 * Math.sin(TAU * freqs[n] * 1.0009 * t));
    }
    if (t < 0.012) v += (thump() * 2 - 1) * 0.25 * vel * (1 - t / 0.012);
    v *= (t < 0.002 ? t / 0.002 : 1) * rel * vel * 0.16;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}

/** Lush pad: detuned saws (supersaw), slow filter breathing, wide stereo. */
export function pad(bus: Stereo, t0: number, dur: number, midi: number, vel: number, o: { cutoff?: number; attack?: number; release?: number; voices?: number; wave?: Wave; bright?: number } = {}) {
  const f = mtof(midi), voices = o.voices ?? 6, att = o.attack ?? 1.2, relT = o.release ?? 1.6, cut = o.cutoff ?? 1600;
  const [s, e] = span(bus, t0, dur + relT);
  const det = Array.from({ length: voices }, (_, k) => Math.pow(2, ((k - (voices - 1) / 2) * 7) / 1200));
  const ph = det.map((_, k) => (k * 0.37) % 1);
  const fl = new Biquad("lp", cut, 0.6), fr = new Biquad("lp", cut, 0.6);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const env = adsr(t, dur, att, 0.8, 0.85, relT);
    if (t > dur && env <= 0) break;
    if ((i - s) % 64 === 0) {
      const c = cut * (0.7 + 0.5 * env) * (1 + 0.15 * Math.sin(TAU * 0.13 * (t0 + t))) * (o.bright ?? 1);
      fl.set("lp", c, 0.6); fr.set("lp", c * 1.04, 0.6);
    }
    let l = 0, r = 0;
    for (let k = 0; k < voices; k++) {
      const dt = (f * det[k]) / SR; ph[k] = (ph[k] + dt) % 1;
      const v = osc(o.wave ?? "saw", ph[k], dt);
      if (k % 2) l += v; else r += v;
    }
    const g = env * vel * 0.09;
    bus.L[i] += fl.run(l) * g; bus.R[i] += fr.run(r) * g;
  }
}

/** Plucked string (Karplus-Strong): guitar / harp / koto-like. */
export function pluck(bus: Stereo, t0: number, dur: number, midi: number, vel: number, pan = 0, bright = 0.5) {
  const f = mtof(midi), N = Math.max(2, Math.round(SR / f)), [gl, gr] = panGains(pan);
  const r = rng(midi * 977 + Math.floor(t0 * 997));
  const line = new Float32Array(N); for (let k = 0; k < N; k++) line[k] = r() * 2 - 1;
  const len = Math.min(dur + 0.8, 3.5), [s, e] = span(bus, t0, len);
  const damp = 0.4975 + bright * 0.0024; let idx = 0, prev = 0;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, cur = line[idx];
    const nxt = (cur + line[(idx + 1) % N]) * damp;
    line[idx] = nxt; idx = (idx + 1) % N;
    const v = (cur + prev) * 0.5 * vel * 0.5 * (t > dur ? Math.max(0, 1 - (t - dur) / 0.25) : 1); prev = cur;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}

/** Bass: round sub (lofi/ambient) or filtered saw (synthwave/house). */
export function bass(bus: Stereo, t0: number, dur: number, midi: number, vel: number, kind: "sub" | "saw" | "pluck" = "sub") {
  const f = mtof(midi), [s, e] = span(bus, t0, dur + 0.12);
  const lp = new OnePole(); let ph = 0;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, dt = f / SR; ph = (ph + dt) % 1;
    const env = adsr(t, dur, 0.004, kind === "pluck" ? 0.18 : 0.3, kind === "pluck" ? 0.35 : 0.8, 0.08);
    let v: number;
    if (kind === "sub") v = Math.sin(TAU * ph) + 0.25 * Math.sin(TAU * ph * 2) + 0.12 * osc("tri", ph, dt);
    else v = lp.run(osc("saw", ph, dt) * 0.8 + Math.sin(TAU * ph) * 0.6, onePoleCoef(180 + 2200 * Math.exp(-t * (kind === "pluck" ? 14 : 6)) * vel));
    v = Math.tanh(v * 1.4) * env * vel * 0.42;
    bus.L[i] += v; bus.R[i] += v;
  }
}

/** Lead synth with delayed vibrato and soft filter. */
export function lead(bus: Stereo, t0: number, dur: number, midi: number, vel: number, o: { wave?: Wave; cutoff?: number; pan?: number; vibrato?: number } = {}) {
  const f = mtof(midi), [gl, gr] = panGains(o.pan ?? 0), [s, e] = span(bus, t0, dur + 0.3);
  const fl = new Biquad("lp", o.cutoff ?? 3000, 0.9); let p1 = 0, p2 = 0.3;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const env = adsr(t, dur, 0.02, 0.2, 0.75, 0.25);
    if (t > dur && env <= 0) break;
    const vib = 1 + (o.vibrato ?? 0.004) * Math.sin(TAU * 5.2 * t) * Math.min(1, Math.max(0, (t - 0.25) / 0.3));
    const dt1 = (f * vib) / SR, dt2 = (f * vib * 1.004) / SR; p1 = (p1 + dt1) % 1; p2 = (p2 + dt2) % 1;
    const v = fl.run(osc(o.wave ?? "saw", p1, dt1) * 0.6 + osc("square", p2, dt2) * 0.4) * env * vel * 0.16;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}

/** Glassy FM bell for sparkles and ambient melodies. */
export function bell(bus: Stereo, t0: number, dur: number, midi: number, vel: number, pan = 0) {
  const f = mtof(midi), [gl, gr] = panGains(pan), len = Math.max(dur, 2.5), [s, e] = span(bus, t0, len);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, amp = (t < 0.002 ? t / 0.002 : Math.exp(-t / 1.1));
    if (amp < 1e-4) break;
    const v = Math.sin(TAU * f * t + Math.sin(TAU * f * 3.5 * t) * 2.2 * Math.exp(-t * 3)) * amp * vel * 0.13;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}

// ---------------------------------------------------------------- drums
export function kick(bus: Stereo, t0: number, vel: number, tone: "soft" | "punch" | "808" = "punch") {
  const len = tone === "808" ? 0.9 : 0.45, [s, e] = span(bus, t0, len); let ph = 0;
  const f0 = tone === "soft" ? 110 : 160, f1 = tone === "808" ? 42 : 48, dec = tone === "808" ? 0.55 : tone === "soft" ? 0.22 : 0.3;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, f = f1 + (f0 - f1) * Math.exp(-t * 32); ph += f / SR;
    let v = Math.sin(TAU * ph) * Math.exp(-t / dec);
    if (t < 0.004 && tone !== "soft") v += noise() * 0.25 * (1 - t / 0.004);
    v = Math.tanh(v * 1.6) * vel * 0.85;
    bus.L[i] += v; bus.R[i] += v;
  }
}
export function snare(bus: Stereo, t0: number, vel: number, tone: "soft" | "crack" | "gated" = "crack") {
  const len = tone === "gated" ? 0.5 : 0.28, [s, e] = span(bus, t0, len);
  const bp = new Biquad("bp", tone === "soft" ? 1800 : 3200, 0.8), hp = new Biquad("hp", 600);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const tn = Math.sin(TAU * 185 * t) * Math.exp(-t * 28) * (tone === "soft" ? 0.35 : 0.55);
    const nEnv = tone === "gated" ? (t < 0.32 ? Math.exp(-t * 4) : Math.max(0, 1 - (t - 0.32) / 0.02)) : Math.exp(-t * (tone === "soft" ? 22 : 16));
    const v = (tn + hp.run(bp.run(noise())) * nEnv * 0.9) * vel * 0.55;
    bus.L[i] += v; bus.R[i] += v;
  }
}
export function clap(bus: Stereo, t0: number, vel: number) {
  const [s, e] = span(bus, t0, 0.3), bp = new Biquad("bp", 1250, 1.2);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const burst = [0, 0.011, 0.022].reduce((a, o) => a + (t >= o ? Math.exp(-(t - o) * 90) : 0), 0) + (t > 0.022 ? Math.exp(-(t - 0.022) * 13) * 0.6 : 0);
    const v = bp.run(noise()) * burst * vel * 0.7;
    bus.L[i] += v * 0.9; bus.R[i] += v;
  }
}
export function hat(bus: Stereo, t0: number, vel: number, open = false, pan = 0.25) {
  const len = open ? 0.35 : 0.06, [s, e] = span(bus, t0, len), hp = new Biquad("hp", 7200, 0.7), [gl, gr] = panGains(pan);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const v = hp.run(noise()) * Math.exp(-t * (open ? 9 : 60)) * vel * 0.42;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}
export function shaker(bus: Stereo, t0: number, vel: number, pan = -0.3) {
  const [s, e] = span(bus, t0, 0.09), bp = new Biquad("bp", 6000, 1.5), [gl, gr] = panGains(pan);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, env = t < 0.02 ? t / 0.02 : Math.exp(-(t - 0.02) * 45);
    const v = bp.run(noise()) * env * vel * 0.3;
    bus.L[i] += v * gl; bus.R[i] += v * gr;
  }
}
export function rim(bus: Stereo, t0: number, vel: number) {
  const [s, e] = span(bus, t0, 0.07), bp = new Biquad("bp", 2400, 4);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const v = (Math.sin(TAU * 820 * t) * 0.6 + bp.run(noise())) * Math.exp(-t * 70) * vel * 0.35;
    bus.L[i] += v * 0.8; bus.R[i] += v;
  }
}
export function cymbal(bus: Stereo, t0: number, vel: number, len = 2.4) {
  const [s, e] = span(bus, t0, len), hpL = new Biquad("hp", 5000), hpR = new Biquad("hp", 5200);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR, env = Math.exp(-t * (3 / len)) * vel * 0.16;
    bus.L[i] += hpL.run(noise()) * env; bus.R[i] += hpR.run(noise()) * env;
  }
}

// ---------------------------------------------------------------- ear candy
/** White-noise riser that sweeps up into a new section. */
export function riser(bus: Stereo, t0: number, len: number, vel = 0.5) {
  const [s, e] = span(bus, t0, len), bl = new Biquad("bp", 400, 2), br = new Biquad("bp", 420, 2);
  for (let i = s; i < e; i++) {
    const x = (i - s) / (e - s);
    if ((i - s) % 64 === 0) { const f = 300 * Math.pow(30, x); bl.set("bp", f, 2); br.set("bp", f * 1.05, 2); }
    const g = x * x * vel * 0.5;
    bus.L[i] += bl.run(noise()) * g; bus.R[i] += br.run(noise()) * g;
  }
}
/** Vinyl crackle + hiss bed for lofi. */
export function vinyl(bus: Stereo, amount = 1, seed = 7) {
  const r = rng(seed), hp = new Biquad("hp", 3000), lp = new Biquad("lp", 9000);
  for (let i = 0; i < bus.L.length; i++) {
    let v = lp.run(hp.run(r() * 2 - 1)) * 0.006 * amount;
    if (r() < 0.00045 * amount) v += (r() * 2 - 1) * 0.12 * amount;
    bus.L[i] += v; bus.R[i] += v * 0.9;
  }
}
/** Soft rain / air ambience (brown-ish noise through a gentle band). */
export function rain(bus: Stereo, amount = 1, seed = 3) {
  const r = rng(seed), bl = new Biquad("bp", 2200, 0.5), br = new Biquad("bp", 2600, 0.5); let bwL = 0, bwR = 0;
  for (let i = 0; i < bus.L.length; i++) {
    bwL = bwL * 0.97 + (r() * 2 - 1) * 0.03; bwR = bwR * 0.97 + (r() * 2 - 1) * 0.03;
    const drop = r() < 0.002 ? (r() * 2 - 1) * 0.2 : 0;
    bus.L[i] += (bl.run(r() * 2 - 1) * 0.02 + bwL * 0.05 + drop * 0.1) * amount;
    bus.R[i] += (br.run(r() * 2 - 1) * 0.02 + bwR * 0.05 - drop * 0.08) * amount;
  }
}
