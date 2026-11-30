"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setIntro } from "@/app/actions";

export function IntroUpload({ current, url }: { current: string | null; url?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const router = useRouter();
  async function onFile(file: File) {
    if (file.size > 50 * 1024 * 1024) { setErr("Intro must be under 50 MB (keep it short — 3 to 8 seconds is ideal)."); return; }
    setBusy(true); setErr("");
    const key = `intro-${Date.now()}.${file.name.split(".").pop()}`;
    const { error } = await createClient().storage.from("intro").upload(key, file, { contentType: file.type });
    if (error) { setErr(error.message); setBusy(false); return; }
    await setIntro(key);
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="space-y-3">
      {url ? <video src={url} controls className="aspect-video w-full max-w-md rounded-xl bg-black" /> : <p className="text-sm text-muted">No intro uploaded — videos will start directly with the song.</p>}
      <div className="flex gap-2">
        <label className="btn-ghost cursor-pointer">{busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}{current ? "Replace intro" : "Upload intro clip"}
          <input type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        </label>
        {current && <button type="button" className="btn-danger" onClick={async () => { await setIntro(null); router.refresh(); }}><Trash2 size={15} /> Remove</button>}
      </div>
      {err && <p className="text-sm text-bad">{err}</p>}
    </div>
  );
}
