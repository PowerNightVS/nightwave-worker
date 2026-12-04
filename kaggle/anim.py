# NightWave image-to-video, run on a free Kaggle GPU by the worker (pushed as a private Kaggle script).
# Wan 2.2 TI2V 5B (Apache 2.0) brings one lofi illustration to life with a still camera.
# The worker replaces the PARAMS line below; the result is /kaggle/working/clip.mp4 + result.json.
import gc, json, os, subprocess, sys, time, traceback, urllib.request
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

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
    log(f"python {sys.version.split()[0]} at {sys.executable}")
    try:
        import torch as _t
        log(f"torch {_t.__version__}, cuda available: {_t.cuda.is_available()}")
    except Exception as e:
        log(f"torch not importable yet: {e}")
    # Kaggle only gives a notebook internet after the account's phone number is verified.
    for url in ("https://pypi.org/simple/pip/", "https://huggingface.co/api/models/Wan-AI/Wan2.2-TI2V-5B-Diffusers"):
        try:
            urllib.request.urlopen(url, timeout=20).read(200)
            log(f"internet ok: {url.split('/')[2]}")
        except Exception as e:
            raise RuntimeError(f"NO_INTERNET: the Kaggle notebook cannot reach {url.split('/')[2]} ({e}). "
                             "Verify your phone number at kaggle.com/settings so notebooks get internet and GPU.")
    log("installing libraries")
    r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--timeout", "60", "--retries", "2",
                        "diffusers>=0.35.0", "transformers>=4.51", "accelerate", "ftfy", "imageio", "imageio-ffmpeg",
                        "hf_transfer", "sentencepiece"], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pip failed: " + (r.stderr or r.stdout)[-1500:])
    log("libraries ready")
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

    # The UMT5 text encoder is ~11 GB: encode the prompt once (on the 2nd GPU when there is one), then drop it,
    # so only the transformer and VAE take turns on GPU 0. Keeping it loaded ran a 16 GB T4 out of memory.
    enc_dev = torch.device("cuda:1" if n_gpu > 1 else "cuda:0")
    log(f"encoding the prompt on {enc_dev}")
    pipe.text_encoder.to(enc_dev)
    with torch.no_grad():
        pe, ne = pipe.encode_prompt(prompt=PARAMS["prompt"], negative_prompt=PARAMS.get("negative", ""),
                                    do_classifier_free_guidance=True, num_videos_per_prompt=1,
                                    max_sequence_length=512, device=enc_dev)
    pe, ne = pe.to("cuda:0"), ne.to("cuda:0")
    enc = pipe.text_encoder
    pipe.text_encoder = None
    del enc
    gc.collect()
    torch.cuda.empty_cache()

    # The 5B transformer is 10 GB in fp16: with its activations at 1280x704 it does not fit a 16 GB T4, so stream
    # its layers from CPU RAM (group offload, overlapped on a CUDA stream); the small VAE stays on GPU 0.
    gpu0 = torch.device("cuda:0")
    pipe.transformer.enable_group_offload(onload_device=gpu0, offload_device=torch.device("cpu"),
                                          offload_type="leaf_level", use_stream=True)
    pipe.vae.to(gpu0)
    for fn in ("enable_tiling", "enable_slicing"):
        try:
            getattr(pipe.vae, fn)()
        except Exception:
            pass

    def fit(im, w, h):
        sc = max(w / im.width, h / im.height)
        im = im.resize((round(im.width * sc), round(im.height * sc)), Image.LANCZOS)
        x, y = (im.width - w) // 2, (im.height - h) // 2
        return im.crop((x, y, x + w, y + h))

    def run(dt, w, h):
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats(0)
        g = torch.Generator("cpu").manual_seed(int(PARAMS.get("seed", 42)))
        return pipe(image=fit(img, w, h), prompt_embeds=pe.to(dt), negative_prompt_embeds=ne.to(dt), height=h, width=w, num_frames=F,
                    num_inference_steps=int(PARAMS.get("steps", 30)), guidance_scale=float(PARAMS.get("guidance", 5.0)), generator=g).frames[0]

    sizes = [(W, H)] + ([(960, 544)] if (W, H) != (960, 544) else [])
    frames = None
    for w, h in sizes:
        try:
            log(f"animating {w}x{h}, {F} frames, {PARAMS.get('steps', 30)} steps")
            ta = time.time()
            frames = run(dtype, w, h)
            log(f"animated in {time.time() - ta:.0f}s, peak GPU memory {torch.cuda.max_memory_allocated(0) / 2**30:.1f} GB")
            W, H = w, h
            break
        except torch.OutOfMemoryError as e:
            log(f"out of GPU memory at {w}x{h}: {str(e)[:160]}")
            gc.collect()
            torch.cuda.empty_cache()
    if frames is None:
        raise RuntimeError("out of GPU memory at every size")
    arr = np.asarray(frames, dtype=np.float32)
    if not np.isfinite(arr).all() or arr.max() < 0.02:
        log("fp16 result was empty/NaN, retrying in bfloat16")
        pipe.transformer.to(torch.bfloat16)
        frames = run(torch.bfloat16, W, H)
    export_to_video(frames, f"{OUT}/clip.mp4", fps=int(PARAMS.get("fps", 24)))
    log("saved clip.mp4")
    done(True, gpu=gpu, width=W, height=H, frames=F)
except Exception as e:
    log("FAILED: " + "".join(traceback.format_exception(e))[-3000:])
    done(False, error=str(e)[:1000])
