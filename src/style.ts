/**
 * Picks a unique visual style for each video, while keeping one recognisable channel look
 * (same typography system, layout grid, soft shadows and title card design).
 */
import { chooseScene, type SceneSpec } from "./scene.js";

export type Mood = "sad" | "love" | "happy" | "calm";
/** scene = original generated landscape art · ai_image = AI scenery · library = your uploaded photos · dreamy = soft light blobs */
export type BgType = "scene" | "ai_image" | "library" | "dreamy";
export type Anim = "fade" | "rise" | "focus" | "karaoke";
export type Particles = "none" | "dust" | "fireflies" | "stars" | "snow" | "bokeh";

export interface VideoStyle {
  seed: number;
  mood: Mood;
  palette: { name: string; c0: string; c1: string; c2: string; highlight: string; dim: string };
  background: BgType;
  scene: SceneSpec;
  aiScene: string; // prompt subject for AI images
  font: string;
  animation: Anim;
  particles: Particles;
  visualizer: "none" | "line";
  layout: "center" | "lower";
  transition: "fade" | "rise" | "focus";
  panSpeed: number;
}

const PALETTES: Record<Mood, VideoStyle["palette"][]> = {
  sad: [
    { name: "midnight blue", c0: "0b1026", c1: "1d2b4f", c2: "3b5277", highlight: "bcd4ff", dim: "8aa4c8" },
    { name: "silver rain", c0: "14161c", c1: "2a2f3a", c2: "56627a", highlight: "dfe6f2", dim: "9aa5b1" },
    { name: "violet night", c0: "120e22", c1: "2b2346", c2: "5a4f86", highlight: "d9d0ff", dim: "a39fc0" },
  ],
  love: [
    { name: "rose dusk", c0: "1c0f24", c1: "4a2448", c2: "a2507e", highlight: "ffc6de", dim: "d6a2c4" },
    { name: "peach glow", c0: "26131f", c1: "6a3346", c2: "e08a8a", highlight: "ffd9c7", dim: "f3b6c0" },
    { name: "lilac", c0: "17122a", c1: "3e2e66", c2: "9a7ad0", highlight: "eadcff", dim: "c3b2e6" },
  ],
  happy: [
    { name: "golden hour", c0: "2a1a10", c1: "8a4b22", c2: "f2b05a", highlight: "ffe9b8", dim: "ffd59a" },
    { name: "coral", c0: "2a1018", c1: "9a3a4a", c2: "ff9a76", highlight: "ffe3d6", dim: "ffc0a8" },
    { name: "fresh mint", c0: "0c2420", c1: "1f6a5a", c2: "7fd8b4", highlight: "dcfff0", dim: "a8e8cf" },
  ],
  calm: [
    { name: "tea hills", c0: "0c1f1c", c1: "24524a", c2: "6fa898", highlight: "dbfff4", dim: "a9d8c2" },
    { name: "moonlight", c0: "0a1020", c1: "1f3352", c2: "5a7aa6", highlight: "e6eeff", dim: "aab8d3" },
    { name: "lavender mist", c0: "141224", c1: "38345e", c2: "8a86b8", highlight: "efeaff", dim: "b8b0d8" },
  ],
};

const AI_SCENES: Record<Mood, string[]> = {
  sad: ["rain drops on a window at night with soft blurred city lights", "an empty railway platform in the misty Sri Lankan hills at dusk",
    "a lonely wooden boat on a calm grey lake under heavy clouds", "moonlight over a dark ocean with gentle waves"],
  love: ["a lotus pond at golden sunset with soft glowing light", "paper lanterns floating over a calm river at night",
    "a quiet beach in southern Sri Lanka at pink sunset", "fairy lights and soft bokeh in a cosy evening garden"],
  happy: ["bright green paddy fields under a blue sky with soft clouds", "a tropical beach with palm trees in warm morning sun",
    "a field of sunflowers glowing in golden sunlight", "hot air balloons over green hills at sunrise"],
  calm: ["misty tea plantations in the Sri Lankan hill country at dawn", "a still mountain lake reflecting pine trees at sunrise",
    "a starry night sky over a quiet lake", "soft clouds drifting over distant blue mountains"],
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}
const pick = <T,>(r: () => number, arr: readonly T[]): T => arr[Math.floor(r() * arr.length) % arr.length];

/** Guess mood from Sinhala keywords when no AI is configured. */
export function guessMood(lyrics: string): Mood {
  const score = { sad: 0, love: 0, happy: 0, calm: 0 } as Record<Mood, number>;
  const kw: [Mood, RegExp][] = [
    ["sad", /දුක|කඳුළ|හැඬු|වේදනා|තනි|වෙන්ව|අමතක|සුසුම්/g],
    ["love", /ආදර|ප්‍රේම|හදවත|සෙනෙහ|පෙම්|ළඟින්|ඔබ\s?මගේ/g],
    ["happy", /සතුට|සිනහ|ප්‍රීති|නටන|උත්සව|හිනා/g],
    ["calm", /සඳ|රෑ|නිදි|සීතල|මීදුම|මුහුද|ගඟ|සන්සුන්/g],
  ];
  for (const [m, re] of kw) score[m] += (lyrics.match(re) ?? []).length;
  const best = (Object.entries(score) as [Mood, number][]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : "calm";
}

export interface StyleOptions {
  backgrounds: string[];
  fonts: string[];
  animations: string[];
  visualizer: boolean;
  particles: boolean;
  info_card: boolean;
  end_screen?: boolean;
}

// map older setting values to the new ones
const BG_ALIAS: Record<string, BgType> = { gradient: "dreamy", aurora: "dreamy", bokeh: "scene", starfield: "scene", scene: "scene", ai_image: "ai_image", library: "library", dreamy: "dreamy" };
const ANIM_ALIAS: Record<string, Anim> = { fade: "fade", slide: "rise", pop: "focus", rise: "rise", focus: "focus", karaoke: "karaoke" };
const FONT_OK = ["Lyrics Yaldevi", "Lyrics Abhaya", "Lyrics Sans Sinhala", "Lyrics Gemunu", "Lyrics Serif Sinhala"];

/** Choose a style that differs from recent videos (no repeat of background + palette + animation). */
export function chooseStyle(mood: Mood, opts: StyleOptions, recent: Partial<VideoStyle>[], available: { ai: boolean; library: boolean }, seed = Date.now()): VideoStyle {
  let bgs = [...new Set((opts.backgrounds ?? []).map((b) => BG_ALIAS[b]).filter(Boolean))] as BgType[];
  bgs = bgs.filter((b) => (b === "ai_image" ? available.ai : b === "library" ? available.library : true));
  if (!bgs.length) bgs = ["scene"];
  const anims = [...new Set((opts.animations ?? []).map((x) => ANIM_ALIAS[x]).filter(Boolean))] as Anim[];
  const fonts = (opts.fonts ?? []).filter((f) => FONT_OK.includes(f));

  for (let attempt = 0; attempt < 40; attempt++) {
    const sd = seed + attempt * 7919;
    const r = rng(sd);
    const scene = chooseScene(mood, sd);
    const night = scene.time === "night" || scene.time === "dusk";
    const particleChoices: Particles[] = night ? ["stars", "fireflies", "dust"] : scene.time === "golden" || scene.time === "sunset" ? ["dust", "bokeh", "fireflies"] : ["dust", "snow", "bokeh"];
    const style: VideoStyle = {
      seed: sd,
      mood,
      palette: pick(r, PALETTES[mood]),
      background: pick(r, bgs),
      scene,
      aiScene: pick(r, AI_SCENES[mood]),
      font: pick(r, fonts.length ? fonts : ["Lyrics Yaldevi", "Lyrics Abhaya"]),
      animation: pick(r, anims.length ? anims : ["rise", "focus", "fade"] as Anim[]),
      particles: opts.particles ? pick(r, particleChoices) : "none",
      visualizer: opts.visualizer ? "line" : "none",
      layout: pick(r, ["center", "center", "lower"] as const),
      transition: pick(r, ["fade", "rise", "focus"] as const),
      panSpeed: 0.6 + r() * 0.8,
    };
    // the scene's own light colour becomes the accent so text and scene match
    if (style.background === "scene") style.palette = { ...style.palette, highlight: scene.glow };
    const clash = recent.slice(0, 5).some((p) => p?.background === style.background && p?.palette?.name === style.palette.name && p?.animation === style.animation);
    const sameScene = recent.slice(0, 3).some((p) => p?.scene && p.scene.time === scene.time && p.scene.terrain === scene.terrain);
    if (!clash && !(style.background === "scene" && sameScene)) return style;
  }
  return chooseStyle(mood, opts, [], available, seed + 1);
}

export function imagePrompt(style: VideoStyle): string {
  return `Cinematic, calm, high-quality 16:9 wallpaper photograph: ${style.aiScene}. ` +
    `Soft natural light, gentle depth of field, ${style.mood} atmosphere, muted elegant colours, ` +
    `plenty of calm empty space in the centre for text, slightly dark and moody so white text is readable. ` +
    `No people, no faces, no text, no letters, no logos, no watermark.`;
}
