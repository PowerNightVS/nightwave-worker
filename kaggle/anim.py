# NightWave image-to-video, run on a free Kaggle GPU by the worker (pushed as a private Kaggle script).
# Wan 2.2 TI2V 5B (Apache 2.0) brings one lofi illustration to life with a still camera.
# The worker replaces the PARAMS line below; the result is /kaggle/working/clip.mp4 + result.json.
import json, os, subprocess, sys, time, traceback, urllib.request

PARAMS = {}  # __PARAMS__
OUT = "/kaggle/working"
t0 = time.time()
log_lines = []


def log(msg):
    line = f"[{time.time() - t0:7.1f}s] {msg}"
    print(line, flush=True)
    log_lines.append(line)


def done(ok, **extra):
    json.dump({"ok": ok, "seconds": round(time.time() - t0), "log": log_lines[-60:], **extra}, open(f"{OUT}/result.json", "w"), indent=1)


try:
    os.environ.setdefault("HF_HOME", "/tmp/hf")
    os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
    log("installing libraries")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "diffusers>=0.35.0", "transformers>=4.51", "accelerate",
                    "ftfy", "imageio", "imageio-ffmpeg", "hf_transfer", "sentencepiece"], check=True)
    import numpy as np
    import torch
    from PIL import Image
    from diffusers import AutoencoderKLWan, WanImageToVideoPipeline
    from diffusers.utils import export_to_video

    gpu = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "none"
    n_gpu = torch.cuda.device_count()
    cap = torch.cuda.get_device_capability(0) if torch.cuda.is_available() else (0, 0)
    log(f"GPU: {gpu} x{n_gpu}, capability {cap}")
    W, H, F = int(PARAMS.get("width", 1280)), int(PARAMS.get("height", 704)), int(PARAMS.get("frames", 81))

    log("downloading the picture")
    raw = f"{OUT}/input.jpg"
    urllib.request.urlretrieve(PARAMS["image_url"], raw)
    img = Image.open(raw).convert("RGB")
    # cover-crop to the video size
    s = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    l, t = (img.width - W) // 2, (img.height - H) // 2
    img = img.crop((l, t, l + W, t + H))

    model = PARAMS.get("model", "Wan-AI/Wan2.2-TI2V-5B-Diffusers")
    dtype = torch.bfloat16 if cap[0] >= 8 else torch.float16
    log(f"loading {model} ({dtype})")
    vae = AutoencoderKLWan.from_pretrained(model, subfolder="vae", torch_dtype=torch.float32)
    pipe = WanImageToVideoPipeline.from_pretrained(model, vae=vae, torch_dtype=dtype)
    pipe.enable_model_cpu_offload()
    try:
        pipe.vae.enable_tiling()
    except Exception:
        pass

    def run(dt):
        if dt != pipe.transformer.dtype:
            pipe.transformer.to(dt)
        g = torch.Generator("cpu").manual_seed(int(PARAMS.get("seed", 42)))
        return pipe(image=img, prompt=PARAMS["prompt"], negative_prompt=PARAMS.get("negative", ""), height=H, width=W, num_frames=F,
                    num_inference_steps=int(PARAMS.get("steps", 30)), guidance_scale=float(PARAMS.get("guidance", 5.0)), generator=g).frames[0]

    log(f"animating {W}x{H}, {F} frames, {PARAMS.get('steps', 30)} steps")
    frames = run(dtype)
    arr = np.asarray(frames, dtype=np.float32)
    if not np.isfinite(arr).all() or arr.max() < 0.02:
        log("fp16 result was empty/NaN, retrying in bfloat16")
        frames = run(torch.bfloat16)
    export_to_video(frames, f"{OUT}/clip.mp4", fps=int(PARAMS.get("fps", 24)))
    log("saved clip.mp4")
    done(True, gpu=gpu, width=W, height=H, frames=F)
except Exception as e:
    log("FAILED: " + "".join(traceback.format_exception(e))[-3000:])
    done(False, error=str(e)[:1000])
