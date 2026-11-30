import { google } from "googleapis";
import { MonitorPlay, Users, Eye, Film, ExternalLink } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase/admin";
import { fmtSL } from "@/lib/time";
import { disconnectYouTube } from "@/app/actions";
import { PageHeader, Stat, Callout, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";

async function stats(refresh: string) {
  const oauth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  oauth.setCredentials({ refresh_token: refresh });
  const yt = google.youtube({ version: "v3", auth: oauth });
  const r = await yt.channels.list({ part: ["snippet", "statistics", "status"], mine: true });
  return r.data.items?.[0];
}

export default async function ChannelPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  await requireOwner();
  const q = await searchParams;
  const { data: tok } = await adminClient().from("youtube_tokens").select("channel_title, channel_id, connected_at, refresh_token").eq("id", 1).maybeSingle();
  let ch: Awaited<ReturnType<typeof stats>> | undefined, err = "";
  if (tok?.refresh_token) { try { ch = await stats(tok.refresh_token); } catch (e) { err = (e as Error).message; } }
  const n = (x?: string | null) => (x ? Number(x).toLocaleString("en-US") : "—");
  return (
    <>
      <PageHeader title="YouTube channel" subtitle="Connected with official Google OAuth — your password is never stored." />
      <div className="mb-4 space-y-3">
        {q.connected && <Callout tone="ok">YouTube connected successfully.</Callout>}
        {q.error && <Callout tone="bad">Connection failed: {q.error === "no-refresh-token" ? "Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again." : q.error}</Callout>}
        {err && <Callout tone="bad">Could not read channel: {err}. If this says invalid_grant, reconnect (and make sure your Google OAuth app is published — testing-mode tokens expire after 7 days).</Callout>}
      </div>
      <section className="card mb-4 flex flex-wrap items-center gap-4">
        {ch?.snippet?.thumbnails?.default?.url ? <img src={ch.snippet.thumbnails.default.url} alt="" className="size-14 rounded-full" /> : <div className="grid size-14 place-items-center rounded-full bg-bad/15 text-bad"><MonitorPlay /></div>}
        <div className="flex-1">
          <div className="font-semibold">{tok ? tok.channel_title ?? "Connected channel" : "Not connected"}</div>
          <div className="text-xs text-muted">{tok ? <>Connected {fmtSL(tok.connected_at)} · <Badge tone="ok">upload access</Badge></> : "Connect once — the worker then uploads automatically."}</div>
        </div>
        {tok?.channel_id && <a href={`https://studio.youtube.com/channel/${tok.channel_id}`} target="_blank" className="btn-ghost">YouTube Studio <ExternalLink size={14} /></a>}
        <a href="/api/youtube/connect" className="btn-primary"><MonitorPlay size={16} />{tok ? "Reconnect" : "Connect YouTube"}</a>
        {tok && <form action={disconnectYouTube}><SubmitButton className="btn-danger" confirm="Disconnect YouTube? Uploads will stop until you reconnect.">Disconnect</SubmitButton></form>}
      </section>
      {ch && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat label="Subscribers" icon={<Users size={15} />} value={ch.statistics?.hiddenSubscriberCount ? "hidden" : n(ch.statistics?.subscriberCount)} />
          <Stat label="Total views" icon={<Eye size={15} />} value={n(ch.statistics?.viewCount)} />
          <Stat label="Videos" icon={<Film size={15} />} value={n(ch.statistics?.videoCount)} />
        </div>
      )}
      <div className="mt-6"><Callout tone="warn">
        <b>Important YouTube rules for API uploads:</b> videos uploaded through a new, unaudited Google Cloud project are locked to <b>private</b> by YouTube until the project passes the free YouTube API compliance audit. Custom thumbnails need a phone-verified channel. See SETUP.md step 4.
      </Callout></div>
    </>
  );
}
