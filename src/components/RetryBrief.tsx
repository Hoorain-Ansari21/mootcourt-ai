"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw } from "lucide-react";

export default function RetryBrief({ caseId }: { caseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/cases/${caseId}/brief`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error ?? "Still failing. Try again in a minute.");
    setBusy(false);
    router.refresh();
  }

  return (
    <div>
      <button
        onClick={retry}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-parchment disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
        {busy ? "Clerk is working…" : "Prepare brief again"}
      </button>
      {error && <p className="mt-2 text-sm text-maroon">{error}</p>}
    </div>
  );
}
