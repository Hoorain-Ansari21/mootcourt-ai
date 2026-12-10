"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Upload, ClipboardPaste, Loader2, CheckCircle2, Circle } from "lucide-react";

type Sample = { id: string; title: string; blurb: string; charges: string; difficulty: string };

const STEPS = [
  "Reading the case file",
  "Splitting it into passages and embedding them",
  "Clerk agent searching the law library",
  "Clerk agent writing the case brief",
];

export default function NewCaseForm({ samples }: { samples: Sample[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<"upload" | "paste">("upload");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Advance the progress list while the server works (one request does all steps).
  useEffect(() => {
    if (!busy) return;
    const timers = [1500, 5000, 11000].map((ms, i) => setTimeout(() => setStep(i + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, [busy]);

  async function submit(form: FormData) {
    setStep(0);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/cases", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not create the case.");
      router.push(`/cases/${data.caseId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the case.");
      setBusy(false);
    }
  }

  function pickSample(id: string) {
    const fd = new FormData();
    fd.set("mode", "sample");
    fd.set("sampleId", id);
    submit(fd);
  }

  function submitOwn(e: React.FormEvent) {
    e.preventDefault();
    const fd = new FormData();
    fd.set("mode", tab);
    fd.set("title", title);
    if (tab === "upload") {
      if (!file) return setError("Choose a PDF or .txt file first.");
      fd.set("file", file);
    } else {
      fd.set("text", text);
    }
    submit(fd);
  }

  if (busy) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-ink/10 bg-white p-8">
        <h2 className="mb-4 text-xl">Preparing your case…</h2>
        <ol className="space-y-3">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-3 text-sm">
              {i < step ? (
                <CheckCircle2 className="h-5 w-5 text-green-700" aria-hidden />
              ) : i === step ? (
                <Loader2 className="h-5 w-5 animate-spin text-gold" aria-hidden />
              ) : (
                <Circle className="h-5 w-5 text-ink/20" aria-hidden />
              )}
              <span className={i <= step ? "" : "text-ink-soft"}>{s}</span>
            </li>
          ))}
        </ol>
        <p className="mt-5 text-xs text-ink-soft">This usually takes 15–40 seconds.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error && <p className="rounded-lg bg-maroon-soft px-4 py-3 text-sm text-maroon">{error}</p>}

      <section>
        <h2 className="mb-3 text-xl">Practice cases</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {samples.map((s) => (
            <div key={s.id} className="flex flex-col rounded-xl border border-ink/10 bg-white p-5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="rounded-full bg-gold-soft px-2 py-0.5 text-[#7a5a1f]">{s.difficulty}</span>
                <span className="font-medium text-ink-soft">{s.charges}</span>
              </div>
              <h3 className="mb-1 text-lg">{s.title}</h3>
              <p className="mb-4 flex-1 text-sm text-ink-soft">{s.blurb}</p>
              <button
                onClick={() => pickSample(s.id)}
                className="rounded-lg bg-ink py-2 text-sm font-medium text-parchment hover:bg-ink-soft"
              >
                Use this case
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-ink/10 bg-white p-6">
        <h2 className="mb-1 text-xl">Or bring your own case file</h2>
        <p className="mb-4 text-sm text-ink-soft">
          An FIR, witness statements, recovery memos or a moot problem. It stays private to your account.
        </p>
        <div className="mb-4 inline-flex rounded-lg bg-ink/5 p-1 text-sm">
          <button
            onClick={() => setTab("upload")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 ${tab === "upload" ? "bg-white shadow-sm" : ""}`}
          >
            <Upload className="h-4 w-4" aria-hidden /> Upload PDF / TXT
          </button>
          <button
            onClick={() => setTab("paste")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 ${tab === "paste" ? "bg-white shadow-sm" : ""}`}
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden /> Paste text
          </button>
        </div>

        <form onSubmit={submitOwn} className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Case title</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="The State vs. …"
              required={tab === "paste"}
              className="w-full rounded-lg border border-ink/20 px-3 py-2 outline-none focus:border-gold focus:ring-2 focus:ring-gold/30"
            />
          </label>
          {tab === "upload" ? (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ink/20 p-8 text-sm hover:border-gold">
              <FileText className="h-8 w-8 text-gold" aria-hidden />
              <span>{file ? file.name : "Click to choose a PDF or .txt file (max 4 MB)"}</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          ) : (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={10}
              placeholder="Paste the FIR, statements and evidence here…"
              className="w-full rounded-lg border border-ink/20 px-3 py-2 text-sm outline-none focus:border-gold focus:ring-2 focus:ring-gold/30"
            />
          )}
          <button className="rounded-lg bg-gold px-5 py-2.5 font-medium text-ink hover:bg-gold/90">
            Prepare case brief
          </button>
        </form>
      </section>
    </div>
  );
}
