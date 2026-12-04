import { NextResponse, type NextRequest } from "next/server";
import { google } from "googleapis";
import { requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  const { supabase } = await requireOwner();
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || request.nextUrl.origin;
  const back = (q: string) => NextResponse.redirect(`${origin}/channel?${q}`);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || state !== request.cookies.get("yt_oauth_state")?.value) return back("error=state");
  try {
    const oauth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, `${origin}/api/youtube/callback`);
    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) return back("error=no-refresh-token");
    oauth.setCredentials(tokens);
    const yt = google.youtube({ version: "v3", auth: oauth });
    const me = await yt.channels.list({ part: ["snippet"], mine: true });
    const ch = me.data.items?.[0];
    await adminClient().from("youtube_tokens").upsert({
      id: 1, refresh_token: tokens.refresh_token, access_token: tokens.access_token ?? null,
      expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      channel_id: ch?.id ?? null, channel_title: ch?.snippet?.title ?? null, connected_at: new Date().toISOString(), scope: tokens.scope ?? null,
    });
    // let the worker (re)run the channel setup with the new permissions; playlists already made are kept
    const { data: st } = await adminClient().from("settings").select("channel_setup").eq("id", 1).single();
    await adminClient().from("settings").update({ channel_setup: { ...(st?.channel_setup ?? {}), version: 0, error: null } }).eq("id", 1);
    await supabase.from("logs").insert({ level: "info", source: "dashboard", message: `YouTube connected: ${ch?.snippet?.title ?? "unknown channel"}` });
    const res = back("connected=1");
    res.cookies.delete("yt_oauth_state");
    return res;
  } catch (e) {
    return back(`error=${encodeURIComponent((e as Error).message.slice(0, 120))}`);
  }
}
