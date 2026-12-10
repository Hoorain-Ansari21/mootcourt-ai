import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, FileText, Trophy, Gavel, ChevronRight } from "lucide-react";
import { getUser } from "@/lib/supabase/server";
import type { CaseRow, TrialRow } from "@/lib/types";
import { sideLabel } from "@/lib/types";

const PHASE_LABEL: Record<string, string> = {
  opening: "Opening",
  arguments: "Arguments",
  closing: "Closing",
  completed: "Judgment delivered",
};

export default async function Dashboard() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");

  // RLS guarantees these queries only return this user's rows.
  const [{ data: cases }, { data: trials }] = await Promise.all([
    supabase.from("cases").select("id, title, status, brief, created_at").order("created_at", { ascending: false }),
    supabase
      .from("trials")
      .select("id, case_id, user_side, phase, round, score, created_at")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const caseList = (cases ?? []) as Pick<CaseRow, "id" | "title" | "status" | "brief" | "created_at">[];
  const trialList = (trials ?? []) as Omit<TrialRow, "verdict" | "user_id">[];
  const titleOf = new Map(caseList.map((c) => [c.id, c.title]));
  const scored = trialList.filter((t) => t.score != null).map((t) => t.score as number);
  const avg = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;
  const best = scored.length ? Math.max(...scored) : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">Your chambers</h1>
          <p className="text-ink-soft">Cases you have prepared and trials you have argued.</p>
        </div>
        <Link
          href="/cases/new"
          className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 font-medium text-parchment hover:bg-ink-soft"
        >
          <Plus className="h-4 w-4" aria-hidden /> New case
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Cases" value={caseList.length} />
        <Stat label="Trials argued" value={trialList.length} />
        <Stat label="Average score" value={avg != null ? `${avg}/100` : "—"} />
        <Stat label="Best score" value={best != null ? `${best}/100` : "—"} />
      </div>

      <section>
        <h2 className="mb-3 text-xl">Case files</h2>
        {caseList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-ink/20 bg-white p-8 text-center">
            <FileText className="mx-auto mb-2 h-8 w-8 text-gold" aria-hidden />
            <p className="mb-3 text-ink-soft">No cases yet. Start with a sample case or upload your own.</p>
            <Link href="/cases/new" className="font-medium text-gold hover:underline">
              Add your first case →
            </Link>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {caseList.map((c) => (
              <Link
                key={c.id}
                href={`/cases/${c.id}`}
                className="group flex items-center justify-between rounded-xl border border-ink/10 bg-white p-4 hover:border-gold"
              >
                <div className="min-w-0">
                  <p className="truncate font-serif text-lg">{c.title}</p>
                  <p className="text-sm text-ink-soft">
                    {c.brief?.charges?.map((ch) => `${ch.act} ${ch.section_no}`).join(", ") || "—"} ·{" "}
                    <StatusText status={c.status} />
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-ink/30 group-hover:text-gold" aria-hidden />
              </Link>
            ))}
          </div>
        )}
      </section>

      {trialList.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl">Recent trials</h2>
          <div className="overflow-hidden rounded-xl border border-ink/10 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-ink/5 text-left text-ink-soft">
                <tr>
                  <th className="px-4 py-2 font-medium">Case</th>
                  <th className="px-4 py-2 font-medium">Your side</th>
                  <th className="hidden px-4 py-2 font-medium sm:table-cell">Stage</th>
                  <th className="px-4 py-2 font-medium">Score</th>
                </tr>
              </thead>
              <tbody>
                {trialList.map((t) => (
                  <tr key={t.id} className="border-t border-ink/5 hover:bg-gold-soft/40">
                    <td className="px-4 py-2.5">
                      <Link href={`/trials/${t.id}`} className="font-medium hover:text-gold">
                        {titleOf.get(t.case_id) ?? "Case"}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">{sideLabel(t.user_side)}</td>
                    <td className="hidden px-4 py-2.5 sm:table-cell">
                      {t.phase === "completed" ? (
                        <span className="inline-flex items-center gap-1">
                          <Gavel className="h-3.5 w-3.5 text-gold" aria-hidden /> {PHASE_LABEL[t.phase]}
                        </span>
                      ) : (
                        PHASE_LABEL[t.phase]
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {t.score != null ? (
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <Trophy className="h-3.5 w-3.5 text-gold" aria-hidden /> {t.score}
                        </span>
                      ) : (
                        <Link href={`/trials/${t.id}`} className="text-gold hover:underline">
                          Continue
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-white p-4">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="font-serif text-2xl">{value}</p>
    </div>
  );
}

function StatusText({ status }: { status: string }) {
  if (status === "ready") return <span className="text-green-700">brief ready</span>;
  if (status === "failed") return <span className="text-maroon">brief failed</span>;
  return <span className="text-gold">preparing…</span>;
}
