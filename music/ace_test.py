"""Test ACE-Step 1.5 on a CPU-only GitHub runner: load only the music model (no planner LM),
generate a few instrumentals, and time them."""
import json, os, sys, time, glob, subprocess, resource

sys.path.insert(0, os.getcwd())  # run from inside the ACE-Step checkout
from acestep.handler import AceStepHandler
from acestep.llm_inference import LLMHandler
from acestep.inference import GenerationParams, GenerationConfig, generate_music

def rss_gb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024 / 1024

OUT = os.path.abspath("../samples"); os.makedirs(OUT, exist_ok=True)
SECONDS = int(os.environ.get("ACE_SECONDS", "120"))
QUANT = os.environ.get("ACE_QUANT") or None
LM = os.environ.get("ACE_LM") or None  # e.g. "acestep-5Hz-lm-0.6B" to turn the planner on
TAG = os.environ.get("ACE_TAG", "")
TRACKS = json.loads(os.environ["ACE_TRACKS"]) if os.environ.get("ACE_TRACKS") else [
    ("lofi", 82, "lofi hip hop, mellow Rhodes electric piano chords, dusty boom bap drums, warm upright bass, soft vinyl crackle, rainy night, relaxing study beats, jazzy"),
    ("synthwave", 104, "synthwave, retro 80s analog synth lead melody, driving arpeggiated bass, gated reverb drums, lush warm pads, neon night drive, nostalgic, cinematic"),
    ("piano", 72, "emotional solo grand piano with soft string ensemble, cinematic, calm, slow, gentle reverb, peaceful night, heartfelt melody"),
]

t0 = time.time()
dit = AceStepHandler()
msg, ok = dit.initialize_service(project_root=os.getcwd(), config_path="acestep-v15-turbo", device="cpu", quantization=QUANT)
print(f"[load] ok={ok} in {time.time()-t0:.0f}s, peak RAM {rss_gb():.1f} GB · {msg[:300]}", flush=True)
if not ok:
    sys.exit(1)
llm = LLMHandler()
if LM:
    t1 = time.time()
    lmsg, lok = llm.initialize(checkpoint_dir=os.path.join(os.getcwd(), "checkpoints"), lm_model_path=LM, backend="pt", device="cpu")
    print(f"[planner] {LM} ok={lok} in {time.time()-t1:.0f}s, peak RAM {rss_gb():.1f} GB · {str(lmsg)[:200]}", flush=True)
# else: the planner LM stays off

results = []
for i, (name, bpm, caption) in enumerate(TRACKS):
    save = os.path.abspath(f"out_{name}")
    params = GenerationParams(caption=caption, lyrics="[Instrumental]", instrumental=True, bpm=bpm, duration=SECONDS,
                              thinking=bool(LM), use_cot_metas=bool(LM), use_cot_caption=False, use_cot_language=False, seed=1234 + i)
    config = GenerationConfig(batch_size=1, audio_format="wav")
    t1 = time.time()
    res = generate_music(dit, llm, params, config, save_dir=save)
    took = time.time() - t1
    ok = bool(res.success and res.audios)
    if ok:
        src = res.audios[0]["path"]
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-af", "highpass=f=30,loudnorm=I=-14:TP=-1.5:LRA=11", "-b:a", "192k", os.path.join(OUT, f"{TAG}{name}.mp3")], check=True)
    results.append({"name": name, "ok": ok, "seconds_audio": SECONDS, "seconds_to_make": round(took, 1), "peak_ram_gb": round(rss_gb(), 1),
                    "error": None if ok else str(res.error)[:500]})
    print(json.dumps(results[-1]), flush=True)
json.dump({"load_seconds": round(time.time() - t0 - sum(r["seconds_to_make"] for r in results), 1), "quantization": QUANT, "tracks": results},
          open(os.path.join(OUT, f"timing{('-' + TAG.strip('-')) if TAG else ''}.json"), "w"), indent=2)
