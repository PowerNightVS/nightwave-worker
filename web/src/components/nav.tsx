"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Library, Clapperboard, CalendarClock, Settings, MonitorPlay, Images, KeyRound, ScrollText, Bell, LogOut, Menu, X } from "lucide-react";
import { useState } from "react";

const groups = [
  { title: "Studio", items: [
    { href: "/", label: "Dashboard", icon: LayoutDashboard },
    { href: "/videos", label: "Videos", icon: Clapperboard },
    { href: "/songs", label: "Track library", icon: Library },
    { href: "/backgrounds", label: "Backgrounds", icon: Images },
  ] },
  { title: "Broadcast", items: [
    { href: "/schedule", label: "Schedule", icon: CalendarClock },
    { href: "/channel", label: "Channel", icon: MonitorPlay },
  ] },
  { title: "System", items: [
    { href: "/settings", label: "Settings", icon: Settings },
    { href: "/ai-keys", label: "AI keys", icon: KeyRound },
    { href: "/logs", label: "Logs", icon: ScrollText },
    { href: "/notifications", label: "Notifications", icon: Bell },
  ] },
];

export function Sidebar({ unread, review, channelName, onAir }: { unread: number; review: number; channelName: string; onAir: boolean }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const nav = (
    <nav className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="mb-1.5 px-3 text-[10px] font-semibold tracking-[0.2em] text-muted/70 uppercase">{g.title}</div>
          <div className="flex flex-col gap-0.5">
            {g.items.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? path === "/" : path.startsWith(href);
              const count = href === "/notifications" ? unread : href === "/videos" ? review : 0;
              return (
                <Link key={href} href={href} onClick={() => setOpen(false)}
                  className={`group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition duration-200 ${active ? "bg-white/[0.06] text-ink" : "text-muted hover:bg-white/[0.04] hover:text-ink"}`}>
                  {active && <span className="absolute top-1/2 -left-3 h-5 w-1 -translate-y-1/2 rounded-full bg-gradient-to-b from-primary to-accent shadow-[0_0_12px_rgba(139,108,255,0.9)]" />}
                  <Icon size={17} className={`transition ${active ? "text-primary" : "group-hover:text-ink"}`} />
                  <span className="flex-1">{label}</span>
                  {count > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-black">{count}</span>}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
  const brand = (
    <Link href="/" className="mb-8 flex items-center gap-3 px-1">
      <span className="relative">
        <img src="/nightwave-icon.svg" alt="" className="size-10 rounded-2xl shadow-[0_0_30px_rgba(139,108,255,0.45)]" />
        <span className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-[#0b0b1e] ${onAir ? "bg-[#ff4f74] shadow-[0_0_10px_#ff4f74]" : "bg-muted"}`} />
      </span>
      <span className="leading-tight">
        <span className="font-display block text-[15px] font-bold">NightWave</span>
        <span className="block text-[11px] tracking-wider text-muted uppercase">{onAir ? "On air" : "Off air"} · {channelName || "Studio"}</span>
      </span>
    </Link>
  );
  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-black/20 px-4 py-6 backdrop-blur-xl lg:flex">
        {brand}{nav}
        <form action="/auth/signout" method="post" className="mt-auto">
          <button className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted transition hover:bg-white/[0.04] hover:text-ink"><LogOut size={17} />Sign out</button>
        </form>
      </aside>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-black/40 px-4 py-3 backdrop-blur-xl lg:hidden">
        <div className="flex items-center gap-2.5"><img src="/nightwave-icon.svg" alt="" className="size-7 rounded-lg" /><span className="font-display text-sm font-bold">NightWave</span>
          <span className={`size-2 rounded-full ${onAir ? "bg-[#ff4f74] shadow-[0_0_8px_#ff4f74]" : "bg-muted"}`} /></div>
        <button aria-label="Menu" onClick={() => setOpen(!open)} className="btn-ghost px-2.5 py-1.5">{open ? <X size={18} /> : <Menu size={18} />}</button>
      </div>
      {open && (
        <div className="fixed inset-0 z-20 bg-black/70 pt-16 backdrop-blur-sm lg:hidden" onClick={() => setOpen(false)}>
          <div className="card mx-3 p-4" onClick={(e) => e.stopPropagation()}>
            {nav}
            <form action="/auth/signout" method="post"><button className="mt-4 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted"><LogOut size={17} />Sign out</button></form>
          </div>
        </div>
      )}
    </>
  );
}
