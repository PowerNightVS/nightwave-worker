import { requireOwner } from "@/lib/auth";
import { fmtSL } from "@/lib/time";
import { saveSettings, endReviewPeriod } from "@/app/actions";
import { PageHeader, Callout } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { IntroUpload } from "./intro-upload";

const MIX_THEMES = [["1am-study", "📚 1 A.M Study Session"], ["rainy-night", "🌧️ Rainy Night Lofi"], ["coffee-shop", "☕ Cozy Coffee Shop"], ["tokyo-night", "🌃 Tokyo Midnight Drive"], ["space-lofi", "🚀 Lofi in Space"], ["sunday-morning", "🌤️ Sunday Morning"], ["winter-cabin", "❄️ Winter Cabin"], ["ocean-sunset", "🌊 Ocean Sunset"], ["retro-synth", "🌆 Retro Night Synth"], ["zen-garden", "🍃 Zen Garden"], ["jazz-library", "🎷 Old Jazz Library"]];
const GENRES = [["cinematic electronic", "Cinematic electronic"], ["lofi chill", "Lofi chill"], ["ambient", "Ambient"], ["synthwave", "Synthwave"], ["epic orchestral", "Epic orchestral"], ["deep house", "Deep house"], ["piano relax", "Relaxing piano"], ["future bass", "Future bass"]];
const BGS = [["scene", "Landscape art (generated, unique every video)"], ["library", "My photo library"], ["ai_image", "AI scenery (needs image AI key)"], ["dreamy", "Dreamy soft light"]];
const FONTS = [["Lyrics Yaldevi", "Yaldevi — modern"], ["Lyrics Abhaya", "Abhaya Libre — elegant"], ["Lyrics Sans Sinhala", "Noto Sans Sinhala"], ["Lyrics Gemunu", "Gemunu Libre — bold display"]];
const ANIMS = [["rise", "Soft rise"], ["focus", "Blur-to-focus"], ["fade", "Gentle fade"], ["karaoke", "Karaoke fill"]];

function Checks({ name, items, selected }: { name: string; items: string[][]; selected: string[] }) {
  return <div className="flex flex-wrap gap-2">{items.map(([v, l]) => (
    <label key={v} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
      <input type="checkbox" name={name} value={v} defaultChecked={selected.includes(v)} className="accent-[var(--color-primary)]" />{l}
    </label>))}</div>;
}

export default async function SettingsPage() {
  const { supabase } = await requireOwner();
  const { data: s } = await supabase.from("settings").select("*").eq("id", 1).single();
  const intro = s?.intro_path ? await supabase.storage.from("intro").createSignedUrl(s.intro_path, 3600) : null;
  const so = s?.style_options ?? {};
  const forced = s?.review_until && new Date(s.review_until) > new Date();
  return (
    <>
      <PageHeader title="Settings" />
      <section className="card mb-4">
        <h2 className="card-title mb-3">Intro clip</h2>
        <p className="mb-3 text-sm text-muted">Plays at the start of every video. Upload once (any size/aspect — it is fitted to the video).</p>
        <IntroUpload current={s?.intro_path ?? null} url={intro?.data?.signedUrl} />
      </section>
      <form action={saveSettings} className="space-y-4">
        <section className="card space-y-4">
          <h2 className="card-title">What to upload</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {[["ai_music", "Original music (a new track composed every run)", "No lyrics, no copyright problems: a music video with visualizer. Choose the engine below."], ["library", "My song library", "Uses songs you added on the Song Library page (with or without lyrics)."]].map(([v, l, d]) => (
              <label key={v} className="cursor-pointer rounded-xl border border-line p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                <input type="radio" name="content_mode" value={v} defaultChecked={(s?.content_mode ?? "ai_music") === v} className="mr-2 accent-[var(--color-primary)]" />{l}
                <div className="mt-1 text-xs text-muted">{d}</div>
              </label>
            ))}
          </div>
          <div><div className="label">Music engine</div>
            <div className="grid gap-2 sm:grid-cols-3">
              {[["ace-step", "ACE-Step AI mixes (free, best sound)", "Real AI music made on your free GitHub runner every day, joined into long study-mix videos (lofi, jazz hop, chillsynth…). One style per mix, with a tracklist."], ["builtin", "NightWave Composer (built-in, free)", "Writes and synthesises every track itself: real chord progressions, motif melodies, grooves and mixing. Unlimited, and 100% yours to monetize."], ["elevenlabs", "ElevenLabs Music", "Most realistic sound. Needs a paid ElevenLabs plan and key. Falls back to the built-in composer if it fails."]].map(([v, l, d]) => (
                <label key={v} className="cursor-pointer rounded-xl border border-line p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <input type="radio" name="engine" value={v} defaultChecked={(s?.music_settings?.engine ?? "builtin") === v} className="mr-2 accent-[var(--color-primary)]" />{l}
                  <div className="mt-1 text-xs text-muted">{d}</div>
                </label>
              ))}
            </div></div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div><label className="label">Mix length (minutes, ACE-Step)</label><input type="number" name="mix_minutes" min={10} max={180} defaultValue={s?.music_settings?.mix_minutes ?? 60} className="input" /></div>
          </div>
          <div><div className="label">Mix styles to rotate (ACE-Step; none ticked = all)</div><Checks name="themes" items={MIX_THEMES} selected={s?.music_settings?.themes ?? []} /></div>
          <div><div className="label">Music genres to rotate (built-in / ElevenLabs engines)</div><Checks name="genres" items={GENRES} selected={s?.music_settings?.genres ?? []} /></div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div><label className="label">Track length from (seconds)</label><input type="number" name="min_seconds" min={60} max={300} defaultValue={s?.music_settings?.min_seconds ?? 150} className="input" /></div>
            <div><label className="label">to (seconds, max 300)</label><input type="number" name="max_seconds" min={60} max={300} defaultValue={s?.music_settings?.max_seconds ?? 210} className="input" /></div>
            <label className="flex items-center gap-2 text-sm sm:mt-6"><input type="checkbox" name="vocals" defaultChecked={s?.music_settings?.vocals} /> Allow vocals (otherwise instrumental)</label>
          </div>
          <div><label className="label">Extra sound direction for every track (optional)</label><input name="prompt_extra" defaultValue={s?.music_settings?.prompt_extra ?? ""} className="input" placeholder="e.g. dreamy, otherworldly, huge euphoric drops" /></div>
          <Callout tone="info">Every track gets a fresh key, tempo, progression and melody, so uploads never repeat. The built-in composer covers lofi, ambient, synthwave, piano, cinematic and house; other genre names map to the closest style.</Callout>
        </section>
        <section className="card grid gap-5 sm:grid-cols-2">
          <div><label className="label">Export quality</label>
            <select name="quality" defaultValue={s?.quality} className="input"><option value="1080p">1080p (1920×1080)</option><option value="1440p">1440p (2560×1440) — slower render</option></select></div>
          <div><label className="label">Review mode</label>
            <select name="review_mode" defaultValue={s?.review_mode} className="input"><option value="review">Review first — wait for my approval</option><option value="auto">Auto — upload directly</option></select></div>
          <div><label className="label">YouTube visibility</label>
            <select name="privacy_status" defaultValue={s?.privacy_status} className="input"><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></div>
          <div className="sm:col-span-2">{forced
            ? <Callout tone="warn">Review-first is forced until <b>{fmtSL(s.review_until)}</b> (first 2 weeks), even if Auto is selected. <button formAction={endReviewPeriod} className="underline">End it now</button></Callout>
            : <Callout tone="ok">The 2-week forced review period has ended. The review mode above is used.</Callout>}</div>
        </section>
        <section className="card space-y-4">
          <h2 className="card-title">Video style — variety pool</h2>
          <p className="text-sm text-muted">Each video randomly combines these (never repeating the last combinations), so every video is unique but keeps the channel look.</p>
          <div><div className="label">Backgrounds</div><Checks name="backgrounds" items={BGS} selected={so.backgrounds ?? []} /></div>
          <div><div className="label">Lyric fonts</div><Checks name="fonts" items={FONTS} selected={so.fonts ?? []} /></div>
          <div><div className="label">Line animations</div><Checks name="animations" items={ANIMS} selected={so.animations ?? []} /></div>
          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="visualizer" defaultChecked={so.visualizer} /> Thin audio line (optional)</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="particles" defaultChecked={so.particles} /> Subtle particles (dust, fireflies, stars…)</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="info_card" defaultChecked={so.info_card} /> Title card at start</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="end_screen" defaultChecked={so.end_screen !== false} /> End screen (last 20 s)</label>
          </div>
          <p className="text-xs text-muted">If AI scenery or the photo library is unavailable, the worker uses generated landscape art instead. Add photos on the <a href="/backgrounds" className="underline">Backgrounds</a> page.</p>
        </section>
        <section className="card grid gap-5 sm:grid-cols-2">
          <h2 className="card-title sm:col-span-2">Channel branding</h2>
          <div><label className="label">Channel name</label><input name="channel_name" defaultValue={s?.channel_name} className="input" /></div>
          <div><label className="label">Small watermark text on videos (optional)</label><input name="watermark_text" defaultValue={s?.watermark_text} className="input" /></div>
          <div><label className="label">Primary colour</label><input type="color" name="brand_primary" defaultValue={s?.brand_primary} className="h-10 w-20 cursor-pointer rounded border border-line bg-bg" /></div>
          <div><label className="label">Accent colour</label><input type="color" name="brand_accent" defaultValue={s?.brand_accent} className="h-10 w-20 cursor-pointer rounded border border-line bg-bg" /></div>
        </section>
        <section className="card grid gap-5 sm:grid-cols-2">
          <h2 className="card-title sm:col-span-2">Notifications</h2>
          <div><label className="label">Email for alerts</label><input type="email" name="notify_email" defaultValue={s?.notify_email} className="input" placeholder="you@example.com" /></div>
          <div><label className="label">Warn when songs left ≤</label><input type="number" min={0} name="low_library_threshold" defaultValue={s?.low_library_threshold} className="input max-w-32" /></div>
        </section>
        <div className="flex justify-end"><SubmitButton>Save settings</SubmitButton></div>
      </form>
    </>
  );
}
