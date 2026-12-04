/**
 * Animated weather / light layers for mix videos (rain, snow, petals, embers, floating dust, twinkling stars),
 * drawn with ASS so libass renders them on top of the picture. Everything repeats exactly every L seconds,
 * so the loop stays seamless: each particle has a period that divides L, and events cut by the loop edge are
 * clipped with their position, rotation and transparency worked out at the cut.
 */
export type Fx = "rain" | "snow" | "petals" | "embers" | "dust" | "stars";

const ts = (t: number) => {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
};
const a2 = (a: number) => `&H${Math.max(0, Math.min(255, Math.round(a))).toString(16).padStart(2, "0").toUpperCase()}&`;

interface Particle {
  P: number; phase: number; T: number;            // period, start offset, visible time (T ≤ P)
  x0: number; y0: number; x1: number; y1: number; // straight path over T
  rot0?: number; rot1?: number;
  alpha: [number, number][];                       // [time 0..1 of T, ASS alpha 0 (solid)..255 (clear)]
  tags: string; shape: string; layer?: number;
}

function lerpKeys(keys: [number, number][], u: number) {
  if (u <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (u <= keys[i][0]) {
    const [ua, va] = keys[i - 1], [ub, vb] = keys[i];
    return va + ((vb - va) * (u - ua)) / Math.max(1e-6, ub - ua);
  }
  return keys[keys.length - 1][1];
}

function emit(p: Particle, L: number, out: string[]) {
  const n = Math.round(L / p.P);
  for (let k = -Math.ceil(p.T / p.P); k < n; k++) {
    const s = p.phase + k * p.P, e = s + p.T;
    const a = Math.max(0, s), b = Math.min(L, e);
    if (b - a < 0.02) continue;
    const ua = (a - s) / p.T, ub = (b - s) / p.T;
    const X = (u: number) => (p.x0 + (p.x1 - p.x0) * u).toFixed(1), Y = (u: number) => (p.y0 + (p.y1 - p.y0) * u).toFixed(1);
    let tags = `\\an5\\move(${X(ua)},${Y(ua)},${X(ub)},${Y(ub)})${p.tags}\\1a${a2(lerpKeys(p.alpha, ua))}`;
    if (p.rot0 !== undefined && p.rot1 !== undefined) {
      const r = (u: number) => (p.rot0! + (p.rot1! - p.rot0!) * u).toFixed(0);
      tags += `\\frz${r(ua)}\\t(0,${Math.round((b - a) * 1000)},\\frz${r(ub)})`;
    }
    for (const [u, v] of p.alpha) {
      if (u <= ua || u > ub) continue;
      const prev = Math.max(ua, p.alpha.filter(([uu]) => uu < u).pop()?.[0] ?? ua);
      tags += `\\t(${Math.round((prev - ua) * p.T * 1000)},${Math.round((u - ua) * p.T * 1000)},\\1a${a2(v)})`;
    }
    out.push(`Dialogue: ${p.layer ?? 1},${ts(a)},${ts(b)},F,,0,0,0,,{${tags}\\p1}${p.shape}`);
  }
}

const circle = (r: number) => `m ${r} 0 b ${r * 1.55} 0 ${r * 2} ${r * 0.45} ${r * 2} ${r} b ${r * 2} ${r * 1.55} ${r * 1.55} ${r * 2} ${r} ${r * 2} b ${r * 0.45} ${r * 2} 0 ${r * 1.55} 0 ${r} b 0 ${r * 0.45} ${r * 0.45} 0 ${r} 0`;
const petal = (s: number) => `m 0 0 b ${s * 0.6} ${-s * 0.5} ${s * 1.4} ${-s * 0.3} ${s * 2} 0 b ${s * 1.4} ${s * 0.4} ${s * 0.6} ${s * 0.5} 0 0`;
const sparkle = (s: number) => `m ${s} 0 l ${s * 1.18} ${s * 0.82} l ${s * 2} ${s} l ${s * 1.18} ${s * 1.18} l ${s} ${s * 2} l ${s * 0.82} ${s * 1.18} l 0 ${s} l ${s * 0.82} ${s * 0.82}`;

/** periods that divide the 120 s loop */
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];

export function fxAss(fx: Fx[], W: number, H: number, L: number, accent = "#FFD9A0", seed = 7) {
  let st = seed >>> 0 || 7;
  const r = () => ((st = (st * 1103515245 + 12345) >>> 0) / 4294967296);
  const sc = H / 1080;
  const bgr = (hex: string) => { const h = hex.replace("#", ""); return `&H${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}&`.toUpperCase(); };
  const ev: string[] = [];

  if (fx.includes("rain")) {
    for (let i = 0; i < 90; i++) {
      const P = pick(r, [0.8, 1, 1.2, 1.5]), len = (40 + r() * 50) * sc, x = r() * W * 1.15, drift = -0.18 * H;
      const near = r() < 0.25;
      emit({ P, phase: r() * P, T: P, x0: x, y0: -len, x1: x + drift, y1: H + len, alpha: [[0, near ? 0x40 : 0x80], [1, near ? 0x40 : 0x80]],
        tags: `\\1c&HF2E6DA&\\bord0\\shad0\\blur${near ? 1.2 : 0.6}\\frz${(-10).toFixed(0)}`, shape: `m 0 0 l ${(near ? 3 : 1.8) * sc} 0 l ${(near ? 3 : 1.8) * sc} ${len} l 0 ${len}` }, L, ev);
    }
  }
  if (fx.includes("snow")) {
    for (let i = 0; i < 90; i++) {
      const P = pick(r, [10, 12, 15, 20, 24]), x = r() * W * 1.2 - W * 0.1, rad = (2.5 + r() * 5) * sc;
      emit({ P, phase: r() * P, T: P, x0: x, y0: -20, x1: x + (r() - 0.3) * W * 0.25, y1: H + 20, alpha: [[0, 0x10], [1, 0x10]],
        tags: `\\1c&HFFFFFF&\\bord0\\shad0\\blur${(rad * 0.6).toFixed(1)}`, shape: circle(rad) }, L, ev);
    }
  }
  if (fx.includes("petals")) {
    for (let i = 0; i < 34; i++) {
      const P = pick(r, [12, 15, 20, 24]), x = r() * W * 1.1, s = (11 + r() * 10) * sc;
      emit({ P, phase: r() * P, T: P, x0: x, y0: -30, x1: x - W * (0.15 + r() * 0.3), y1: H + 30, rot0: r() * 360, rot1: r() * 360 + 540, alpha: [[0, 0x10], [1, 0x10]],
        tags: `\\1c&HD8C4FF&\\bord0\\shad0\\blur0.8`, shape: petal(s) }, L, ev);
    }
  }
  if (fx.includes("embers")) {
    for (let i = 0; i < 26; i++) {
      const P = pick(r, [5, 6, 8, 10]), T = P * (0.6 + r() * 0.4), x = W * (0.55 + r() * 0.4), y = H * (0.75 + r() * 0.2), rad = (2 + r() * 3) * sc;
      emit({ P, phase: r() * P, T, x0: x, y0: y, x1: x + (r() - 0.5) * 160 * sc, y1: y - H * (0.25 + r() * 0.3),
        alpha: [[0, 0xFF], [0.15, 0x20], [0.7, 0x60], [1, 0xFF]], tags: `\\1c&H3A9BFF&\\bord0\\shad0\\blur${(rad).toFixed(1)}`, shape: circle(rad) }, L, ev);
    }
  }
  if (fx.includes("dust")) {
    for (let i = 0; i < 34; i++) {
      const P = pick(r, [20, 24, 30, 40]), T = P, x = r() * W, y = r() * H, rad = (2.5 + r() * 4) * sc;
      const ang = r() * Math.PI * 2, dist = (60 + r() * 140) * sc;
      emit({ P, phase: r() * P, T, x0: x, y0: y, x1: x + Math.cos(ang) * dist, y1: y + Math.sin(ang) * dist - 40 * sc,
        alpha: [[0, 0xFF], [0.25, 0x18], [0.75, 0x18], [1, 0xFF]], tags: `\\1c${bgr(accent)}\\bord0\\shad0\\blur${(rad * 1.4).toFixed(1)}`, shape: circle(rad) }, L, ev);
    }
  }
  if (fx.includes("stars")) {
    for (let i = 0; i < 30; i++) {
      const P = pick(r, [4, 5, 6, 8]), x = r() * W, y = r() * H * 0.45, s = (3 + r() * 6) * sc;
      emit({ P, phase: r() * P, T: P, x0: x, y0: y, x1: x, y1: y, alpha: [[0, 0xE8], [0.4, 0xE8], [0.55, 0x10], [0.7, 0xE8], [1, 0xE8]],
        tags: `\\1c&HFFF8F0&\\bord0\\shad0\\blur0.8`, shape: sparkle(s), layer: 0 }, L, ev);
    }
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: F,Lyrics Poppins,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${ev.join("\n")}
`;
}
