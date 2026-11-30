import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { fmtSL } from "@/lib/time";
import { PageHeader, Badge, Empty } from "@/components/ui";
import { AutoRefresh } from "@/components/client";

const tone = { debug: "muted", info: "info", warn: "warn", error: "bad" } as const;

export default async function LogsPage({ searchParams }: { searchParams: Promise<{ level?: string }> }) {
  const { supabase } = await requireOwner();
  const { level = "all" } = await searchParams;
  let q = supabase.from("logs").select("*").order("created_at", { ascending: false }).limit(300);
  if (level === "error") q = q.eq("level", "error");
  else if (level === "warn") q = q.in("level", ["warn", "error"]);
  else if (level !== "all") q = q.neq("level", "debug");
  const { data: logs } = await q;
  return (
    <>
      <AutoRefresh seconds={15} />
      <PageHeader title="Logs" subtitle="Every action and error from the dashboard and the render worker." />
      <div className="mb-4 flex gap-1.5">{["all", "info", "warn", "error"].map((l) => <Link key={l} href={`/logs?level=${l}`} className={`rounded-full px-3 py-1 text-xs ${level === l ? "bg-primary text-white" : "bg-surface-2 text-muted"}`}>{l === "info" ? "no debug" : l}</Link>)}</div>
      {!logs?.length ? <Empty>No logs yet.</Empty> : (
        <div className="card divide-y divide-line/60 p-0">
          {logs.map((l) => (
            <details key={l.id} className="px-4 py-2.5">
              <summary className="flex cursor-pointer items-start gap-3 text-sm">
                <span className="w-36 shrink-0 text-xs text-muted">{fmtSL(l.created_at)}</span>
                <Badge tone={tone[l.level as keyof typeof tone]}>{l.level}</Badge>
                <span className="text-xs text-muted">{l.source}</span>
                <span className="si flex-1 break-words">{l.message}</span>
              </summary>
              {l.data && <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-bg p-3 text-xs text-muted">{JSON.stringify(l.data, null, 2)}</pre>}
            </details>
          ))}
        </div>
      )}
    </>
  );
}
