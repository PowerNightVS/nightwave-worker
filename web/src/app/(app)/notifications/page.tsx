import Link from "next/link";
import { Mail } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { fmtSL } from "@/lib/time";
import { markAllRead } from "@/app/actions";
import { PageHeader, Badge, Empty, Callout } from "@/components/ui";
import { SubmitButton } from "@/components/client";

const tone: Record<string, "bad" | "warn" | "info" | "ok"> = { library_empty: "bad", video_failed: "bad", claim: "bad", library_low: "warn", lyrics_missing: "warn", review: "info", info: "ok" };

export default async function NotificationsPage() {
  const { supabase } = await requireOwner();
  const [{ data: items }, { data: s }] = await Promise.all([
    supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(200),
    supabase.from("settings").select("notify_email").eq("id", 1).single(),
  ]);
  return (
    <>
      <PageHeader title="Notifications" subtitle="Library low/empty, failed videos, copyright issues and videos waiting for review."
        actions={<form action={markAllRead}><SubmitButton className="btn-ghost">Mark all read</SubmitButton></form>} />
      <div className="mb-4">{s?.notify_email ? <Callout tone="ok">Emails go to <b>{s.notify_email}</b>.</Callout> : <Callout tone="warn">No email set — <Link href="/settings" className="underline">add one in Settings</Link> to get alerts by email.</Callout>}</div>
      {!items?.length ? <Empty>No notifications.</Empty> : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n.id} className={`card flex gap-3 py-3.5 ${n.read ? "opacity-60" : ""}`}>
              <div className="flex-1">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={tone[n.type] ?? "info"}>{n.type.replace(/_/g, " ")}</Badge><span className="font-medium">{n.title}</span>{n.emailed && <Mail size={13} className="text-muted" />}</div>
                <p className="si mt-1 whitespace-pre-line text-sm text-muted">{n.message}</p>
              </div>
              <div className="shrink-0 text-right text-xs text-muted">{fmtSL(n.created_at)}{n.link && <div><Link href={n.link} className="text-primary">Open →</Link></div>}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
