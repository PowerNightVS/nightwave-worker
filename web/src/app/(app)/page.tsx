import Link from "next/link";
import { Play, Square, Library, Clapperboard, FlaskConical, Bell, Music2, Image as ImageIcon, Film, ShieldCheck, Eye, UploadCloud, ArrowUpRight } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { fmtSL, ago, licenseStatus } from "@/lib/time";
import { startSystem, stopSystem, runTestVideo, cancelJob } from "@/app/actions";
import { Stat, StatusBadge, Callout, Empty } from "@/components/ui";
import { SubmitButton, AutoRefresh } from "@/components/client";
import { Countdown, Equalizer } from "@/components/fx";
import { greeting } from "@/lib/greeting";

const STEPS = [
  { key: "choosing", label: "Compose", icon: Music2 },
  { key: "background", label: "Scene", icon: ImageIcon },
  { key: "rendering", label: "Render", icon: Film },
  { key: "checking", label: "Check", icon: ShieldCheck },
  { key: "awaiting_review", label: "Review", icon: Eye },
  { key: "uploading", label: "Upload", icon: UploadCloud },
];

/** Turn raw API errors into one plain sentence. */
function friendlyError(e: string) {
  if (/paid_plan_required|not available for free users/i.test(e)) return "ElevenLabs only allows its music API on a paid plan. Upgrade ElevenLabs, or switch the music source in Settings.";
  if (/invalid_grant/i.test(e)) return "YouTube access expired. Open Channel and press Reconnect.";
  if (/quota/i.test(e)) return "YouTube daily upload quota reached. It will try again tomorrow.";
  return e.length > 220 ? e.slice(0, 220) + "…" : e;
}

export default async function Dashboard() {
  const { supabase } = await requireOwner();
  const [{ data: s }, { data: jobs }, { data: songs }, { count: review }, { count: uploaded }, { data: notes }] = await Promise.all([
    supabase.from("settings").select("*").eq("id", 1).single(),
    supabase.from("jobs").select("*, songs(title, singer)").order("created_at", { ascending: false }).limit(6),
    supabase.from("songs").select("id, title, singer, status, license_expiry, lyrics_approved, lyrics_lrc, audio_path, proof_path"),
    supabase.from("videos").select("id", { count: "exact", head: true }).eq("status", "awaiting_review"),
    supabase.from("videos").select("id", { count: "exact", head: true }).eq("status", "uploaded"),
    supabase.from("notifications").select("*").eq("read", false).order("created_at", { ascending: false }).limit(4),
  ]);

  // a scheduled worker (GitHub Actions) checks in every ~15 min instead of staying on
  const scheduledWorker = String(s?.worker_version ?? "").endsWith("-scheduled");
  const workerOnline = s?.worker_heartbeat && Date.now() - new Date(s.worker_heartbeat).getTime() < (scheduledWorker ? 45 : 3) * 60_000;
  const ready = (songs ?? []).filter((x) => x.status === "ready" && x.audio_path && x.proof_path && licenseStatus(x.license_expiry) !== "expired");
  const current = (jobs ?? []).find((j) => ["queued", "choosing", "background", "rendering", "checking", "awaiting_review", "uploading"].includes(j.status));
  const latest = current ?? jobs?.[0];
  const stepIdx = latest ? STEPS.findIndex((x) => x.key === latest.status) : -1;
  const reviewForced = s?.review_until && new Date(s.review_until) > new Date();
  const hasTested = (jobs ?? []).some((j) => j.kind === "test" && ["awaiting_review", "done"].includes(j.status)) || (uploaded ?? 0) > 0 || (review ?? 0) > 0;
  const onAir = !!s?.system_running;
  const working = !!current && current.status !== "queued" && current.status !== "awaiting_review";
  const fill = latest?.status === "done" ? 100 : stepIdx <= 0 ? (working ? 8 : 0) : (stepIdx / (STEPS.length - 1)) * 100;
  const isAi = s?.content_mode !== "library";

  return (
    <>
      <AutoRefresh seconds={current ? 5 : 20} />

      {/* ---------- HERO: the on-air console ---------- */}
      <section className="card rise relative mb-6 overflow-hidden p-0">
        <div className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-[radial-gradient(circle,rgba(255,126,182,0.28),transparent_65%)] blur-2xl" />
        <div className="pointer-events-none absolute -bottom-32 left-10 size-96 rounded-full bg-[radial-gradient(circle,rgba(139,108,255,0.3),transparent_65%)] blur-2xl" />
        <div className="relative grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.3fr_1fr] lg:items-center">
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <span className="onair" data-on={onAir}><span className="lamp" />{onAir ? "ON AIR" : "OFF AIR"}</span>
              <span className={`inline-flex items-center gap-1.5 text-xs ${workerOnline ? "text-ok" : "text-bad"}`}>
                <span className={`size-1.5 rounded-full ${workerOnline ? "bg-ok shadow-[0_0_8px_#3ee6a4]" : "bg-bad"}`} />
                Worker {workerOnline ? (scheduledWorker ? `checked in ${ago(s?.worker_heartbeat)}` : "online") : "offline"}
              </span>
            </div>
            <p className="text-sm text-muted">{greeting()}</p>
            <h1 className="font-display mt-1 text-4xl leading-[1.05] font-bold sm:text-5xl">
              <span className="text-aurora">{onAir ? "The station is live." : "The station is resting."}</span>
            </h1>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-muted">
              {isAi ? "Every run composes a brand-new original track, paints a scene for it, renders the video and sends it to YouTube." : "Every run takes the next approved song from your library, renders the video and sends it to YouTube."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {onAir ? (
                <form action={stopSystem}><SubmitButton className="btn-ghost px-5 py-2.5"><Square size={15} /> Go off air</SubmitButton></form>
              ) : (
                <form action={startSystem}><SubmitButton className="btn-primary px-5 py-2.5" confirm={hasTested ? undefined : "You have not run a test video yet. Start the daily schedule anyway?"}><Play size={15} /> Go on air</SubmitButton></form>
              )}
              <Link href="/videos" className="btn-ghost px-5 py-2.5">Review queue{review ? ` · ${review}` : ""}</Link>
            </div>
          </div>
          <div className="rounded-2xl border border-line bg-black/30 p-5">
            <div className="flex items-center justify-between text-[11px] font-semibold tracking-[0.18em] text-muted uppercase">
              <span>Next upload</span><span>Sri Lanka · {s?.upload_time}</span>
            </div>
            <div className="mt-3 text-5xl font-semibold sm:text-6xl">{onAir ? <Countdown to={s?.next_run_at ?? null} /> : <span className="font-mono text-muted/50">--:--:--</span>}</div>
            <div className="mt-1 text-xs text-muted">{onAir ? fmtSL(s?.next_run_at) : "Go on air to start the daily schedule"}</div>
            <div className="mt-5"><Equalizer on={onAir || working} /></div>
          </div>
        </div>
      </section>

      {(!workerOnline || !hasTested) && (
        <div className="rise-2 mb-6 space-y-3">
          {!workerOnline && <Callout tone="bad"><b>Render worker is offline</b> (last seen {ago(s?.worker_heartbeat)}).{scheduledWorker ? " Check the Actions tab of your worker repository on GitHub." : " See SETUP.md step 6."}</Callout>}
          {!hasTested && <Callout tone="warn"><b>Make one test video first.</b> It renders in review mode, so you can watch it on the Videos page before going on air.</Callout>}
        </div>
      )}

      {/* ---------- stats ---------- */}
      <div className="rise-2 mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Music" icon={<Music2 size={15} />} value={isAi ? "AI composed" : `${ready.length} ready`} hint={isAi ? `${(songs ?? []).length} tracks made` : `${songs?.length ?? 0} in library`} />
        <Stat label="Per day" icon={<Library size={15} />} value={`${s?.uploads_per_day ?? 1}×`} hint={`first at ${s?.upload_time}`} />
        <Stat label="To review" icon={<Clapperboard size={15} />} value={review ?? 0} hint={s?.review_mode === "auto" && !reviewForced ? "Auto mode" : "Review first"} />
        <Stat label="On YouTube" icon={<UploadCloud size={15} />} value={uploaded ?? 0} hint="videos uploaded" />
      </div>

      <div className="rise-3 grid gap-4 lg:grid-cols-3">
        {/* ---------- signal path ---------- */}
        <section className="card min-w-0 lg:col-span-2 sm:p-6">
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2 className="card-title">Signal path</h2>
            {latest && <StatusBadge status={latest.status} />}
          </div>
          {latest ? (
            <>
              <p className="mb-6 text-sm">
                <span className="si font-semibold">{latest.songs?.title ?? (latest.status === "queued" ? "Waiting for the worker…" : "Composing a new track…")}</span>
                <span className="text-muted"> · {latest.kind} · started {ago(latest.started_at ?? latest.created_at)}</span>
              </p>
              <div className="signal" style={{ "--fill": `${fill}%` } as React.CSSProperties}>
                <div className="cable"><div className="fill" />{working && <div className="pulse" />}</div>
                <ol className="relative grid grid-cols-6 gap-0.5 sm:gap-1">
                  {STEPS.map((st, i) => {
                    const done = latest.status === "done" || (stepIdx >= 0 && i < stepIdx);
                    const failed = latest.status === "failed" && i === Math.max(0, stepIdx);
                    const state = failed ? "failed" : done ? "done" : i === stepIdx ? "active" : "idle";
                    const Icon = st.icon;
                    return (
                      <li key={st.key} className="min-w-0 text-center">
                        <div className="node" data-state={state}><Icon size={19} /></div>
                        <div className={`mt-2 truncate text-[10px] font-medium sm:text-[11px] ${state === "active" ? "text-ink" : state === "done" ? "text-ok" : state === "failed" ? "text-bad" : "text-muted"}`}>{st.label}</div>
                      </li>
                    );
                  })}
                </ol>
              </div>
              {latest.error && <div className="mt-6"><Callout tone="bad">{friendlyError(latest.error)}</Callout></div>}
              {latest.status === "awaiting_review" && <Link href="/videos" className="btn-primary mt-6">Watch &amp; approve <ArrowUpRight size={15} /></Link>}
              {latest.status === "queued" && <form action={cancelJob} className="mt-6"><input type="hidden" name="id" value={latest.id} /><SubmitButton className="btn-ghost">Cancel</SubmitButton></form>}
            </>
          ) : <Empty>Nothing has gone through the signal path yet. Make a test video to watch it light up.</Empty>}

          {(jobs?.length ?? 0) > 1 && (
            <div className="mt-8 border-t border-line pt-5">
              <h3 className="card-title mb-3">Recent runs</h3>
              <ul className="space-y-1 text-sm">
                {jobs!.filter((j) => j.id !== latest?.id).slice(0, 5).map((j) => (
                  <li key={j.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-2 transition hover:bg-white/[0.03]">
                    <span className="min-w-0 truncate"><span className="si">{j.songs?.title ?? "Untitled run"}</span> <span className="text-muted">· {j.kind} · {fmtSL(j.created_at)}</span></span>
                    <StatusBadge status={j.status} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="min-w-0 space-y-4">
          {/* ---------- test video ---------- */}
          <section className="card relative overflow-hidden">
            <div className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-[radial-gradient(circle,rgba(90,216,255,0.18),transparent_65%)]" />
            <h2 className="card-title mb-3 flex items-center gap-2"><FlaskConical size={14} /> Test video</h2>
            <p className="mb-4 text-sm leading-relaxed text-muted">One video in review mode. Nothing goes to YouTube until you approve it.{scheduledWorker ? " The worker picks it up within about 15 minutes." : ""}</p>
            {ready.length || isAi ? (
              <form action={runTestVideo} className="space-y-3">
                <select name="song_id" className="input si">
                  {isAi && <option value="ai">Compose a new AI track</option>}
                  {ready.map((x) => <option key={x.id} value={x.id}>{x.title} · {x.singer}</option>)}
                </select>
                <SubmitButton className="btn-primary w-full py-2.5">Render test video</SubmitButton>
              </form>
            ) : <p className="text-sm text-warn">Add a song and mark it Ready first (<Link className="underline" href="/songs/new">add song</Link>).</p>}
          </section>

          {/* ---------- alerts ---------- */}
          <section className="card">
            <h2 className="card-title mb-3 flex items-center gap-2"><Bell size={14} /> Alerts</h2>
            {notes?.length ? (
              <ul className="space-y-3 text-sm">
                {notes.map((n) => <li key={n.id} className="border-l-2 border-accent/60 pl-3"><div className="font-medium">{n.title}</div><div className="line-clamp-2 text-xs text-muted">{friendlyError(n.message)}</div></li>)}
              </ul>
            ) : <p className="text-sm text-muted">All quiet. Nothing needs you.</p>}
            <Link href="/notifications" className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#c4b5ff] hover:text-ink">All notifications <ArrowUpRight size={13} /></Link>
          </section>
        </div>
      </div>
    </>
  );
}
