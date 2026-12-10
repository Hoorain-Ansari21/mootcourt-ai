"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Shield, Landmark, Loader2 } from "lucide-react";
import type { Side } from "@/lib/types";

export default function StartTrial({ caseId }: { caseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Side | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(side: Side) {
    setBusy(side);
    setError(null);
    try {
      const res = await fetch("/api/trials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId, side }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not start the trial.");
      router.push(`/trials/${data.trialId}?new=1`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the trial.");
      setBusy(null);
    }
  }

  return (
    <section className="rounded-2xl bg-ink p-6 text-parchment">
      <h2 className="mb-1 text-xl">Take the case to trial</h2>
      <p className="mb-4 text-sm text-parchment/70">
        Choose your side. The AI argues the other side, and the AI judge presides.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          onClick={() => start("defense")}
          disabled={busy !== null}
          className="flex items-center gap-3 rounded-xl bg-navy p-4 text-left hover:bg-navy/90 disabled:opacity-60"
        >
          {busy === "defense" ? <Loader2 className="h-6 w-6 animate-spin" /> : <Shield className="h-6 w-6" />}
          <span>
            <span className="block font-serif text-lg">Argue for the Defense</span>
            <span className="text-sm text-parchment/70">The AI Prosecutor opens first</span>
          </span>
        </button>
        <button
          onClick={() => start("prosecution")}
          disabled={busy !== null}
          className="flex items-center gap-3 rounded-xl bg-maroon p-4 text-left hover:bg-maroon/90 disabled:opacity-60"
        >
          {busy === "prosecution" ? <Loader2 className="h-6 w-6 animate-spin" /> : <Landmark className="h-6 w-6" />}
          <span>
            <span className="block font-serif text-lg">Argue for the Prosecution</span>
            <span className="text-sm text-parchment/70">You open the case for the State</span>
          </span>
        </button>
      </div>
      {busy === "defense" && <p className="mt-3 text-sm text-gold">The Prosecutor is preparing the opening statement…</p>}
      {error && <p className="mt-3 rounded-lg bg-maroon-soft px-3 py-2 text-sm text-maroon">{error}</p>}
    </section>
  );
}
