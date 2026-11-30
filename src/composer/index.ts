/**
 * Built-in NightWave Composer: free, unlimited, fully owned original music.
 * Optionally asks the configured text AI for a "composition brief" first.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractJson, textTask } from "../ai.js";
import { rng } from "./dsp.js";
import { compose, describe, makeBrief, styleFor, type Brief, type Mode } from "./compose.js";

const run = promisify(execFile);

/** Ask the AI (if one is set up for descriptions) to direct the track. Falls back to the seed. */
async function aiBrief(genre: string, seconds: number, extra: string): Promise<Partial<Brief>> {
  const style = styleFor(genre);
  const txt = await textTask("descriptions",
    "You are a music director planning an original instrumental track. Answer with JSON only.",
    `Plan a ${genre} track (${seconds}s). ${extra}\nReturn {"key":0-11 (C=0),"mode":"ionian|dorian|aeolian|lydian|mixolydian","bpm":number,` +
    `"progA":[4 scale degrees 0-6 for the verse],"progB":[4 scale degrees 0-6 for the chorus],"feel":"5-8 words describing the mood"}. ` +
    `Pick choices that suit ${style} music and avoid clichés.`);
  const j = extractJson<{ key?: number; mode?: Mode; bpm?: number; progA?: number[]; progB?: number[]; feel?: string }>(txt);
  if (!j) return {};
  const deg = (a?: number[]) => (Array.isArray(a) && a.length === 4 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 6) ? a : undefined);
  return {
    key: Number.isInteger(j.key) && j.key! >= 0 && j.key! <= 11 ? j.key : undefined,
    mode: j.mode, bpm: typeof j.bpm === "number" ? j.bpm : undefined, progA: deg(j.progA), progB: deg(j.progB),
    feel: typeof j.feel === "string" ? j.feel.slice(0, 80) : undefined,
  };
}

export interface OriginalTrack { mp3: Buffer; seconds: number; record: Record<string, unknown>; summary: string }

export async function composeOriginal(genre: string, seconds: number, extra = "", seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0): Promise<OriginalTrack> {
  const style = styleFor(genre);
  const directed = await aiBrief(genre, seconds, extra).catch(() => ({}));
  const brief = makeBrief(rng(seed), { ...directed, style }, seconds);
  const res = compose(brief, seed);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nwc-"));
  const wav = path.join(dir, "track.wav"), mp3 = path.join(dir, "track.mp3");
  await fs.writeFile(wav, res.wav);
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", wav, "-codec:a", "libmp3lame", "-b:a", "256k", mp3]);
  const out = await fs.readFile(mp3);
  await fs.rm(dir, { recursive: true, force: true });
  return {
    mp3: out, seconds: res.seconds, summary: describe(brief),
    record: {
      generator: "NightWave Composer (built-in, no external AI audio)", version: 1, seed, brief,
      ai_directed: Object.keys(directed).length > 0, sections: res.sections,
      note: "Composed and synthesised entirely by the channel's own software from the seed and brief above. The same seed + brief re-creates the identical audio. 100% owned by the channel.",
    },
  };
}
