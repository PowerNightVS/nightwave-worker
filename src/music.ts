/**
 * Original AI music generation (ElevenLabs Music API).
 * Each day picks a different genre/mood/instrument mix so the channel never repeats itself.
 */
import { db } from "./db.js";
import { extractJson, textTask } from "./ai.js";
import type { Mood } from "./style.js";

export interface MusicSettings {
  genres: string[];
  vocals: boolean;
  min_seconds: number;
  max_seconds: number;
  prompt_extra: string;
}

export const DEFAULT_MUSIC: MusicSettings = {
  genres: ["cinematic electronic", "lofi chill", "ambient", "synthwave", "epic orchestral", "deep house", "piano relax", "future bass"],
  vocals: false, min_seconds: 150, max_seconds: 210, prompt_extra: "",
};

/** sound recipes per genre: [instruments, production, mood] */
const RECIPES: Record<string, { inst: string[]; prod: string[]; mood: Mood; tempo: [number, number] }> = {
  "cinematic electronic": { inst: ["shimmering synth arpeggios", "airy vocal pads", "supersaw chords", "glittering bells", "deep pulsing bass"], prod: ["wide cinematic stereo", "crisp modern mix"], mood: "calm", tempo: [120, 130] },
  "lofi chill": { inst: ["mellow Rhodes piano", "dusty boom-bap drums", "warm upright bass", "soft jazz guitar", "vinyl crackle"], prod: ["warm tape saturation", "lo-fi vintage texture"], mood: "calm", tempo: [70, 88] },
  "ambient": { inst: ["evolving synth pads", "soft granular textures", "distant piano notes", "gentle field-recording air", "slow bowed strings"], prod: ["spacious reverb", "floating, weightless mix"], mood: "calm", tempo: [60, 75] },
  "synthwave": { inst: ["retro analog synth leads", "gated reverb drums", "driving arpeggiated bass", "lush 80s pads"], prod: ["neon retro 80s production", "punchy analog warmth"], mood: "happy", tempo: [100, 118] },
  "epic orchestral": { inst: ["soaring strings", "heroic French horns", "thunderous taiko drums", "choir", "piano ostinato"], prod: ["big Hollywood trailer mix", "sweeping cinematic dynamics"], mood: "love", tempo: [90, 120] },
  "deep house": { inst: ["deep rolling bassline", "four-on-the-floor kick", "soulful chord stabs", "crisp hi-hats", "atmospheric pads"], prod: ["polished club mix", "smooth late-night groove"], mood: "happy", tempo: [118, 124] },
  "piano relax": { inst: ["solo grand piano", "soft string bed", "gentle cello", "light ambient pad"], prod: ["intimate warm recording", "emotional and delicate"], mood: "sad", tempo: [60, 80] },
  "future bass": { inst: ["wobbling supersaw chords", "chopped vocal chops", "punchy trap drums", "sparkling plucks", "sub bass"], prod: ["bright euphoric festival mix", "huge sidechained drops"], mood: "happy", tempo: [140, 160] },
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}

export interface TrackPlan { genre: string; mood: Mood; prompt: string; seconds: number; bpm: number }

/** Build a varied prompt; avoids the genres used in the last few tracks. */
export function planTrack(settings: MusicSettings, recentGenres: string[], seed = Date.now()): TrackPlan {
  const r = rng(seed);
  const genres = settings.genres.length ? settings.genres : DEFAULT_MUSIC.genres;
  const fresh = genres.filter((g) => !recentGenres.slice(0, Math.min(3, genres.length - 1)).includes(g));
  const genre = (fresh.length ? fresh : genres)[Math.floor(r() * (fresh.length || genres.length))];
  const rec = RECIPES[genre] ?? { inst: ["synths", "drums", "bass", "pads"], prod: ["modern polished mix"], mood: "calm" as Mood, tempo: [90, 120] as [number, number] };
  const pick = (a: string[], n: number) => [...a].sort(() => r() - 0.5).slice(0, n);
  const bpm = Math.round(rec.tempo[0] + r() * (rec.tempo[1] - rec.tempo[0]));
  const seconds = Math.round(settings.min_seconds + r() * Math.max(0, settings.max_seconds - settings.min_seconds));
  const arc = pick(["opens softly and builds to a powerful, euphoric peak before a calm fade-out", "starts with a gentle intro, grows into a rich full arrangement, then resolves peacefully",
    "has a dreamy intro, an uplifting main section with a memorable melody, and an emotional outro"], 1)[0];
  const prompt = `${genre} track at ${bpm} BPM: ${pick(rec.inst, 3).join(", ")}; ${pick(rec.prod, 1)[0]}. The music ${arc}. ` +
    `${settings.vocals ? "Include soft, wordless or simple vocals." : "Instrumental only, no vocals."} ${settings.prompt_extra}`.trim();
  return { genre, mood: rec.mood, prompt, seconds, bpm };
}

/** Compose the track. Returns MP3 bytes. */
export async function composeTrack(plan: TrackPlan, apiKey: string, instrumental: boolean, model = "music_v1"): Promise<Buffer> {
  const res = await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_192", {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: plan.prompt, music_length_ms: plan.seconds * 1000, model_id: model, force_instrumental: instrumental }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!res.ok) throw new Error(`ElevenLabs music failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 50_000) throw new Error("ElevenLabs returned an unexpectedly small audio file");
  return buf;
}

const WORDS_A = ["Celestial", "Neon", "Midnight", "Golden", "Crystal", "Velvet", "Silent", "Electric", "Lunar", "Solar", "Ocean", "Aurora", "Dream", "Echo", "Starlit", "Infinite"];
const WORDS_B = ["Rise", "Drift", "Horizon", "Skies", "Waves", "Pulse", "Bloom", "Lights", "Voyage", "Reverie", "Escape", "Glow", "Heights", "Tides", "Memories", "Orbit"];

/** A catchy, unique track title (AI if configured, otherwise from word lists). */
export async function nameTrack(plan: TrackPlan, taken: string[]): Promise<string> {
  const ai = extractJson<{ title?: string }>(await textTask("titles",
    "You name original instrumental music tracks for a YouTube music channel. Output only JSON.",
    `Genre: ${plan.genre}, mood: ${plan.mood}, ${plan.bpm} BPM. Description: ${plan.prompt}\nAlready used titles (do not repeat): ${taken.slice(0, 40).join(", ")}\n` +
    `Give one evocative, catchy 1–3 word English title. No artist names, no existing song titles. Reply {"title":"..."}`));
  const t = ai?.title?.replace(/["“”]/g, "").trim();
  if (t && t.length <= 40 && !taken.map((x) => x.toLowerCase()).includes(t.toLowerCase())) return t;
  const r = rng(Date.now());
  for (let i = 0; i < 50; i++) {
    const name = `${WORDS_A[Math.floor(r() * WORDS_A.length)]} ${WORDS_B[Math.floor(r() * WORDS_B.length)]}`;
    if (!taken.includes(name)) return name;
  }
  return `${WORDS_A[0]} ${WORDS_B[0]} ${new Date().toISOString().slice(0, 10)}`;
}

export const GENRE_LABEL = (g: string) => g.replace(/\b\w/g, (c) => c.toUpperCase());

export async function elevenKey(): Promise<string | null> {
  const { data } = await db().from("ai_keys").select("api_key").eq("provider", "elevenlabs").maybeSingle();
  return data?.api_key ?? process.env.ELEVENLABS_API_KEY ?? null;
}
