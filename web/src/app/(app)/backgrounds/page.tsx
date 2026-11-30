import { requireOwner } from "@/lib/auth";
import { ago } from "@/lib/time";
import { updateBackground, deleteBackground } from "@/app/actions";
import { PageHeader, Empty, Badge, Callout } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { BackgroundUploader } from "./uploader";

export default async function BackgroundsPage() {
  const { supabase } = await requireOwner();
  const { data: rows } = await supabase.from("backgrounds").select("*").order("created_at", { ascending: false });
  const withUrls = await Promise.all((rows ?? []).map(async (b) => {
    const { data } = await supabase.storage.from("media").createSignedUrl(b.path, 3600);
    return { ...b, url: data?.signedUrl };
  }));
  return (
    <>
      <PageHeader title="Background library" subtitle="Your own or free-licensed photos. Each video picks one that matches the song's mood, least-used first, then softly blurs, darkens and slowly drifts it." />
      <div className="mb-4"><Callout>No photos yet? No problem — every video can use <b>generated landscape art</b> (unique sunsets, moonlit lakes, misty hills) or <b>AI scenery</b>. Turn the options on in Settings → Video style.</Callout></div>
      <BackgroundUploader />
      <h2 className="card-title mb-3 mt-8">{withUrls.length} photo{withUrls.length === 1 ? "" : "s"}</h2>
      {withUrls.length === 0 ? <Empty>No photos uploaded.</Empty> : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {withUrls.map((b) => (
            <div key={b.id} className={`card overflow-hidden p-0 ${b.enabled ? "" : "opacity-50"}`}>
              {b.url ? <img src={b.url} alt="" loading="lazy" className="aspect-video w-full object-cover" /> : <div className="aspect-video bg-bg" />}
              <form action={updateBackground} className="space-y-2 p-3">
                <input type="hidden" name="id" value={b.id} />
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                  <span className="truncate">{b.source || "no source noted"}</span>
                  <Badge>{b.used_count}× · {ago(b.last_used_at)}</Badge>
                </div>
                <div className="flex gap-2">
                  <select name="mood" defaultValue={b.mood} className="input py-1.5 text-xs">
                    <option value="any">Any</option><option value="love">Love</option><option value="sad">Sad</option><option value="happy">Happy</option><option value="calm">Calm</option>
                  </select>
                  <select name="enabled" defaultValue={String(b.enabled)} className="input py-1.5 text-xs"><option value="true">On</option><option value="false">Off</option></select>
                  <SubmitButton className="btn-ghost px-2.5 py-1 text-xs">Save</SubmitButton>
                  <button formAction={deleteBackground} className="btn-danger px-2.5 py-1 text-xs">Delete</button>
                </div>
              </form>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
