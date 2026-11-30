const OFFSET_MIN = 330; // Sri Lanka = UTC+05:30, no daylight saving

/** Next upload slot after `from`: the first slot is HH:MM Sri Lanka time, then every 24/perDay hours. */
export function nextRunAt(uploadTime: string, from: Date = new Date(), perDay = 1): Date {
  const [h, m] = uploadTime.split(":").map((x) => parseInt(x, 10));
  const local = new Date(from.getTime() + OFFSET_MIN * 60_000);
  let t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - OFFSET_MIN * 60_000;
  const step = (24 / Math.max(1, Math.min(4, perDay))) * 3600_000;
  t -= 24 * 3600_000; // start one day back so slots earlier today are considered
  while (t <= from.getTime()) t += step;
  return new Date(t);
}

export function fmtSL(d: string | Date | null | undefined, withDate = true): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-GB", {
    timeZone: "Asia/Colombo",
    ...(withDate ? { day: "numeric", month: "short", year: "numeric" } : {}),
    hour: "2-digit", minute: "2-digit", hour12: true,
  });
}

export function ago(d: string | Date | null | undefined): string {
  if (!d) return "never";
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function licenseStatus(expiry: string | null): "valid" | "expiring" | "expired" {
  if (!expiry) return "valid";
  const days = (new Date(expiry + "T23:59:59+05:30").getTime() - Date.now()) / 86400_000;
  if (days < 0) return "expired";
  if (days < 30) return "expiring";
  return "valid";
}
