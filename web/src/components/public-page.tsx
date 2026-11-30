import Link from "next/link";

/** Shared shell for the public pages Google asks for (homepage, privacy, terms). */
export function PublicPage({ title, updated, children }: { title: string; updated?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <header className="mb-10 flex items-center justify-between">
          <Link href="/about" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <img src="/nightwave-icon.svg" alt="" className="size-8 rounded-lg" /> NightWave Studio
          </Link>
          <nav className="flex gap-4 text-sm text-muted">
            <Link href="/privacy" className="hover:text-ink">Privacy</Link>
            <Link href="/terms" className="hover:text-ink">Terms</Link>
          </nav>
        </header>
        <h1 className="font-display text-3xl font-bold sm:text-4xl"><span className="text-aurora">{title}</span></h1>
        {updated && <p className="mt-2 text-sm text-muted">Last updated {updated}</p>}
        <div className="mt-8 space-y-5 text-[15px] leading-7 text-ink/90 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
          {children}
        </div>
        <footer className="mt-14 border-t border-line pt-6 text-xs text-muted">© 2026 NightWave · Original music, made every day.</footer>
      </div>
    </div>
  );
}
