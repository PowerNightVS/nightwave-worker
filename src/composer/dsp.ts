/**
 * NightWave Composer: tiny offline DSP toolkit (pure TypeScript, no dependencies).
 * Everything renders into Float32Array buffers at 44.1 kHz.
 */
export const SR = 44100;
export const TAU = Math.PI * 2;

export interface Stereo { L: Float32Array; R: Float32Array }
export const stereo = (n: number): Stereo => ({ L: new Float32Array(n), R: new Float32Array(n) });

/** Seeded random (xorshift32) — the whole track is reproducible from its seed. */
export function rng(seed: number) {
  let s = seed >>> 0 || 0x9e3779b9;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  return Object.assign(next, {
    range: (a: number, b: number) => a + next() * (b - a),
    int: (a: number, b: number) => Math.floor(a + next() * (b - a + 1)),
    pick: <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length) % arr.length],
    chance: (p: number) => next() < p,
    weighted: <T,>(items: readonly [T, number][]): T => {
      const total = items.reduce((a, [, w]) => a + w, 0); let x = next() * total;
      for (const [v, w] of items) { if ((x -= w) <= 0) return v; } return items[items.length - 1][0];
    },
  });
}
export type Rng = ReturnType<typeof rng>;

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dbToGain = (db: number) => Math.pow(10, db / 20);

/** Band-limited saw / square via PolyBLEP (no aliasing hiss on high notes). */
function polyblep(t: number, dt: number) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
export type Wave = "sine" | "saw" | "square" | "tri";
export function osc(wave: Wave, phase: number, dt: number) {
  switch (wave) {
    case "sine": return Math.sin(TAU * phase);
    case "saw": return 2 * phase - 1 - polyblep(phase, dt);
    case "square": { let v = phase < 0.5 ? 1 : -1; v += polyblep(phase, dt); v -= polyblep((phase + 0.5) % 1, dt); return v; }
    case "tri": return 1 - 4 * Math.abs(Math.round(phase - 0.25) - (phase - 0.25));
  }
}

/** ADSR envelope value at time t for a note held `hold` seconds. */
export function adsr(t: number, hold: number, a: number, d: number, s: number, r: number) {
  if (t < 0) return 0;
  let v: number;
  if (t < a) v = t / a;
  else if (t < a + d) v = 1 - (1 - s) * ((t - a) / d);
  else v = s;
  if (t > hold) {
    const held = hold < a ? hold / a : hold < a + d ? 1 - (1 - s) * ((hold - a) / d) : s;
    v = held * Math.max(0, 1 - (t - hold) / r);
  }
  return v;
}

/** RBJ biquad filter (state per instance). */
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0; x1 = 0; x2 = 0; y1 = 0; y2 = 0;
  constructor(type: "lp" | "hp" | "bp" | "peak" | "lowshelf" | "highshelf" = "lp", freq = 1000, q = 0.707, gainDb = 0) { this.set(type, freq, q, gainDb); }
  set(type: string, freq: number, q = 0.707, gainDb = 0) {
    const w = TAU * Math.min(freq, SR * 0.45) / SR, cw = Math.cos(w), sw = Math.sin(w), alpha = sw / (2 * q), A = Math.pow(10, gainDb / 40);
    let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    if (type === "lp") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
    else if (type === "hp") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
    else if (type === "bp") { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
    else if (type === "peak") { b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A; }
    else if (type === "lowshelf" || type === "highshelf") {
      const sq = 2 * Math.sqrt(A) * alpha, sgn = type === "lowshelf" ? 1 : -1;
      b0 = A * ((A + 1) - sgn * (A - 1) * cw + sq); b1 = sgn * 2 * A * ((A - 1) - sgn * (A + 1) * cw); b2 = A * ((A + 1) - sgn * (A - 1) * cw - sq);
      a0 = (A + 1) + sgn * (A - 1) * cw + sq; a1 = -sgn * 2 * ((A - 1) + sgn * (A + 1) * cw); a2 = (A + 1) + sgn * (A - 1) * cw - sq;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y;
  }
  process(buf: Float32Array) { for (let i = 0; i < buf.length; i++) buf[i] = this.run(buf[i]); }
}

/** Cheap one-pole low-pass for per-sample sweeps. */
export class OnePole { z = 0; run(x: number, coef: number) { this.z += coef * (x - this.z); return this.z; } }
export const onePoleCoef = (freq: number) => 1 - Math.exp(-TAU * Math.min(freq, SR * 0.45) / SR);

/** Freeverb-style stereo reverb (8 combs + 4 allpasses per side). */
export function reverb(input: Stereo, { size = 0.84, damp = 0.35, width = 1, preDelay = 0.02 } = {}): Stereo {
  const n = input.L.length, out = stereo(n);
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], alls = [556, 441, 341, 225];
  const pre = Math.floor(preDelay * SR);
  for (const [ch, spread] of [["L", 0], ["R", 23]] as const) {
    const src = input[ch], dst = out[ch];
    const cb = combs.map((c) => ({ buf: new Float32Array(c + spread), i: 0, f: 0 }));
    const ab = alls.map((a) => ({ buf: new Float32Array(a + spread), i: 0 }));
    for (let i = 0; i < n; i++) {
      const x = (i >= pre ? src[i - pre] : 0) * 0.015;
      let s = 0;
      for (const c of cb) {
        const y = c.buf[c.i]; c.f = y * (1 - damp) + c.f * damp; c.buf[c.i] = x + c.f * size; c.i = (c.i + 1) % c.buf.length; s += y;
      }
      for (const a of ab) { const b = a.buf[a.i]; const y = -s + b; a.buf[a.i] = s + b * 0.5; a.i = (a.i + 1) % a.buf.length; s = y; }
      dst[i] = s;
    }
  }
  if (width < 1) for (let i = 0; i < n; i++) { const m = (out.L[i] + out.R[i]) / 2; out.L[i] = m + (out.L[i] - m) * width; out.R[i] = m + (out.R[i] - m) * width; }
  return out;
}

/** Ping-pong delay synced to tempo. */
export function delay(input: Stereo, seconds: number, feedback = 0.38, tone = 3500): Stereo {
  const n = input.L.length, out = stereo(n), d = Math.max(1, Math.floor(seconds * SR));
  const bl = new Float32Array(d), br = new Float32Array(d); const lpL = new OnePole(), lpR = new OnePole(), c = onePoleCoef(tone);
  for (let i = 0, j = 0; i < n; i++, j = (j + 1) % d) {
    const yl = bl[j], yr = br[j];
    bl[j] = lpL.run(input.L[i] + yr * feedback, c); br[j] = lpR.run(input.R[i] * 0.3 + yl * feedback, c);
    out.L[i] = yl; out.R[i] = yr;
  }
  return out;
}

/** Stereo chorus (two modulated delay lines). */
export function chorus(buf: Stereo, depth = 0.004, rate = 0.6, mix = 0.45) {
  const n = buf.L.length, max = Math.ceil((depth * 2 + 0.01) * SR) + 2;
  const hl = new Float32Array(max), hr = new Float32Array(max);
  for (let i = 0; i < n; i++) {
    const w = i % max; hl[w] = buf.L[i]; hr[w] = buf.R[i];
    const t = i / SR;
    const dl = (0.008 + depth * (1 + Math.sin(TAU * rate * t))) * SR, dr = (0.008 + depth * (1 + Math.sin(TAU * rate * t + 1.7))) * SR;
    const rl = (w - dl + max * 4) % max, rr = (w - dr + max * 4) % max;
    const il = Math.floor(rl), ir = Math.floor(rr), fl = rl - il, fr = rr - ir;
    const vl = hl[il] * (1 - fl) + hl[(il + 1) % max] * fl, vr = hr[ir] * (1 - fr) + hr[(ir + 1) % max] * fr;
    buf.L[i] = buf.L[i] * (1 - mix) + vr * mix; buf.R[i] = buf.R[i] * (1 - mix) + vl * mix;
  }
}

/** Tape: gentle wow/flutter pitch drift + warm saturation + soft high roll-off (lofi character). */
export function tape(buf: Stereo, amount = 1, seed = 1) {
  const n = buf.L.length, max = Math.ceil(0.02 * SR);
  const hl = new Float32Array(max), hr = new Float32Array(max);
  const lpL = new OnePole(), lpR = new OnePole(), c = onePoleCoef(14000 - 5000 * amount);
  const ph = (seed % 100) / 100;
  for (let i = 0; i < n; i++) {
    const w = i % max; hl[w] = buf.L[i]; hr[w] = buf.R[i];
    const t = i / SR;
    const dd = (0.006 + 0.0011 * amount * Math.sin(TAU * (0.45 * t + ph)) + 0.0002 * amount * Math.sin(TAU * 6.3 * t)) * SR;
    const r = (w - dd + max * 4) % max, ii = Math.floor(r), f = r - ii;
    const l = hl[ii] * (1 - f) + hl[(ii + 1) % max] * f, rr = hr[ii] * (1 - f) + hr[(ii + 1) % max] * f;
    buf.L[i] = lpL.run(Math.tanh(l * (1 + 0.6 * amount)) / (1 + 0.25 * amount), c);
    buf.R[i] = lpR.run(Math.tanh(rr * (1 + 0.6 * amount)) / (1 + 0.25 * amount), c);
  }
}

/** Sidechain "pump": duck a bus every time the kick hits. */
export function duck(buf: Stereo, kickTimes: number[], depth = 0.5, release = 0.22) {
  if (!kickTimes.length) return;
  const n = buf.L.length; let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (k + 1 < kickTimes.length && kickTimes[k + 1] <= t) k++;
    const since = t - kickTimes[k];
    if (since < 0 || since > release * 3) continue;
    const g = 1 - depth * Math.exp(-since / release) * Math.min(1, since / 0.004 + 0.2);
    buf.L[i] *= g; buf.R[i] *= g;
  }
}

/** Mix `src` into `dst` with gain. */
export function mixInto(dst: Stereo, src: Stereo, gain = 1) {
  for (let i = 0; i < dst.L.length; i++) { dst.L[i] += src.L[i] * gain; dst.R[i] += src.R[i] * gain; }
}

/** Filter a stereo bus in place. */
export function eq(buf: Stereo, type: "lp" | "hp" | "peak" | "lowshelf" | "highshelf", freq: number, q = 0.707, gain = 0) {
  new Biquad(type, freq, q, gain).process(buf.L); new Biquad(type, freq, q, gain).process(buf.R);
}

/** Master: glue compression + soft clip + peak normalise. */
export function master(buf: Stereo, targetPeak = 0.89) {
  const n = buf.L.length; let env = 0;
  const att = Math.exp(-1 / (0.01 * SR)), rel = Math.exp(-1 / (0.15 * SR)), thr = 0.5, ratio = 3;
  let peak0 = 1e-9;
  for (let i = 0; i < n; i++) peak0 = Math.max(peak0, Math.abs(buf.L[i]), Math.abs(buf.R[i]));
  const pre = 0.9 / peak0;
  for (let i = 0; i < n; i++) {
    const l = buf.L[i] * pre, r = buf.R[i] * pre, lvl = Math.max(Math.abs(l), Math.abs(r));
    env = lvl > env ? att * env + (1 - att) * lvl : rel * env + (1 - rel) * lvl;
    const g = env > thr ? Math.pow(env / thr, 1 / ratio - 1) : 1;
    buf.L[i] = Math.tanh(l * g * 1.2) / 1.05; buf.R[i] = Math.tanh(r * g * 1.2) / 1.05;
  }
  let peak = 1e-9;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(buf.L[i]), Math.abs(buf.R[i]));
  const g = targetPeak / peak;
  for (let i = 0; i < n; i++) { buf.L[i] *= g; buf.R[i] *= g; }
}

/** 16-bit stereo WAV. */
export function toWav(buf: Stereo): Buffer {
  const n = buf.L.length, out = Buffer.alloc(44 + n * 4);
  out.write("RIFF", 0); out.writeUInt32LE(36 + n * 4, 4); out.write("WAVE", 8); out.write("fmt ", 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(SR, 24);
  out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(buf.L[i] * 32767))), 44 + i * 4);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(buf.R[i] * 32767))), 46 + i * 4);
  }
  return out;
}
