"""NightWave music factory: makes original instrumental tracks with ACE-Step 1.5 (MIT licence) on a
free CPU runner and drops them into the Supabase track pool. The worker later joins tracks of one
style into a long mix video (see src/mix.ts).

Run from inside the ACE-Step checkout. Environment:
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   where the pool lives
  FACTORY_MINUTES                           stop starting new tracks after this many minutes (default 300)
  TRACK_SECONDS                             length of each track (default 150)
  SHARD                                     0, 1, ... (parallel runners use different seeds)
"""
import json, os, random, subprocess, sys, time, uuid
import requests

sys.path.insert(0, os.getcwd())
from acestep.handler import AceStepHandler
from acestep.llm_inference import LLMHandler
from acestep.inference import GenerationParams, GenerationConfig, generate_music

T0 = time.time()
URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
H = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}
BUDGET = float(os.environ.get("FACTORY_MINUTES", "300")) * 60
TRACK_SECONDS = int(os.environ.get("TRACK_SECONDS", "150"))
SHARD = int(os.environ.get("SHARD", "0"))
HERE = os.path.dirname(os.path.abspath(__file__))
THEMES = json.load(open(os.path.join(HERE, "themes.json")))["themes"]
BY_ID = {t["id"]: t for t in THEMES}
rnd = random.Random(time.time_ns() + SHARD * 7919)


def log(level, message, data=None):
    print(f"[{time.time() - T0:6.0f}s] {level} {message}", flush=True)
    try:
        requests.post(f"{URL}/rest/v1/logs", headers=H, json={"level": level, "source": "music-factory", "message": message, "data": data}, timeout=20)
    except Exception:
        pass


def settings():
    r = requests.get(f"{URL}/rest/v1/settings?id=eq.1&select=music_settings", headers=H, timeout=30)
    r.raise_for_status()
    ms = (r.json() or [{}])[0].get("music_settings") or {}
    mix_minutes = max(10, min(180, int(ms.get("mix_minutes") or 60)))
    enabled = [t for t in (ms.get("themes") or []) if t in BY_ID] or list(BY_ID)
    return mix_minutes, enabled


def pool():
    r = requests.get(f"{URL}/rest/v1/tracks?select=theme,seconds,status,created_at&status=in.(ready,used,reserved)&order=created_at.desc&limit=2000", headers=H, timeout=30)
    r.raise_for_status()
    return r.json()


def choose_theme(mix_minutes, enabled):
    """Fill the style that is closest to a full mix; when none is in progress, start the least recently used style.
    Returns None when two full mixes are already waiting (no need to burn more runner time)."""
    rows = pool()
    need = mix_minutes * 60
    ready = {}
    last = {}
    for r in rows:
        if r["status"] == "ready":
            ready[r["theme"]] = ready.get(r["theme"], 0) + r["seconds"]
        last.setdefault(r["theme"], r["created_at"])
    full = [t for t in enabled if ready.get(t, 0) >= need]
    if len(full) >= 2:
        return None, ready, need
    partial = sorted([t for t in enabled if 0 < ready.get(t, 0) < need], key=lambda t: -ready[t])
    if partial:
        return partial[0], ready, need
    fresh = sorted([t for t in enabled if t not in full], key=lambda t: last.get(t, ""))
    return (fresh[0] if fresh else None), ready, need


def caption_for(theme):
    lead = rnd.choice(theme["leads"])
    texture = rnd.choice(theme["textures"])
    return f"{theme['base']}, {lead}, {texture}, instrumental, no vocals"[:500]


def upload(path, key):
    with open(path, "rb") as f:
        r = requests.post(f"{URL}/storage/v1/object/audio/{key}", headers={**H, "Content-Type": "audio/mpeg", "x-upsert": "true"}, data=f, timeout=300)
    if r.status_code >= 300:
        raise RuntimeError(f"upload {key}: {r.status_code} {r.text[:200]}")


def main():
    mix_minutes, enabled = settings()
    theme_id, ready, need = choose_theme(mix_minutes, enabled)
    if not theme_id:
        log("info", "Music factory: two full mixes are already waiting — nothing to make this run")
        return
    t1 = time.time()
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root=os.getcwd(), config_path="acestep-v15-turbo", device="cpu")
    if not ok:
        log("error", "Music factory: ACE-Step failed to load", {"message": str(msg)[:500]})
        sys.exit(1)
    llm = LLMHandler()  # planner off: it is slower and did not sound better in tests
    log("info", f"Music factory shard {SHARD} started (model loaded in {time.time() - t1:.0f}s)", {"theme": theme_id, "ready_seconds": ready.get(theme_id, 0), "need_seconds": need})

    made = 0
    avg = TRACK_SECONDS * 6.8  # first estimate of seconds per track on a 4-core runner
    while time.time() - T0 + avg * 1.1 < BUDGET:
        if made:  # re-check: the other shard may have finished this style
            theme_id, ready, need = choose_theme(mix_minutes, enabled)
            if not theme_id:
                log("info", "Music factory: pool is full — stopping early")
                break
        theme = BY_ID[theme_id]
        bpm = rnd.randint(theme["bpm"][0], theme["bpm"][1])
        key = rnd.choice(theme["keys"])
        caption = caption_for(theme)
        seed = rnd.randint(1, 2**31 - 1)
        out = os.path.abspath(f"out_{uuid.uuid4().hex[:8]}")
        t1 = time.time()
        params = GenerationParams(caption=caption, lyrics="[Instrumental]", instrumental=True, bpm=bpm, keyscale=key.title(), timesignature="4",
                                  duration=TRACK_SECONDS, thinking=False, use_cot_metas=False, use_cot_caption=False, use_cot_language=False, seed=seed)
        try:
            res = generate_music(dit, llm, params, GenerationConfig(batch_size=1, audio_format="wav"), save_dir=out)
            if not (res.success and res.audios):
                raise RuntimeError(str(res.error)[:300])
            tid = str(uuid.uuid4())
            mp3 = os.path.join(out, f"{tid}.mp3")
            # gentle mastering: clean sub-rumble, soft top, YouTube loudness, short fades so tracks join smoothly
            af = f"highpass=f=30,lowpass=f=16500,loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:d=0.6,afade=t=out:st={TRACK_SECONDS - 3}:d=3"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", res.audios[0]["path"], "-af", af, "-ar", "44100", "-b:a", "192k", mp3], check=True)
            dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3], capture_output=True, text=True).stdout.strip() or TRACK_SECONDS)
            path = f"tracks/{theme_id}/{tid}.mp3"
            upload(mp3, path)
            r = requests.post(f"{URL}/rest/v1/tracks", headers={**H, "Prefer": "return=minimal"}, json={
                "id": tid, "theme": theme_id, "caption": caption, "bpm": bpm, "keyscale": key, "seconds": round(dur, 2), "path": path, "seed": seed}, timeout=30)
            r.raise_for_status()
            made += 1
            took = time.time() - t1
            avg = took if made == 1 else (avg * 0.6 + took * 0.4)
            log("info", f"Music factory made track {made} for {theme['name']} in {took / 60:.1f} min", {"bpm": bpm, "key": key, "caption": caption})
        except Exception as e:
            log("warn", f"Music factory track failed: {str(e)[:300]}")
            time.sleep(5)
        finally:
            subprocess.run(["rm", "-rf", out])
    log("info", f"Music factory shard {SHARD} finished: {made} new track(s) in {(time.time() - T0) / 60:.0f} min")


if __name__ == "__main__":
    main()
