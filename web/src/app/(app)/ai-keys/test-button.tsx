"use client";
import { useState } from "react";
import { Loader2, Zap } from "lucide-react";
import { testAiKey } from "@/app/actions";

export function TestButton({ provider }: { provider: string }) {
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" disabled={busy} onClick={async () => { setBusy(true); setRes(await testAiKey(provider)); setBusy(false); }}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />} Test
      </button>
      {res && <span className={`si text-xs ${res.ok ? "text-ok" : "text-bad"}`}>{res.message}</span>}
    </div>
  );
}
