"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Music, FileText, Loader2, Play, Hand, RotateCcw, CheckCircle2, AlertTriangle, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { saveSong, type SongInput } from "@/app/actions";

type Song = Partial<SongInput> & { id?: string; audio_duration?: number | null };

const fmt = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(2).padStart(5, "0")}`;
const parseLrc = (lrc: string) =>
  lrc.split("\n").flatMap((l) => {
    const m = l.match(/^\[(\d{1,2}):(\d{1,2}(?:\.\d+)?)\](.*)$/);
    return m ? [{ t: +m[1] * 60 + +m[2], text: m[3].trim() }] : [];
  }).sort((a, b) => a.t - b.t);

function sinhalaRatio(text: string) {
  const si = (text.match(/[඀-෿]/g) ?? []).length, la = (text.match(/[A-Za-z]/g) ?? []).length;
  return si + la === 0 ? 0 : si / (si + la);
}

async function uploadFile(bucket: string, file: File) {
  const supabase = createClient();
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "bin";
  const key = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(key, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(error.message.includes("exceeded") ? "File too large for your Supabase plan (free plan max 50 MB). Use MP3 instead of WAV." : error.message);
  return key;
}

function Section({ n, title, children, hint }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="mb-4 flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">{n}</span>
        <div><h2 className="font-semibold">{title}</h2>{hint && <p className="text-xs text-muted">{hint}</p>}</div>
      </div>
      {children}
    </section>
  );
}

export function SongForm({ song, audioUrl, proofUrl }: { song?: Song; audioUrl?: string; proofUrl?: string }) {
  const router = useRouter();
  const [f, setF] = useState<Song>({
    title: "", title_en: "", singer: "", lyricist: "", composer: "", label_owner: "", license_type: "permission",
    proof_path: null, license_expiry: "", monetization_allowed: true, required_credit: "", audio_path: null, audio_duration: null,
    lyrics: "", lyrics_lrc: "", lyrics_approved: false, mood: "auto", priority: false, trending: false, notes: "", status: "draft",
    ...song,
  });
  const set = <K extends keyof Song>(k: K, v: Song[K]) => setF((p) => ({ ...p, [k]: v }));
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [rightsOk, setRightsOk] = useState(!!song?.id);
  const [audioSrc, setAudioSrc] = useState<string | undefined>(audioUrl);
  const audioRef = useRef<HTMLAudioElement>(null);

  // ---------- sync tool state ----------
  const lines = useMemo(() => (f.lyrics ?? "").split("\n").map((l) => l.trim()).filter(Boolean), [f.lyrics]);
  const [syncIdx, setSyncIdx] = useState(-1);
  const [stamps, setStamps] = useState<number[]>([]);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timed = useMemo(() => parseLrc(f.lyrics_lrc ?? ""), [f.lyrics_lrc]);
  const currentPreview = useMemo(() => {
    let cur = -1;
    timed.forEach((t, i) => { if (t.t <= now) cur = i; });
    return cur;
  }, [timed, now]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const tick = () => setNow(a.currentTime);
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [audioSrc]);

  useEffect(() => {
    if (syncIdx < 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && (e.target as HTMLElement).tagName !== "TEXTAREA" && (e.target as HTMLElement).tagName !== "INPUT") { e.preventDefault(); tap(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function startSync() {
    if (!audioRef.current) return;
    setStamps([]); setSyncIdx(0);
    audioRef.current.currentTime = 0;
    audioRef.current.play();
  }
  function tap() {
    const a = audioRef.current;
    if (!a || syncIdx < 0) return;
    const t = Math.max(0, a.currentTime - 0.15); // human reaction offset
    const next = [...stamps, t];
    setStamps(next);
    if (syncIdx + 1 >= lines.length) {
      set("lyrics_lrc", lines.map((l, i) => `[${fmt(next[i])}]${l}`).join("\n"));
      setSyncIdx(-1);
      a.pause();
    } else setSyncIdx(syncIdx + 1);
  }
  function shiftAll(delta: number) {
    set("lyrics_lrc", timed.map((t) => `[${fmt(Math.max(0, t.t + delta))}]${t.text}`).join("\n"));
  }

  async function onAudio(file: File) {
    setBusy("Uploading audio…"); setError("");
    try {
      const url = URL.createObjectURL(file);
      const dur = await new Promise<number>((res) => { const a = new Audio(url); a.onloadedmetadata = () => res(a.duration); a.onerror = () => res(0); });
      const key = await uploadFile("audio", file);
      setAudioSrc(url);
      setF((p) => ({ ...p, audio_path: key, audio_duration: dur || null }));
    } catch (e) { setError((e as Error).message); }
    setBusy("");
  }
  async function onProof(file: File) {
    setBusy("Uploading proof…"); setError("");
    try { set("proof_path", await uploadFile("proofs", file)); } catch (e) { setError((e as Error).message); }
    setBusy("");
  }

  async function save(status: "draft" | "ready") {
    if (!rightsOk) { setError("Please confirm you have the rights to use this song."); return; }
    setBusy("Saving…"); setError("");
    const res = await saveSong({ ...(f as SongInput), status, license_expiry: f.license_expiry || null });
    setBusy("");
    if (!res.ok) { setError(res.error ?? "Save failed"); return; }
    router.push("/songs");
    router.refresh();
  }

  const ratio = sinhalaRatio(f.lyrics ?? "");
  const input = (k: keyof Song, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div><label className="label">{label}</label><input className="input si" value={(f[k] as string) ?? ""} onChange={(e) => set(k, e.target.value as never)} {...props} /></div>
  );

  return (
    <div className="space-y-5 pb-28">
      <Section n={1} title="Song details">
        <div className="grid gap-4 sm:grid-cols-2">
          {input("title", "Song name *", { placeholder: "Midnight Drift", required: true })}
          {input("title_en", "Alternative title (optional, for search)", { placeholder: "" })}
          {input("singer", "Artist *", { required: true })}
          {input("lyricist", "Lyricist")}
          {input("composer", "Composer / Music")}
          {input("label_owner", "Label / owner")}
        </div>
      </Section>

      <Section n={2} title="License & proof" hint="Required. A song without proof can never be used.">
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          {([["permission", "Written permission / license from owner"], ["royalty_free", "Royalty-free or licensed music"], ["own", "My own original music"]] as const).map(([v, l]) => (
            <label key={v} className={`cursor-pointer rounded-xl border p-3 text-sm ${f.license_type === v ? "border-primary bg-primary/10" : "border-line hover:border-primary/40"}`}>
              <input type="radio" className="sr-only" checked={f.license_type === v} onChange={() => set("license_type", v)} />{l}
            </label>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Proof file (permission email, contract or license — PDF/image) *</label>
            <label className="btn-ghost w-full cursor-pointer">
              <FileText size={15} />{f.proof_path ? "Replace proof file" : "Upload proof"}
              <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.eml,.txt,.doc,.docx" onChange={(e) => e.target.files?.[0] && onProof(e.target.files[0])} />
            </label>
            {f.proof_path && <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ok"><CheckCircle2 size={13} /> Proof uploaded {proofUrl && f.proof_path === song?.proof_path && <a href={proofUrl} target="_blank" className="underline">view</a>}</p>}
          </div>
          {input("license_expiry", "License expiry date (leave empty if none)", { type: "date" })}
          <div>
            <label className="label">Monetization allowed by the license?</label>
            <div className="flex gap-2">
              {[true, false].map((v) => <button type="button" key={String(v)} onClick={() => set("monetization_allowed", v)} className={`btn flex-1 border ${f.monetization_allowed === v ? "border-primary bg-primary/10" : "border-line"}`}>{v ? "Yes" : "No"}</button>)}
            </div>
          </div>
          {input("required_credit", "Credit text the license requires (added to description + end of video)", { placeholder: "e.g. Courtesy of XYZ Records" })}
        </div>
      </Section>

      <Section n={3} title="Audio" hint="Upload the master audio you were given (MP3 recommended, under 50 MB on the free plan).">
        <label className="btn-ghost cursor-pointer"><Upload size={15} />{f.audio_path ? "Replace audio" : "Upload audio"}
          <input type="file" className="hidden" accept="audio/*" onChange={(e) => e.target.files?.[0] && onAudio(e.target.files[0])} />
        </label>
        {f.audio_duration ? <span className="ml-3 text-xs text-muted">Length {fmt(f.audio_duration)}</span> : null}
        {audioSrc && <audio ref={audioRef} src={audioSrc} controls className="mt-4 w-full" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />}
      </Section>

      <Section n={4} title="Lyrics — optional (සිංහල අකුරින්)" hint="Leave empty for a music-only video with a visualizer. If you add lyrics, paste the official Sinhala lyrics, one line per row, and sync them below.">
        <textarea className="input si min-h-56 text-base leading-8" value={f.lyrics ?? ""} onChange={(e) => set("lyrics", e.target.value)} placeholder={"සඳ එළියේ මීදුම අතරින්\nහීනයක් වගේ ඔබ ආවා"} />
        {f.lyrics?.trim() && (ratio >= 0.8
          ? <p className="mt-2 flex items-center gap-1.5 text-xs text-ok"><CheckCircle2 size={13} /> Sinhala script · {lines.length} lines</p>
          : <p className="mt-2 flex items-center gap-1.5 text-xs text-bad"><AlertTriangle size={13} /> Only {(ratio * 100).toFixed(0)}% Sinhala letters — lyrics must be in සිංහල, not English letters.</p>)}
        <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.lyrics_approved} onChange={(e) => set("lyrics_approved", e.target.checked)} className="size-4 accent-[var(--color-primary)]" /> I checked these lyrics and approve them for the video</label>
      </Section>

      <Section n={5} title="Sync lyrics to the music" hint="Press Start, then tap the button (or Space) exactly when each line begins. You can fine-tune the times below.">
        {!audioSrc ? <p className="text-sm text-warn">Upload the audio first.</p> : lines.length === 0 ? <p className="text-sm text-muted">No lyrics — this will be a music-only video.</p> : (
          <>
            <div className="flex flex-wrap gap-2">
              {syncIdx < 0 ? <button type="button" className="btn-primary" onClick={startSync}><Play size={15} /> Start tap-sync</button>
                : <button type="button" className="btn-primary px-8 py-4 text-base" onClick={tap}><Hand size={18} /> Tap — line {syncIdx + 1}/{lines.length}</button>}
              {syncIdx >= 0 && <button type="button" className="btn-ghost" onClick={() => { setSyncIdx(-1); audioRef.current?.pause(); }}>Cancel</button>}
              {timed.length > 0 && syncIdx < 0 && <>
                <button type="button" className="btn-ghost" onClick={() => shiftAll(-0.25)}>All −0.25s</button>
                <button type="button" className="btn-ghost" onClick={() => shiftAll(0.25)}>All +0.25s</button>
                <button type="button" className="btn-ghost" onClick={() => { if (audioRef.current) { audioRef.current.currentTime = Math.max(0, (timed[0]?.t ?? 0) - 2); audioRef.current.play(); } }}><RotateCcw size={14} /> Preview</button>
              </>}
            </div>
            {syncIdx >= 0 && (
              <div className="si mt-4 rounded-xl bg-bg p-5 text-center">
                <div className="text-sm text-muted">{lines[syncIdx - 1] ?? " "}</div>
                <div className="my-2 text-2xl font-semibold text-primary">{lines[syncIdx]}</div>
                <div className="text-sm text-muted">{lines[syncIdx + 1] ?? " "}</div>
              </div>
            )}
            {timed.length > 0 && syncIdx < 0 && playing && (
              <div className="si mt-4 rounded-xl bg-bg p-5 text-center">
                <div className="text-sm text-muted">{timed[currentPreview - 1]?.text ?? " "}</div>
                <div className="my-2 text-2xl font-semibold">{timed[currentPreview]?.text ?? "♪"}</div>
                <div className="text-sm text-muted">{timed[currentPreview + 1]?.text ?? " "}</div>
              </div>
            )}
            <label className="label mt-4">Timed lyrics (LRC format — you can also paste an existing .lrc here)</label>
            <textarea className="input si min-h-40 font-mono text-sm" value={f.lyrics_lrc ?? ""} onChange={(e) => set("lyrics_lrc", e.target.value)} placeholder="[00:12.50]සඳ එළියේ මීදුම අතරින්" />
            {timed.length > 0 && <p className="mt-1.5 text-xs text-muted">{timed.length} timed lines · first at {fmt(timed[0].t)} · last at {fmt(timed[timed.length - 1].t)}{f.audio_duration && timed[timed.length - 1].t > f.audio_duration ? <span className="text-bad"> — after the song ends!</span> : null}</p>}
          </>
        )}
      </Section>

      <Section n={6} title="Mood & priority">
        <div className="grid gap-4 sm:grid-cols-3">
          <div><label className="label">Mood (controls colours & scene)</label>
            <select className="input" value={f.mood} onChange={(e) => set("mood", e.target.value)}>
              <option value="auto">Auto-detect</option><option value="love">Love 💗</option><option value="sad">Sad 🌧</option><option value="happy">Happy ☀️</option><option value="calm">Calm 🌙</option>
            </select></div>
          <label className="flex items-center gap-2 text-sm sm:mt-6"><input type="checkbox" checked={!!f.priority} onChange={(e) => set("priority", e.target.checked)} className="size-4" /> Priority (upload sooner)</label>
          <label className="flex items-center gap-2 text-sm sm:mt-6"><input type="checkbox" checked={!!f.trending} onChange={(e) => set("trending", e.target.checked)} className="size-4" /> Trending</label>
        </div>
        <div className="mt-4"><label className="label">Private notes</label><textarea className="input" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></div>
      </Section>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:left-60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <label className="flex flex-1 items-center gap-2 text-xs sm:text-sm"><input type="checkbox" checked={rightsOk} onChange={(e) => setRightsOk(e.target.checked)} className="size-4" /><ShieldCheck size={16} className="text-ok" /> I confirm I have the legal right to publish this song on YouTube.</label>
          {error && <p className="w-full text-sm text-bad sm:order-first">{error}</p>}
          {busy && <span className="flex items-center gap-1.5 text-sm text-muted"><Loader2 size={14} className="animate-spin" />{busy}</span>}
          <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => save("draft")}><Music size={15} /> Save draft</button>
          <button type="button" className="btn-primary" disabled={!!busy} onClick={() => save("ready")}><CheckCircle2 size={15} /> Save & mark Ready</button>
        </div>
      </div>
    </div>
  );
}
