import Link from "next/link";
import { Plus, Star, Flame, FileCheck2, FileX2 } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { licenseStatus } from "@/lib/time";
import { toggleSongFlag } from "@/app/actions";
import { PageHeader, LicenseBadge, StatusBadge, Badge, Empty, Stat } from "@/components/ui";

const LICENSE_LABEL = { permission: "Written permission", royalty_free: "Royalty-free / licensed", own: "Own / AI original" } as const;

export default async function SongsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { supabase } = await requireOwner();
  const { filter = "all" } = await searchParams;
  const { data: songs } = await supabase.from("songs").select("*").order("priority", { ascending: false }).order("created_at", { ascending: false });
  const all = songs ?? [];
  const enriched = all.map((s) => {
    const lic = licenseStatus(s.license_expiry);
    const lyricsOk = !s.lyrics?.trim() || (s.lyrics_lrc?.includes("[") && s.lyrics_approved);
    const usable = s.status === "ready" && lyricsOk && s.audio_path && s.proof_path && lic !== "expired";
    return { ...s, lic, lyricsOk, usable };
  });
  const shown = enriched.filter((s) =>
    filter === "ready" ? s.usable : filter === "needs" ? !s.usable && s.status !== "uploaded" && s.status !== "archived" : filter === "uploaded" ? s.status === "uploaded" : filter === "expiring" ? s.lic !== "valid" : true);
  const left = enriched.filter((s) => s.usable).length;
  const tabs = [["all", "All"], ["ready", "Ready"], ["needs", "Needs attention"], ["expiring", "Expiring / expired"], ["uploaded", "Uploaded"]];

  return (
    <>
      <PageHeader title="Track library" subtitle="AI-composed tracks are added here automatically with their generation record. You can also add your own songs (with or without lyrics)."
        actions={<Link href="/songs/new" className="btn-primary"><Plus size={16} /> Add song</Link>} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Songs left to upload" value={left} hint={left <= 5 ? <span className="text-warn">Running low</span> : `≈ ${left} days`} />
        <Stat label="Total songs" value={all.length} />
        <Stat label="Uploaded" value={enriched.filter((s) => s.status === "uploaded").length} />
        <Stat label="License issues" value={enriched.filter((s) => s.lic !== "valid").length} />
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {tabs.map(([k, l]) => <Link key={k} href={`/songs?filter=${k}`} className={`rounded-full px-3 py-1 text-xs ${filter === k ? "bg-primary text-white" : "bg-surface-2 text-muted hover:text-ink"}`}>{l}</Link>)}
      </div>
      {shown.length === 0 ? <Empty>No songs here yet. <Link href="/songs/new" className="text-primary underline">Add your first approved song</Link>.</Empty> : (
        <div className="card overflow-x-auto p-0">
          <table className="data-table min-w-[860px]">
            <thead><tr><th>Song</th><th>License</th><th>Proof</th><th>Lyrics</th><th>Status</th><th>Flags</th><th></th></tr></thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className="hover:bg-surface-2/50">
                  <td><Link href={`/songs/${s.id}`} className="si font-medium hover:text-primary">{s.title}</Link>{s.source === "ai" && <Badge tone="info">AI</Badge>}<div className="text-xs text-muted">{s.singer}{s.label_owner && ` · ${s.label_owner}`}</div></td>
                  <td><div className="text-xs">{LICENSE_LABEL[s.license_type as keyof typeof LICENSE_LABEL]}</div><div className="mt-1 flex items-center gap-1.5"><LicenseBadge status={s.lic} />{s.license_expiry && <span className="text-[11px] text-muted">{s.license_expiry}</span>}{!s.monetization_allowed && <Badge tone="warn">no $</Badge>}</div></td>
                  <td>{s.proof_path ? <FileCheck2 size={18} className="text-ok" /> : <FileX2 size={18} className="text-bad" />}</td>
                  <td>{!s.lyrics?.trim() ? <Badge tone="info">music only</Badge> : s.lyricsOk ? <Badge tone="ok">synced ✓</Badge> : !s.lyrics_lrc?.includes("[") ? <Badge tone="warn">not synced</Badge> : <Badge tone="warn">needs approval</Badge>}</td>
                  <td><StatusBadge status={s.usable ? "ready" : s.status === "ready" ? "draft" : s.status} /></td>
                  <td className="whitespace-nowrap">
                    {(["priority", "trending"] as const).map((f) => (
                      <form key={f} action={toggleSongFlag} className="inline">
                        <input type="hidden" name="id" value={s.id} /><input type="hidden" name="field" value={f} /><input type="hidden" name="value" value={String(!s[f])} />
                        <button title={f} className={`mr-1 rounded-md p-1.5 ${s[f] ? (f === "priority" ? "text-warn" : "text-accent") : "text-muted/40 hover:text-muted"}`}>{f === "priority" ? <Star size={16} fill={s[f] ? "currentColor" : "none"} /> : <Flame size={16} fill={s[f] ? "currentColor" : "none"} />}</button>
                      </form>
                    ))}
                  </td>
                  <td className="text-right"><Link href={`/songs/${s.id}`} className="btn-ghost px-2.5 py-1 text-xs">Edit</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
