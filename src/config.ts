import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  resendKey: process.env.RESEND_API_KEY ?? "",
  notifyFrom: process.env.NOTIFY_FROM ?? "Lyrics Bot <onboarding@resend.dev>",
  dataDir: process.env.DATA_DIR ?? path.resolve(here, "../data"),
  fontsDir: process.env.FONTS_DIR ?? path.resolve(here, "../fonts"),
  preset: process.env.RENDER_PRESET ?? "medium",
  pollSeconds: Number(process.env.POLL_SECONDS ?? 30),
  dashboardUrl: process.env.DASHBOARD_URL ?? "",
  version: "1.0.0",
};

export const TZ = "Asia/Colombo";
