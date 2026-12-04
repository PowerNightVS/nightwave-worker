import { NextResponse, type NextRequest } from "next/server";
import { google } from "googleapis";
import { requireOwner } from "@/lib/auth";

export async function GET(request: NextRequest) {
  await requireOwner();
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || request.nextUrl.origin;
  const oauth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, `${origin}/api/youtube/callback`);
  const state = crypto.randomUUID();
  const url = oauth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    // "youtube" = manage the channel (playlists, banner, description); upload + readonly kept for clarity on the consent screen
    scope: ["https://www.googleapis.com/auth/youtube", "https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"],
    state,
  });
  const res = NextResponse.redirect(url);
  res.cookies.set("yt_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/" });
  return res;
}
