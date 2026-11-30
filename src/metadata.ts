import { extractJson, textTask } from "./ai.js";

export interface SongMeta {
  title: string; title_en?: string | null; singer: string; lyricist: string; composer: string;
  label_owner: string; license_type: string; required_credit: string; monetization_allowed: boolean; lyrics: string;
}

const clamp = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");

export function templateTitle(s: SongMeta): string {
  const name = s.title_en ? `${s.title} (${s.title_en})` : s.title;
  const full = `${name} - ${s.singer} | Sinhala Lyrics Video | සිංහල ලිරික්ස්`;
  if (full.length <= 100) return full;
  const short = `${s.title} - ${s.singer} | Sinhala Lyrics | ලිරික්ස්`;
  return clamp(short, 100);
}

/** Credits are always built from the library data — never written by AI. */
export function creditsBlock(s: SongMeta): string {
  const lines = [
    `🎵 Song: ${s.title}${s.title_en ? ` (${s.title_en})` : ""}`,
    `🎤 Singer: ${s.singer}`,
    s.lyricist && `✍️ Lyrics: ${s.lyricist}`,
    s.composer && `🎼 Music: ${s.composer}`,
    s.label_owner && `📀 Label: ${s.label_owner}`,
    "",
    s.license_type === "own" ? "Original music — all rights reserved." :
      s.license_type === "royalty_free" ? `Royalty-free / licensed music${s.label_owner ? ` from ${s.label_owner}` : ""}.` :
      `Used with permission from ${s.label_owner || "the rights owner"}.`,
    s.required_credit || undefined,
  ].filter((x): x is string => typeof x === "string");
  return lines.join("\n");
}

function hashtags(s: SongMeta): string[] {
  const clean = (x: string) => "#" + x.replace(/[^\p{L}\p{N}]/gu, "");
  return [clean(s.singer), "#SinhalaSongs", "#SinhalaLyrics", "#සිංහලසින්දු", "#LyricsVideo", "#SriLanka"].filter((h) => h.length > 2);
}

function baseTags(s: SongMeta): string[] {
  return [s.title, s.title_en ?? "", s.singer, `${s.singer} songs`, `${s.title} lyrics`, "sinhala lyrics", "sinhala songs",
    "sinhala lyrics video", "සිංහල ලිරික්ස්", "සිංහල සින්දු", "new sinhala songs", "sinhala song lyrics", "lyrics video",
    s.lyricist, s.composer].filter(Boolean) as string[];
}

/** YouTube limits: title ≤100, description ≤5000, tags total ≤500 chars. */
function fitTags(tags: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const t of [...new Set(tags.map((x) => x.replace(/[<>,]/g, "").trim()).filter(Boolean))]) {
    const cost = t.length + (t.includes(" ") ? 2 : 0) + 1;
    if (total + cost > 480 || t.length > 100) continue;
    out.push(t); total += cost;
  }
  return out;
}

const SYSTEM = "You write YouTube metadata for a Sinhala lyrics channel. Never invent song credits, facts, awards, or claims about the artists. Output only JSON.";

export async function buildMetadata(s: SongMeta, mood: string) {
  const firstLines = s.lyrics.split("\n").filter(Boolean).slice(0, 4).join(" / ");
  let title = templateTitle(s);
  const t = extractJson<{ title?: string }>(await textTask("titles", SYSTEM,
    `Song: "${s.title}"${s.title_en ? ` (English: ${s.title_en})` : ""}, singer: ${s.singer}, mood: ${mood}.\n` +
    `Write a catchy, SEO-friendly YouTube title (max 95 characters) that MUST contain the exact song name "${s.title}" and singer "${s.singer}", ` +
    `the words "Sinhala Lyrics" and "සිංහල ලිරික්ස්". Format like: Song Name - Singer | Sinhala Lyrics Video | සිංහල ලිරික්ස්. ` +
    `Reply as {"title":"..."}`));
  if (t?.title && t.title.includes(s.title) && t.title.includes(s.singer) && t.title.length <= 100) title = t.title.trim();

  let intro = `${s.title} by ${s.singer} with full Sinhala lyrics on screen. ${s.singer} ගේ "${s.title}" ගීතය සිංහල ලිරික්ස් සමඟ. 🎧 Use headphones for the best experience.`;
  let extraTags: string[] = [];
  const d = extractJson<{ intro?: string; tags?: string[] }>(await textTask("descriptions", SYSTEM,
    `Song: "${s.title}" by ${s.singer}. Mood: ${mood}. First lyric lines (for feeling only, do not quote more than one line): ${firstLines}\n` +
    `Write a warm 2–3 sentence YouTube description intro in Sinhala and English (max 400 characters). Do NOT mention credits, labels, or permissions. ` +
    `Also give 10 popular, relevant search tags (Sinhala and English). Reply as {"intro":"...","tags":["..."]}`));
  if (d?.intro && d.intro.length < 600) intro = d.intro.trim();
  if (Array.isArray(d?.tags)) extraTags = d!.tags.filter((x) => typeof x === "string").slice(0, 15);

  const tags = fitTags([...baseTags(s), ...extraTags]);
  const description = clamp([
    intro,
    "",
    creditsBlock(s),
    "",
    "🔔 Subscribe for more Sinhala songs with lyrics.",
    "",
    hashtags(s).join(" "),
  ].join("\n"), 4900);

  let hook = "";
  const th = extractJson<{ text?: string }>(await textTask("thumbnails", SYSTEM,
    `Song "${s.title}" by ${s.singer}, mood ${mood}. First lines: ${firstLines}\nGive a very short, emotional thumbnail tagline in Sinhala (max 18 characters, no quotes, no emojis). Reply as {"text":"..."}`));
  if (th?.text && th.text.length <= 24 && /[඀-෿]/.test(th.text)) hook = th.text.trim();

  return { title, description, tags, hook };
}

/** Metadata for original (AI-assisted) music tracks — honest about how the music was made. */
export async function buildMusicMetadata(song: { title: string; genre?: string | null; ai_prompt?: string | null; ai_model?: string | null; source?: string; audio_duration?: number | null }, channel: string) {
  const genre = (song.genre ?? "original music").replace(/\b\w/g, (c) => c.toUpperCase());
  const uses: Record<string, string> = { "Lofi Chill": "Study & Relax", "Ambient": "Sleep & Focus", "Piano Relax": "Relax & Sleep", "Deep House": "Night Drive",
    "Synthwave": "Retro Night Drive", "Epic Orchestral": "Epic Motivation", "Cinematic Electronic": "Focus & Dreams", "Future Bass": "Energy Boost" };
  let title = clamp(`${song.title} | ${genre} Music${uses[genre] ? ` for ${uses[genre]}` : ""}`, 100);
  const t = extractJson<{ title?: string }>(await textTask("titles", SYSTEM,
    `Original ${genre} instrumental track called "${song.title}". Write a catchy SEO YouTube title (max 90 chars) that starts with "${song.title} |" and names the genre and a use (study, relax, focus, drive…). Reply {"title":"..."}`));
  if (t?.title && t.title.startsWith(song.title) && t.title.length <= 100) title = t.title.trim();
  let intro = `${song.title} — an original ${genre.toLowerCase()} track. Put on your headphones and enjoy. 🎧`;
  let extra: string[] = [];
  const d = extractJson<{ intro?: string; tags?: string[] }>(await textTask("descriptions", SYSTEM,
    `Original ${genre} instrumental "${song.title}". Sound: ${song.ai_prompt ?? ""}\nWrite a 2-sentence atmospheric YouTube description (max 300 chars) and 12 popular search tags. Reply {"intro":"...","tags":["..."]}`));
  if (d?.intro && d.intro.length < 500) intro = d.intro.trim();
  if (Array.isArray(d?.tags)) extra = d!.tags.filter((x) => typeof x === "string").slice(0, 15);
  const ai = song.source === "ai";
  const builtin = String(song.ai_model ?? "").startsWith("nightwave-composer");
  const description = clamp([
    intro, "",
    `🎵 Track: ${song.title}`,
    `🎹 Genre: ${genre}`,
    `🎧 Original music by ${channel}`,
    ai ? (builtin ? `🎛️ Composed and produced by ${channel}'s own generative music software.` : `🤖 Created with AI assistance (ElevenLabs Music) and produced for ${channel}.`) : "",
    "", "🔔 Subscribe for a new original track every day.", "",
    [`#${genre.replace(/\s+/g, "")}`, "#OriginalMusic", builtin ? "#GenerativeMusic" : "#AIMusic", "#Instrumental", "#ChillMusic", "#Music"].join(" "),
  ].filter((x) => x !== undefined).join("\n").replace(/\n{3,}/g, "\n\n"), 4900);
  const tags = fitTags([song.title, genre, `${genre} music`, "instrumental music", "original music", "relaxing music", "study music", "focus music", "chill music", "background music", ...extra]);
  return { title, description, tags, hook: "" };
}
