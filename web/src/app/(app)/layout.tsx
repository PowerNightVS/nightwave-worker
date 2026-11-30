import { requireOwner } from "@/lib/auth";
import { Sidebar } from "@/components/nav";
import { Spotlight } from "@/components/fx";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase } = await requireOwner();
  const [{ count: unread }, { count: review }, { data: s }] = await Promise.all([
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("read", false),
    supabase.from("videos").select("id", { count: "exact", head: true }).eq("status", "awaiting_review"),
    supabase.from("settings").select("channel_name, system_running").eq("id", 1).single(),
  ]);
  return (
    <div className="lg:flex">
      <Spotlight />
      <Sidebar unread={unread ?? 0} review={review ?? 0} channelName={s?.channel_name ?? ""} onAir={!!s?.system_running} />
      <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">{children}</main>
    </div>
  );
}
