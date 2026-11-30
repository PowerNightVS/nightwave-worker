"use client";
import { useEffect, useState } from "react";

/** Soft light that follows the cursor across the whole app. */
export function Spotlight() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        document.documentElement.style.setProperty("--mx", `${e.clientX}px`);
        document.documentElement.style.setProperty("--my", `${e.clientY}px`);
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => { window.removeEventListener("pointermove", move); cancelAnimationFrame(raf); };
  }, []);
  return <div className="spotlight" aria-hidden />;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Studio clock counting down to the next upload. */
export function Countdown({ to }: { to: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  if (!to) return <span className="font-mono text-muted">--:--:--</span>;
  const left = Math.max(0, new Date(to).getTime() - (now ?? new Date(to).getTime()));
  const h = Math.floor(left / 3600_000), m = Math.floor((left % 3600_000) / 60_000), s = Math.floor((left % 60_000) / 1000);
  return <span className="font-mono tabular-nums" suppressHydrationWarning>{pad(h)}<span className="text-muted">:</span>{pad(m)}<span className="text-muted">:</span>{pad(s)}</span>;
}

/** Animated equalizer bars; pauses when the station is off air. */
export function Equalizer({ on, bars = 28 }: { on: boolean; bars?: number }) {
  return (
    <div className="eq" data-on={on} aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <span key={i} style={{ animationDelay: `${((i * 137) % 100) / 100 - 1}s`, animationDuration: `${0.9 + ((i * 53) % 70) / 100}s` }} />
      ))}
    </div>
  );
}

