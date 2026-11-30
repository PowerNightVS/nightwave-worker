/** Sri Lanka is UTC+05:30 all year (no daylight saving). */
const OFFSET_MIN = 330;

/** Next upload slot after `from`: the first slot is HH:MM Sri Lanka time, then every 24/perDay hours. */
export function nextRunAt(uploadTime: string, from: Date = new Date(), perDay = 1): Date {
  const [h, m] = uploadTime.split(":").map((x) => parseInt(x, 10));
  const local = new Date(from.getTime() + OFFSET_MIN * 60_000);
  const candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - OFFSET_MIN * 60_000;
  let t = candidate;
  const step = (24 / Math.max(1, Math.min(4, perDay))) * 3600_000;
  t -= 24 * 3600_000; // start one day back so slots earlier today are considered
  while (t <= from.getTime()) t += step;
  return new Date(t);
}

export function formatSL(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" }) + " (SL)";
}
