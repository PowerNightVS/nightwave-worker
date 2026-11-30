"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/client";
import { Loader2, Lock } from "lucide-react";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(params.get("error") === "not-owner" ? "This account is not allowed to use the dashboard." : "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError("");
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) { setError(error.message); setLoading(false); return; }
    router.replace("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="card rise w-full max-w-sm space-y-5 p-8">
      <div className="mb-4 flex flex-col items-center gap-4 text-center">
        <img src="/nightwave-icon.svg" alt="" className="size-16 rounded-2xl shadow-[0_0_50px_rgba(139,108,255,0.55)]" />
        <div>
          <h1 className="font-display text-xl font-bold"><span className="text-aurora">NightWave Studio</span></h1>
          <p className="mt-1 text-xs tracking-[0.2em] text-muted uppercase">Private broadcast console</p>
        </div>
      </div>
      <div><label className="label" htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div><label className="label" htmlFor="pw">Password</label><input id="pw" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      {error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p>}
      <button className="btn-primary w-full py-2.5" disabled={loading}>{loading ? <Loader2 size={16} className="animate-spin" /> : <Lock size={15} />} Sign in</button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <Suspense><LoginForm /></Suspense>
    </div>
  );
}
