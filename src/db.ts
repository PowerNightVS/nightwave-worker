import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config.js";

let _db: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!_db) {
    if (!config.supabaseUrl || !config.serviceKey) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
    _db = createClient(config.supabaseUrl, config.serviceKey, { auth: { persistSession: false } });
  }
  return _db;
}

export async function log(level: "debug" | "info" | "warn" | "error", message: string, data?: unknown) {
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}`;
  (level === "error" ? console.error : console.log)(line, data ?? "");
  try {
    await db().from("logs").insert({ level, source: "worker", message, data: data ?? null });
  } catch {
    /* logging must never crash the worker */
  }
}

/** Show a notification on the website and email it (if an email + Resend key are set). */
export async function notify(type: string, title: string, message: string, link?: string) {
  let emailed = false;
  try {
    const { data: s } = await db().from("settings").select("notify_email").eq("id", 1).single();
    const to = s?.notify_email;
    if (to && config.resendKey) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${config.resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: config.notifyFrom,
          to: [to],
          subject: `[Lyrics System] ${title}`,
          text: `${message}\n\n${config.dashboardUrl ? config.dashboardUrl + (link ?? "") : ""}`,
        }),
      });
      emailed = res.ok;
      if (!res.ok) await log("warn", "Email send failed", { status: res.status, body: await res.text() });
    }
  } catch (e) {
    await log("warn", "Email send error", { error: String(e) });
  }
  await db().from("notifications").insert({ type, title, message, link: link ?? null, emailed });
}

/** Avoid sending the same notification type more than once per `hours`. */
export async function notifyOnce(type: string, title: string, message: string, hours = 24, link?: string) {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const { count } = await db().from("notifications").select("id", { count: "exact", head: true }).eq("type", type).eq("title", title).gte("created_at", since);
  if ((count ?? 0) === 0) await notify(type, title, message, link);
}
