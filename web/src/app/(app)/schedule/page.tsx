import { requireOwner } from "@/lib/auth";
import { fmtSL, nextRunAt } from "@/lib/time";
import { saveSchedule } from "@/app/actions";
import { PageHeader, Callout } from "@/components/ui";
import { SubmitButton } from "@/components/client";

export default async function SchedulePage() {
  const { supabase } = await requireOwner();
  const { data: s } = await supabase.from("settings").select("*").eq("id", 1).single();
  const upcoming: Date[] = [];
  let d = s?.next_run_at ? new Date(s.next_run_at) : nextRunAt(s?.upload_time ?? "18:00", new Date(), s?.uploads_per_day ?? 1);
  const step = 86400_000 / Math.max(1, s?.uploads_per_day ?? 1);
  for (let i = 0; i < 6; i++) { upcoming.push(d); d = new Date(d.getTime() + step); }
  return (
    <>
      <PageHeader title="Schedule" subtitle="Automatic uploads in Sri Lanka time (UTC+05:30)." />
      <div className="grid gap-4 lg:grid-cols-2">
        <form action={saveSchedule} className="card space-y-4">
          <h2 className="card-title">Daily upload time</h2>
          <div><label className="label">Upload time (Sri Lanka)</label><input type="time" name="upload_time" defaultValue={s?.upload_time} className="input max-w-40 text-lg" required /></div>
          <div><label className="label">Uploads per day</label>
            <select name="uploads_per_day" defaultValue={s?.uploads_per_day ?? 1} className="input max-w-60">
              <option value={1}>1 — every 24 hours</option><option value={2}>2 — every 12 hours</option><option value={3}>3 — every 8 hours</option><option value={4}>4 — every 6 hours</option>
            </select></div>
          <div><label className="label">Start rendering this many minutes before (so the video is ready on time)</label><input type="number" name="render_lead_minutes" min={30} max={360} defaultValue={s?.render_lead_minutes ?? 120} className="input max-w-40" /></div>
          <Callout>In <b>Auto</b> mode the video is uploaded as soon as it&apos;s ready and YouTube publishes it exactly at the upload time. In <b>Review first</b> mode it waits for your approval.</Callout>
          <SubmitButton>Save schedule</SubmitButton>
        </form>
        <section className="card">
          <h2 className="card-title mb-3">Next runs</h2>
          {!s?.system_running && <p className="mb-3 text-sm text-warn">System is stopped — press Start on the dashboard.</p>}
          <ol className="space-y-2">
            {upcoming.map((u, i) => <li key={i} className={`flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm ${i === 0 ? "border-primary/50 bg-primary/10" : ""}`}><span>{fmtSL(u)}</span><span className="text-xs text-muted">{i === 0 ? "next" : `#${i + 1}`}</span></li>)}
          </ol>
        </section>
      </div>
    </>
  );
}
