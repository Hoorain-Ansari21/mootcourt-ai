import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Gavel, Scale, ShieldAlert, ListChecks, Wrench, FileSearch, Trophy } from "lucide-react";
import { getUser } from "@/lib/supabase/server";
import type { CaseRow, TraceItem, TrialRow } from "@/lib/types";
import { sideLabel } from "@/lib/types";
import StartTrial from "@/components/StartTrial";
import RetryBrief from "@/components/RetryBrief";

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");

  const { data } = await supabase.from("cases").select("*").eq("id", id).maybeSingle();
  if (!data) notFound(); // also what another user sees: RLS hides the row
  const kase = data as CaseRow & { brief_trace: TraceItem[] };
  const { data: trials } = await supabase
    .from("trials")
    .select("id, user_side, phase, score, created_at")
    .eq("case_id", id)
    .order("created_at", { ascending: false });
  const b = kase.brief;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard" className="text-sm text-ink-soft hover:text-gold">
          ← Dashboard
        </Link>
        <h1 className="mt-1 text-3xl">{kase.title}</h1>
        <p className="text-ink-soft">Case brief prepared by the Clerk agent</p>
      </div>

      {kase.status !== "ready" || !b ? (
        <div className="rounded-xl border border-ink/10 bg-white p-6">
          <p className="mb-3">
            {kase.status === "failed"
              ? "The clerk could not finish the brief (often a temporary AI rate limit)."
              : "The brief is still being prepared."}
          </p>
          <RetryBrief caseId={kase.id} />
        </div>
      ) : (
        <>
          <StartTrial caseId={kase.id} />

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <Card title="Summary" icon={Scale}>
                <p className="leading-relaxed">{b.summary}</p>
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-ink-soft">Complainant</dt>
                    <dd className="font-medium">{b.complainant}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">Accused</dt>
                    <dd className="font-medium">{b.accused.join(", ")}</dd>
                  </div>
                </dl>
              </Card>

              <Card title="Charges" icon={Gavel}>
                <ul className="space-y-3">
                  {b.charges.map((c, i) => (
                    <li key={i} className="text-sm">
                      <span className="cite-chip mr-2">
                        {c.act} {c.act === "QSO" ? "Art." : "s."}
                        {c.section_no}
                      </span>
                      <span className="font-medium">{c.offence}</span>
                      <p className="mt-1 text-ink-soft">{c.why}</p>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card title="Key facts" icon={ListChecks}>
                <List items={b.key_facts} />
              </Card>

              <div className="grid gap-6 md:grid-cols-2">
                <Card title="Prosecution evidence" accent="maroon">
                  <List items={b.prosecution_evidence} />
                </Card>
                <Card title="Defense points" accent="navy">
                  <List items={b.defense_points} />
                </Card>
              </div>

              <Card title="Weaknesses in the prosecution case" icon={ShieldAlert}>
                <List items={b.weaknesses_in_prosecution} />
              </Card>
            </div>

            <div className="space-y-6">
              {(trials ?? []).length > 0 && (
                <Card title="Your trials on this case" icon={Trophy}>
                  <ul className="space-y-2 text-sm">
                    {(trials as Pick<TrialRow, "id" | "user_side" | "phase" | "score" | "created_at">[]).map((t) => (
                      <li key={t.id}>
                        <Link href={`/trials/${t.id}`} className="flex justify-between hover:text-gold">
                          <span>{sideLabel(t.user_side)}</span>
                          <span className="font-semibold">{t.score != null ? `${t.score}/100` : t.phase}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              {kase.brief_trace?.length > 0 && (
                <Card title="How the clerk built this brief" icon={Wrench}>
                  <ol className="space-y-1.5 text-xs">
                    {kase.brief_trace.map((t, i) => (
                      <li key={i} className="flex gap-2">
                        <span className={`font-mono ${t.ok ? "text-navy" : "text-maroon"}`}>{t.tool}</span>
                        <span className="text-ink-soft">{t.summary}</span>
                      </li>
                    ))}
                  </ol>
                </Card>
              )}

              <Card title="Original case file" icon={FileSearch}>
                <details>
                  <summary className="cursor-pointer text-sm text-gold">Show full text</summary>
                  <pre className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-soft">
                    {kase.raw_text}
                  </pre>
                </details>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  accent,
  children,
}: {
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  accent?: "maroon" | "navy";
  children: React.ReactNode;
}) {
  const border = accent === "maroon" ? "border-t-maroon" : accent === "navy" ? "border-t-navy" : "border-t-gold";
  return (
    <section className={`rounded-xl border border-ink/10 border-t-4 ${border} bg-white p-5`}>
      <h2 className="mb-3 flex items-center gap-2 text-lg">
        {Icon && <Icon className="h-5 w-5 text-gold" />}
        {title}
      </h2>
      {children}
    </section>
  );
}

function List({ items }: { items: string[] }) {
  if (!items?.length) return <p className="text-sm text-ink-soft">—</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}
