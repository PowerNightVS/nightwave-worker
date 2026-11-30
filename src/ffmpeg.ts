import { spawn } from "node:child_process";

export function run(cmd: string, args: string[], opts: { timeoutMs?: number; onStderr?: (s: string) => void } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = opts.timeoutMs ? setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs) : null;
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => {
      const s = d.toString();
      stderr += s;
      if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000);
      opts.onStderr?.(s);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function ffmpeg(args: string[], onProgress?: (sec: number) => void, timeoutMs = 3 * 3600_000) {
  const r = await run("ffmpeg", ["-hide_banner", "-y", ...args], {
    timeoutMs,
    onStderr: (s) => {
      const m = s.match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m && onProgress) onProgress(+m[1] * 3600 + +m[2] * 60 + +m[3]);
    },
  });
  if (r.code !== 0) throw new Error(`ffmpeg failed (${r.code}): ${r.stderr.split("\n").slice(-15).join("\n")}`);
  return r;
}

export interface ProbeInfo {
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width?: number;
  height?: number;
  fps?: number;
  sampleRate?: number;
  channels?: number;
}

export async function probe(file: string): Promise<ProbeInfo> {
  const r = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s: any) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const a = j.streams.find((s: any) => s.codec_type === "audio");
  const fr = v?.avg_frame_rate?.split("/").map(Number);
  return {
    duration: parseFloat(j.format.duration ?? "0"),
    hasVideo: !!v,
    hasAudio: !!a,
    width: v?.width,
    height: v?.height,
    fps: fr && fr[1] ? fr[0] / fr[1] : undefined,
    sampleRate: a ? Number(a.sample_rate) : undefined,
    channels: a?.channels,
  };
}
