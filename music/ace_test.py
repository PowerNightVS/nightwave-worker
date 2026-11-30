"""Test ACE-Step 1.5 on a CPU-only GitHub runner: generate a few instrumentals and time them."""
import json, os, subprocess, sys, time, glob, shutil

OUT = os.path.abspath("../samples"); os.makedirs(OUT, exist_ok=True)
SECONDS = int(os.environ.get("ACE_SECONDS", "120"))
TRACKS = [
    ("lofi", 82, "lofi hip hop, mellow Rhodes electric piano chords, dusty boom bap drums, warm upright bass, soft vinyl crackle, rainy night, relaxing study beats, jazzy"),
    ("synthwave", 104, "synthwave, retro 80s analog synth lead melody, driving arpeggiated bass, gated reverb drums, lush warm pads, neon night drive, nostalgic, cinematic"),
    ("piano", 72, "emotional solo grand piano with soft string ensemble, cinematic, calm, slow, gentle reverb, peaceful night, heartfelt melody"),
]
results = []
for name, bpm, caption in TRACKS:
    save = os.path.abspath(f"out_{name}")
    cfg = f'''config_path = "acestep-v15-turbo"
device = "cpu"
thinking = false
caption = {json.dumps(caption)}
lyrics = "[Instrumental]"
instrumental = true
duration = {SECONDS}
bpm = {bpm}
batch_size = 1
audio_format = "wav"
save_dir = {json.dumps(save)}
'''
    open(f"cfg_{name}.toml", "w").write(cfg)
    t0 = time.time()
    print(f"=== generating {name} ===", flush=True)
    p = subprocess.run([sys.executable, "-u", "cli.py", "-c", f"cfg_{name}.toml"])
    took = time.time() - t0
    wavs = sorted(glob.glob(os.path.join(save, "**", "*.wav"), recursive=True), key=os.path.getmtime)
    ok = bool(wavs)
    if ok:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wavs[-1], "-b:a", "192k", os.path.join(OUT, f"{name}.mp3")], check=True)
    else:
        print(f"no audio produced for {name} (exit {p.returncode})", flush=True)
    results.append({"name": name, "ok": ok, "seconds_audio": SECONDS, "seconds_to_make": round(took, 1)})
    print(json.dumps(results[-1]), flush=True)
json.dump(results, open(os.path.join(OUT, "timing.json"), "w"), indent=2)
