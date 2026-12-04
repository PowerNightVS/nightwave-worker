/**
 * YouTube channel setup for a lofi / chill mix channel, done through the official API:
 * channel description + keywords, a generated banner, one playlist per mix style, and home-page
 * sections that appear as soon as a playlist has its first video. Needs the full "youtube" scope
 * (reconnect YouTube once on the Channel page if the connection only allows uploads).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import { config } from "./config.js";
import { db, log, notifyOnce } from "./db.js";
import { ffmpeg } from "./ffmpeg.js";
import { renderScene } from "./scene.js";
import { chooseStyle } from "./style.js";
import { themeById, themes, type Theme } from "./mix.js";
import { youtubeClient } from "./youtube.js";

/** bump to make every channel run the setup again (e.g. after changing the texts below) */
export const SETUP_VERSION = 1;

interface Setup {
  version?: number;
  playlists?: Record<string, string>; // theme id → playlist id
  sections?: string[];                // theme ids that already have a home-page shelf
  banner_url?: string;
  done_at?: string;
  error?: string;
}

const fpath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
const isScopeError = (e: any) => e?.code === 403 || /insufficient|permission|scope/i.test(String(e?.message ?? e));

async function getSetup(): Promise<{ s: any; setup: Setup }> {
  const { data: s, error } = await db().from("settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return { s, setup: (s.channel_setup ?? {}) as Setup };
}
async function saveSetup(setup: Setup) {
  await db().from("settings").update({ channel_setup: setup }).eq("id", 1);
}

export function channelTexts(channel: string, all: Theme[]) {
  const styles = all.map((t) => `${t.emoji} ${t.name}`).join("\n");
  const description = [
    `${channel} — original lofi & chill music mixes for studying, working, relaxing and sleeping. 🌙`,
    "",
    "A brand-new long mix every day, each one with its own mood:",
    styles,
    "",
    "All music is original and made for this channel with AI music generation (ACE-Step), then mixed, mastered and curated by us.",
    "",
    "🎧 Put on your headphones, press play, and get lost in the moment.",
    "🔔 Subscribe and turn on notifications so you never miss a new mix.",
  ].join("\n").slice(0, 990);
  const words = ["lofi", "lofi hip hop", "study music", "chill beats", "relaxing music", "sleep music", "focus music", "jazz hop", "chillhop", "chillsynth",
    "beats to study to", "lofi mix", "ambient", "music for work", "coffee shop music", "rain lofi", channel];
  const keywords = words.map((w) => (w.includes(" ") ? `"${w}"` : w)).join(" ").slice(0, 490);
  return { description, keywords };
}

export function playlistTexts(t: Theme, channel: string) {
  return {
    title: `${t.emoji} ${t.name} | ${t.tag} mixes`.slice(0, 150),
    description: `Every ${t.name} mix from ${channel} in one place: original ${t.tag}, perfect for ${t.uses.replaceAll(" / ", ", ")}. A new mix is added automatically. 🎧`.slice(0, 4900),
  };
}

/** 2560×1440 banner: generated night scene + channel name in YouTube's safe area (1546×423 centre). */
export async function makeBanner(dir: string, channel: string) {
  const W = 2560, H = 1440;
  const st = chooseStyle("calm", { backgrounds: ["scene"] } as any, [], { ai: false, library: false });
  const scene = path.join(dir, "banner-scene.png");
  await renderScene(st.scene, W, H, scene);
  const hi = st.palette.highlight.replace("#", "");
  const bgr = (h: string, a = 0) => `&H${a.toString(16).padStart(2, "0")}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: T,Lyrics Poppins,150,&H00FFFFFF,&H00000000,&H90000000,&H00000000,1,0,0,0,100,100,26,0,1,0,6,5,0,0,0,1
Style: S,Lyrics Poppins,46,${bgr(hi)},&H00000000,&H90000000,&H00000000,0,0,0,0,100,100,14,0,1,0,3,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:01.00,T,,0,0,0,,{\\pos(${W / 2},${H / 2 - 40})}${channel.toUpperCase()}
Dialogue: 0,0:00:00.00,0:00:01.00,S,,0,0,0,,{\\pos(${W / 2},${H / 2 + 90})}LOFI · CHILL · STUDY MIXES — NEW EVERY DAY
`;
  const assPath = path.join(dir, "banner.ass");
  await fs.writeFile(assPath, ass);
  const out = path.join(dir, "banner.jpg");
  await ffmpeg(["-i", scene, "-vf", `scale=${W}:${H},vignette=angle=PI/5,ass='${fpath(assPath)}':fontsdir='${fpath(config.fontsDir)}'`, "-frames:v", "1", "-q:v", "3", out]);
  return out;
}

/** Run the channel setup once (and again whenever SETUP_VERSION changes or the owner presses "Run again"). */
export async function channelSetupTick() {
  const { s, setup } = await getSetup();
  if (setup.version === SETUP_VERSION) return;
  const { data: tok } = await db().from("youtube_tokens").select("scope").eq("id", 1).maybeSingle();
  if (!tok) return;
  if (!String(tok.scope ?? "").split(/\s+/).includes("https://www.googleapis.com/auth/youtube")) {
    await notifyOnce("channel_setup", "Reconnect YouTube to finish channel setup",
      "To create playlists, the banner and the channel description automatically, open the Channel page and press Reconnect (it asks for permission to manage your channel).", 72, "/channel");
    return;
  }
  const yt = await youtubeClient();
  const all = await themes();
  try {
    // ---- 1. description, keywords, language ----
    const me = await yt.channels.list({ part: ["id", "brandingSettings"], mine: true });
    const ch = me.data.items?.[0];
    if (!ch?.id) throw new Error("No YouTube channel found on this Google account");
    const t = channelTexts(s.channel_name || "NightWave", all);
    const branding = ch.brandingSettings ?? {};
    branding.channel = { ...(branding.channel ?? {}), description: t.description, keywords: t.keywords, defaultLanguage: "en" };

    // ---- 2. banner ----
    if (!setup.banner_url) {
      try {
        const dir = path.join(config.dataDir, "channel");
        await fs.mkdir(dir, { recursive: true });
        const file = await makeBanner(dir, s.channel_name || "NightWave");
        const up = await yt.channelBanners.insert({ media: { mimeType: "image/jpeg", body: createReadStream(file) } });
        if (up.data.url) setup.banner_url = up.data.url;
      } catch (e: any) {
        if (isScopeError(e)) throw e;
        await log("warn", "Channel banner upload failed — the rest of the setup continues", { error: String(e?.message ?? e).slice(0, 300) });
      }
    }
    if (setup.banner_url) branding.image = { ...(branding.image ?? {}), bannerExternalUrl: setup.banner_url };
    await yt.channels.update({ part: ["brandingSettings"], requestBody: { id: ch.id, brandingSettings: branding } });

    // ---- 3. one playlist per style (reuses playlists that already exist with the same title) ----
    const existing = new Map<string, string>();
    let pageToken: string | undefined;
    do {
      const r = await yt.playlists.list({ part: ["snippet"], mine: true, maxResults: 50, pageToken });
      for (const p of r.data.items ?? []) if (p.id && p.snippet?.title) existing.set(p.snippet.title, p.id);
      pageToken = r.data.nextPageToken ?? undefined;
    } while (pageToken);
    const playlists = { ...(setup.playlists ?? {}) };
    for (const th of all) {
      const pt = playlistTexts(th, s.channel_name || "NightWave");
      const id = playlists[th.id] ?? existing.get(pt.title);
      if (id) {
        await yt.playlists.update({ part: ["snippet", "status"], requestBody: { id, snippet: { title: pt.title, description: pt.description, defaultLanguage: "en" }, status: { privacyStatus: "public" } } }).catch(() => {});
        playlists[th.id] = id;
      } else {
        const r = await yt.playlists.insert({ part: ["snippet", "status"], requestBody: { snippet: { title: pt.title, description: pt.description, defaultLanguage: "en" }, status: { privacyStatus: "public" } } });
        if (r.data.id) playlists[th.id] = r.data.id;
      }
    }
    Object.assign(setup, { version: SETUP_VERSION, playlists, done_at: new Date().toISOString(), error: undefined });
    await saveSetup(setup);
    await log("info", `YouTube channel set up: description, keywords, ${setup.banner_url ? "banner, " : ""}${Object.keys(playlists).length} style playlists`);
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await saveSetup({ ...setup, error: msg });
    if (isScopeError(e)) {
      await notifyOnce("channel_setup", "Reconnect YouTube to finish channel setup", `YouTube refused a channel change (${msg}). Open the Channel page and press Reconnect.`, 72, "/channel");
    } else {
      await log("warn", `Channel setup failed (will retry next run): ${msg}`);
    }
  }
}

/** After a mix is uploaded: add it to its style playlist, and give that playlist a home-page shelf the first time. */
export async function addToStylePlaylist(videoId: string, themeId: string) {
  try {
    const { setup } = await getSetup();
    const playlistId = setup.playlists?.[themeId];
    if (!playlistId) return;
    const yt = await youtubeClient();
    await yt.playlistItems.insert({ part: ["snippet"], requestBody: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } } });
    const sections = setup.sections ?? [];
    if (!sections.includes(themeId)) {
      try {
        await yt.channelSections.insert({ part: ["snippet", "contentDetails"], requestBody: { snippet: { type: "singlePlaylist" }, contentDetails: { playlists: [playlistId] } } });
        await saveSetup({ ...setup, sections: [...sections, themeId] });
      } catch (e: any) {
        await log("warn", "Could not add a home-page section for the playlist (add it in YouTube Studio → Customisation → Layout)", { error: String(e?.message ?? e).slice(0, 300) });
        await saveSetup({ ...setup, sections: [...sections, themeId] }); // don't retry every upload
      }
    }
    const th = await themeById(themeId);
    await log("info", `Added the video to the "${th?.name ?? themeId}" playlist`);
  } catch (e: any) {
    await log("warn", "Could not add the video to its playlist", { error: String(e?.message ?? e).slice(0, 300) });
  }
}
