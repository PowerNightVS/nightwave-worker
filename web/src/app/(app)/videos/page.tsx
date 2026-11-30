import { ExternalLink, Check, X, RefreshCw, ShieldAlert } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { fmtSL, ago } from "@/lib/time";
import { approveVideo, rejectVideo, rerenderVideo, retryUpload } from "@/app/actions";
import { PageHeader, StatusBadge, Empty, Callout, Badge } from "@/components/ui";
import { SubmitButton, AutoRefresh } from "@/components/client";

type Check = { name: string; ok: boolean; detail: string };

export default async function VideosPage() {
  const { supabase } = await requireOwner();
  const [{ data: queue }, { data: history }, { data: working }] = await Promise.all([
    supabase.from("videos").select("*, songs(title, singer, monetization_allowed)").in("status", ["awaiting_review", "approved", "uploading", "failed"]).order("created_at", { ascending: false }),
    supabase.from("videos").select("*, songs(title, singer)").in("status", ["uploaded", "rejected"]).order("created_at", { ascending: false }).limit(60),
    supabase.from("jobs").select("id, status, progress, songs(title)").in("status", ["queued", "choosing", "background", "rendering", "checking"]),
  ]);
  const signed = await Promise.all((queue ?? []).map(async (v) => {
    const [p, t] = await Promise.all([
      v.preview_path ? supabase.storage.from("media").createSignedUrl(v.preview_path, 7200) : null,
      v.thumbnail_path ? supabase.storage.from("media").createSignedUrl(v.thumbnail_path, 7200) : null,
    ]);
    return { ...v, previewUrl: p?.data?.signedUrl, thumbUrl: t?.data?.signedUrl };
  }));

  return (
    <>
      <AutoRefresh seconds={working?.length ? 10 : 30} />
      <PageHeader title="Videos" subtitle="Approve, reject or re-render videos, and track everything on YouTube." />
      {working?.length ? <div className="mb-4"><Callout>Rendering now: {working.map((w: { status: string; progress: number; songs: { title: string }[] | { title: string } | null }) => `${(Array.isArray(w.songs) ? w.songs[0] : w.songs)?.title ?? "…"} (${w.status} ${w.progress}%)`).join(", ")}</Callout></div> : null}

      <h2 className="card-title mb-3">Review queue</h2>
      {signed.length === 0 ? <Empty>Nothing waiting for review.</Empty> : (
        <div className="space-y-5">
          {signed.map((v) => {
            const checks: Check[] = v.qc_report?.checks ?? [];
            return (
              <article key={v.id} className="card">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="si font-semibold">{v.songs?.title} <span className="font-normal text-muted">— {v.songs?.singer}</span></div>
                  <div className="flex items-center gap-2"><span className="text-xs text-muted">{fmtSL(v.created_at)} · {v.quality}</span><StatusBadge status={v.status} /></div>
                </div>
                <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
                  <div className="space-y-3">
                    {v.previewUrl ? <video src={v.previewUrl} poster={v.thumbUrl} controls preload="metadata" className="aspect-video w-full rounded-xl bg-black" /> : <div className="grid aspect-video place-items-center rounded-xl bg-bg text-sm text-muted">Preview not available</div>}
                    <p className="text-xs text-muted">Preview is a small 540p copy. The upload uses the full {v.quality} file.</p>
                    {v.thumbUrl && <div><div className="label">Thumbnail</div><img src={v.thumbUrl} alt="thumbnail" className="w-64 rounded-lg border border-line" /></div>}
                  </div>
                  <div className="space-y-4">
                    {v.monetization_note && <Callout tone="warn">{v.monetization_note}</Callout>}
                    {v.error && <Callout tone="bad">{v.error}</Callout>}
                    {v.status === "awaiting_review" ? (
                      <form action={approveVideo} className="space-y-3">
                        <input type="hidden" name="id" value={v.id} />
                        <div><label className="label">Title ({v.title.length}/100)</label><input name="title" className="input si" defaultValue={v.title} maxLength={100} /></div>
                        <div><label className="label">Description</label><textarea name="description" className="input si min-h-48 text-xs leading-5" defaultValue={v.description} /></div>
                        <div><label className="label">Tags (comma separated)</label><textarea name="tags" className="input si min-h-16 text-xs" defaultValue={(v.tags ?? []).join(", ")} /></div>
                        <div className="flex flex-wrap gap-2">
                          <SubmitButton className="btn-ok" ><Check size={15} /> Approve & upload</SubmitButton>
                          <button formAction={rerenderVideo} className="btn-ghost"><RefreshCw size={15} /> Re-render (new style)</button>
                          <button formAction={rejectVideo} className="btn-danger"><X size={15} /> Reject</button>
                        </div>
                      </form>
                    ) : v.status === "failed" ? (
                      <div className="flex gap-2">
                        <form action={retryUpload}><input type="hidden" name="id" value={v.id} /><SubmitButton className="btn-primary">Retry upload</SubmitButton></form>
                        <form action={rerenderVideo}><input type="hidden" name="id" value={v.id} /><SubmitButton className="btn-ghost">Re-render</SubmitButton></form>
                      </div>
                    ) : <p className="text-sm text-muted">{v.status === "uploading" ? "Uploading to YouTube…" : v.publish_at && new Date(v.publish_at) > new Date() ? `Approved — will be scheduled to publish ${fmtSL(v.publish_at)}.` : "Approved — the worker will upload it within a minute."}</p>}
                    <details className="rounded-xl border border-line p-3">
                      <summary className="cursor-pointer text-sm font-medium">Quality check {v.qc_report?.ok ? <Badge tone="ok">passed</Badge> : <Badge tone="bad">failed</Badge>} <span className="text-xs text-muted">· {checks.filter((c) => c.ok).length}/{checks.length}</span></summary>
                      <ul className="mt-3 space-y-1.5 text-xs">
                        {checks.map((c) => <li key={c.name} className="flex gap-2"><span>{c.ok ? "✅" : "❌"}</span><span><b>{c.name}</b> — <span className="text-muted">{c.detail}</span></span></li>)}
                      </ul>
                      <p className="mt-2 text-[11px] text-muted">Style: {v.style?.background} · {v.style?.palette?.name} · {v.style?.animation} · particles {v.style?.particles} · visualizer {v.style?.visualizer}</p>
                    </details>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <h2 className="card-title mb-3 mt-10">Upload history</h2>
      {(history ?? []).length === 0 ? <Empty>No uploads yet.</Empty> : (
        <div className="card overflow-x-auto p-0">
          <table className="data-table min-w-[760px]">
            <thead><tr><th>Video</th><th>Uploaded</th><th>Status</th><th>Copyright / claims</th><th>Notes</th></tr></thead>
            <tbody>
              {history!.map((v) => (
                <tr key={v.id}>
                  <td>
                    <div className="si font-medium">{v.songs?.title ?? v.title}</div>
                    {v.youtube_url ? <a href={v.youtube_url} target="_blank" className="inline-flex items-center gap-1 text-xs text-primary">{v.youtube_url.replace("https://www.", "")} <ExternalLink size={11} /></a> : <span className="text-xs text-muted">—</span>}
                  </td>
                  <td className="text-xs">{fmtSL(v.uploaded_at ?? v.created_at)}</td>
                  <td><StatusBadge status={v.status} /></td>
                  <td>{v.status === "uploaded" ? <><StatusBadge status={v.claim_status ?? "unknown"} /><div className="mt-1 text-[11px] text-muted">checked {ago(v.last_claim_check)}</div></> : "—"}</td>
                  <td className="max-w-64 text-xs text-warn">{v.monetization_note ? <span className="inline-flex gap-1"><ShieldAlert size={13} className="shrink-0" />{v.monetization_note}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Claim status uses what the YouTube Data API exposes (rejections, region blocks, removals). Full Content ID claim details only appear in YouTube Studio → Content → Copyright.</p>
    </>
  );
}
