import { CheckCircle2, AlertTriangle, XCircle, Clock, Info } from "lucide-react";

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: string; actions?: React.ReactNode; eyebrow?: string }) {
  return (
    <div className="rise mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <div className="mb-2 text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">{eyebrow}</div>}
        <h1 className="font-display text-3xl font-bold sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const tones = {
  ok: "bg-ok/15 text-ok",
  warn: "bg-warn/15 text-warn",
  bad: "bg-bad/15 text-bad",
  info: "bg-primary/20 text-[#c4b5ff]",
  muted: "bg-white/[0.06] text-muted",
} as const;

export function Badge({ tone = "muted", children }: { tone?: keyof typeof tones; children: React.ReactNode }) {
  return <span className={`badge ${tones[tone]}`}>{children}</span>;
}

export function LicenseBadge({ status }: { status: "valid" | "expiring" | "expired" }) {
  if (status === "valid") return <Badge tone="ok"><CheckCircle2 size={12} /> Valid</Badge>;
  if (status === "expiring") return <Badge tone="warn"><Clock size={12} /> Expiring</Badge>;
  return <Badge tone="bad"><XCircle size={12} /> Expired</Badge>;
}

const statusTone: Record<string, keyof typeof tones> = {
  queued: "muted", choosing: "info", background: "info", rendering: "info", checking: "info", uploading: "info",
  awaiting_review: "warn", approved: "info", done: "ok", uploaded: "ok", ready: "ok", draft: "muted",
  failed: "bad", rejected: "muted", skipped: "warn", cancelled: "muted", archived: "muted",
  ok: "ok", unknown: "muted", claimed: "bad", blocked: "bad", removed: "bad",
};
export function StatusBadge({ status }: { status: string | null | undefined }) {
  const s = status ?? "unknown";
  const live = ["choosing", "background", "rendering", "checking", "uploading"].includes(s);
  return <Badge tone={statusTone[s] ?? "muted"}>{live && <span className="size-1.5 animate-pulse rounded-full bg-current" />}{s.replace(/_/g, " ")}</Badge>;
}

export function Stat({ label, value, hint, icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="card lift flex flex-col gap-2">
      <div className="flex items-center justify-between text-[11px] font-semibold tracking-[0.16em] text-muted uppercase">{label}<span className="text-primary/80">{icon}</span></div>
      <div className="font-display text-xl font-bold break-words sm:text-2xl">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line bg-white/[0.02] p-10 text-center text-sm text-muted">{children}</div>;
}

export function Callout({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "ok"; children: React.ReactNode }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "info" ? Info : AlertTriangle;
  const cls = { info: "border-primary/30 bg-primary/10 text-[#ddd5ff]", warn: "border-warn/30 bg-warn/[0.08] text-[#ffe3a8]", bad: "border-bad/30 bg-bad/[0.08] text-[#ffc2cc]", ok: "border-ok/30 bg-ok/[0.08] text-[#c4ffe6]" }[tone];
  return <div className={`flex gap-3 rounded-2xl border p-4 text-sm leading-relaxed backdrop-blur ${cls}`}><Icon size={18} className="mt-0.5 shrink-0" /><div className="min-w-0 break-words">{children}</div></div>;
}
