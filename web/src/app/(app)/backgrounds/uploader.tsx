"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { addBackground } from "@/app/actions";

export function BackgroundUploader() {
  const router = useRouter();
  const [mood, setMood] = useState("any");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function onFiles(files: FileList) {
    setErr("");
    const supabase = createClient();
    let i = 0;
    for (const file of Array.from(files)) {
      i++;
      if (!file.type.startsWith("image/")) continue;
      if (file.size > 25 * 1024 * 1024) { setErr(`${file.name} is over 25 MB — skipped.`); continue; }
      setBusy(`Uploading ${i}/${files.length}…`);
      const key = `backgrounds/${crypto.randomUUID()}.${file.name.split(".").pop()?.toLowerCase() ?? "jpg"}`;
      const { error } = await supabase.storage.from("media").upload(key, file, { contentType: file.type });
      if (error) { setErr(error.message); continue; }
      await addBackground(key, mood, source);
    }
    setBusy("");
    router.refresh();
  }
  return (
    <div className="card space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label className="label">Mood for these photos</label>
          <select className="input" value={mood} onChange={(e) => setMood(e.target.value)}>
            <option value="any">Any song</option><option value="love">Love</option><option value="sad">Sad</option><option value="happy">Happy</option><option value="calm">Calm</option>
          </select></div>
        <div className="sm:col-span-2"><label className="label">Source / license (for your records)</label>
          <input className="input" value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. My own photo · Pexels (free license) – photographer name" /></div>
      </div>
      <label className="btn-primary cursor-pointer">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}{busy || "Upload photos"}
        <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => e.target.files && onFiles(e.target.files)} />
      </label>
      {err && <p className="text-sm text-bad">{err}</p>}
      <p className="text-xs text-muted">Use landscape photos (at least 1920×1080). Only upload photos you own or that have a free commercial license (e.g. Pexels, Unsplash). No people&apos;s faces, no text or logos.</p>
    </div>
  );
}
