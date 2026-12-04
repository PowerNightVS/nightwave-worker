import fs from "node:fs";
import { google } from "googleapis";
import { config } from "./config.js";
import { db, log } from "./db.js";

export async function youtubeClient() {
  const { data: tok } = await db().from("youtube_tokens").select("*").eq("id", 1).maybeSingle();
  if (!tok?.refresh_token) throw new Error("YouTube is not connected — open the Channel page and click Connect.");
  const oauth = new google.auth.OAuth2(config.googleClientId, config.googleClientSecret);
  oauth.setCredentials({ refresh_token: tok.refresh_token });
  oauth.on("tokens", async (t) => {
    await db().from("youtube_tokens").update({ access_token: t.access_token ?? null, expiry: t.expiry_date ? new Date(t.expiry_date).toISOString() : null, ...(t.refresh_token ? { refresh_token: t.refresh_token } : {}) }).eq("id", 1);
  });
  return google.youtube({ version: "v3", auth: oauth });
}

export async function uploadVideo(o: {
  file: string; thumbnail?: string; title: string; description: string; tags: string[];
  privacyStatus: string; categoryId: string; publishAt?: string | null; syntheticMedia?: boolean; onProgress?: (f: number) => void;
  /** metadata language and spoken language ("zxx" = instrumental, no words) */ language?: string; audioLanguage?: string;
}): Promise<{ id: string; url: string }> {
  const yt = await youtubeClient();
  const size = fs.statSync(o.file).size;
  // YouTube can publish at an exact time only for public videos uploaded as private + publishAt
  const scheduled = o.privacyStatus === "public" && !!o.publishAt && new Date(o.publishAt).getTime() > Date.now() + 15 * 60_000;
  const res = await yt.videos.insert({
    part: ["snippet", "status"],
    notifySubscribers: true,
    requestBody: {
      snippet: { title: o.title, description: o.description, tags: o.tags, categoryId: o.categoryId, defaultLanguage: o.language ?? "si", defaultAudioLanguage: o.audioLanguage ?? "si" },
      status: scheduled
        ? { privacyStatus: "private", publishAt: o.publishAt!, selfDeclaredMadeForKids: false, embeddable: true, license: "youtube", containsSyntheticMedia: !!o.syntheticMedia }
        : { privacyStatus: o.privacyStatus, selfDeclaredMadeForKids: false, embeddable: true, license: "youtube", containsSyntheticMedia: !!o.syntheticMedia },
    },
    media: { body: fs.createReadStream(o.file) },
  }, {
    onUploadProgress: (e: { bytesRead: number }) => o.onProgress?.(e.bytesRead / size),
  });
  const id = res.data.id!;
  if (o.thumbnail) {
    try {
      await yt.thumbnails.set({ videoId: id, media: { mimeType: "image/jpeg", body: fs.createReadStream(o.thumbnail) } });
    } catch (e) {
      await log("warn", "Thumbnail upload failed — verify your channel (phone verification) to allow custom thumbnails", { error: String(e) });
    }
  }
  return { id, url: `https://www.youtube.com/watch?v=${id}` };
}

/**
 * Daily check of uploaded videos. The public YouTube Data API does NOT expose Content ID claim details
 * (only YouTube Studio / the partner Content ID API do). What we CAN see: rejected uploads (reason "claim",
 * "copyright", "duplicate"…), blocked regions, and videos taken down. Anything suspicious is flagged.
 */
export async function checkVideos(ids: string[]) {
  const yt = await youtubeClient();
  const out: Record<string, { status: string; details: any }> = {};
  for (let i = 0; i < ids.length; i += 50) {
    const r = await yt.videos.list({ part: ["status", "contentDetails", "statistics"], id: ids.slice(i, i + 50) });
    const found = new Set<string>();
    for (const v of r.data.items ?? []) {
      found.add(v.id!);
      const st = v.status ?? {};
      const blocked = v.contentDetails?.regionRestriction?.blocked ?? [];
      let status = "ok";
      if (st.uploadStatus === "rejected") status = st.rejectionReason === "claim" || st.rejectionReason === "copyright" ? "claimed" : "rejected";
      else if (blocked.length) status = "blocked";
      out[v.id!] = { status, details: { uploadStatus: st.uploadStatus, rejectionReason: st.rejectionReason, privacyStatus: st.privacyStatus, blockedRegions: blocked, views: v.statistics?.viewCount } };
    }
    for (const id of ids.slice(i, i + 50)) if (!found.has(id)) out[id] = { status: "removed", details: { note: "Video not found — it may have been removed or made private by YouTube." } };
  }
  return out;
}
