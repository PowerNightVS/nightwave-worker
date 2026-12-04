import { google } from "googleapis";
import { MonitorPlay, Users, Eye, Film, ExternalLink, ListMusic, Image as ImageIcon, FileText, LayoutGrid, Check, Clock } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase/admin";
import { fmtSL } from "@/lib/time";
import { disconnectYouTube, rerunChannelSetup } from "@/app/actions";
import themesFile from "../../../../../music/themes.json";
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
  const { data: tok } = await adminClient().from("youtube_tokens").select("channel_title, channel_id, connected_at, refresh_token, scope").eq("id", 1).maybeSingle();
  const { data: st } = await adminClient().from("settings").select("channel_setup").eq("id", 1).single();
  const setup = (st?.channel_setup ?? {}) as { version?: number; playlists?: Record<string, string>; sections?: string[]; banner_url?: string; done_at?: string; error?: string };
  const fullAccess = String(tok?.scope ?? "").split(/\s+/).includes("https://www.googleapis.com/auth/youtube");
  const themes = (themesFile as { themes: { id: string; name: string; emoji: string; tag: string }[] }).themes;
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
          <div className="text-xs text-muted">{tok ? <>Connected {fmtSL(tok.connected_at)} · {fullAccess ? <Badge tone="ok">full channel access</Badge> : <Badge tone="warn">upload only</Badge>}</> : "Connect once — the worker then uploads automatically."}</div>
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
      {tok && (
        <section className="card mt-4">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">Channel setup</h2>
            {fullAccess && <form action={rerunChannelSetup}><SubmitButton className="btn-ghost">Run setup again</SubmitButton></form>}
          </div>
          <p className="mb-4 text-sm text-muted">The worker organises your channel automatically: a playlist for every mix style, home-page sections, description, keywords and a banner. New mixes go into their style&apos;s playlist.</p>
          {!fullAccess && <div className="mb-4"><Callout tone="warn">Press <b>Reconnect</b> above and allow <b>&ldquo;Manage your YouTube account&rdquo;</b>. Right now the connection can only upload videos, so playlists and the banner can&apos;t be made.</Callout></div>}
          {setup.error && <div className="mb-4"><Callout tone="bad">Last setup attempt failed: {setup.error}</Callout></div>}
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[[<FileText key="d" size={15} />, "Description & keywords", !!setup.done_at], [<ImageIcon key="b" size={15} />, "Banner", !!setup.banner_url],
              [<ListMusic key="p" size={15} />, `Playlists (${Object.keys(setup.playlists ?? {}).length}/${themes.length})`, Object.keys(setup.playlists ?? {}).length > 0],
              [<LayoutGrid key="s" size={15} />, `Home sections (${(setup.sections ?? []).length})`, (setup.sections ?? []).length > 0]].map(([icon, label, ok], i) => (
              <div key={i} className="flex items-center gap-2 rounded-xl border border-line p-3 text-sm">{icon as React.ReactNode}<span className="flex-1">{label as string}</span>{ok ? <Check size={15} className="text-ok" /> : <Clock size={15} className="text-muted" />}</div>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {themes.map((t) => {
              const id = setup.playlists?.[t.id];
              return (
                <div key={t.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
                  <span className="text-lg">{t.emoji}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.name}</span><span className="text-xs text-muted">{t.tag}</span></span>
                  {id ? <a href={`https://www.youtube.com/playlist?list=${id}`} target="_blank" className="text-xs text-primary hover:underline">Open <ExternalLink size={11} className="inline" /></a> : <span className="text-xs text-muted">waiting</span>}
                </div>
              );
            })}
          </div>
          {setup.done_at && <p className="mt-3 text-xs text-muted">Last applied {fmtSL(setup.done_at)}.</p>}
        </section>
      )}
      <div className="mt-6"><Callout tone="warn">
        <b>Important YouTube rules for API uploads:</b> videos uploaded through a new, unaudited Google Cloud project are locked to <b>private</b> by YouTube until the project passes the free YouTube API compliance audit. Custom thumbnails need a phone-verified channel. See SETUP.md step 4.
      </Callout></div>
    </>
  );
}
