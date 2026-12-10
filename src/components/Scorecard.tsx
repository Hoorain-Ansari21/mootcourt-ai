import { Trophy, ThumbsUp, TrendingUp, BookMarked, Gavel } from "lucide-react";
import type { Verdict } from "@/lib/types";

const LABELS: Record<keyof Verdict["scores"], string> = {
  legal_accuracy: "Legal accuracy",
  use_of_evidence: "Use of evidence",
  citation_accuracy: "Citation accuracy",
  persuasiveness: "Persuasiveness",
  courtroom_conduct: "Courtroom conduct",
};

function grade(score: number) {
  if (score >= 85) return "Outstanding advocacy";
  if (score >= 70) return "Strong performance";
  if (score >= 55) return "Competent, with gaps";
  return "Keep practising";
}

export default function Scorecard({ verdict, score }: { verdict: Verdict; score: number }) {
  const outcome =
    verdict.winner === "student" ? "The court ruled in your favour" : verdict.winner === "split" ? "A split decision" : "The court ruled against you";
  return (
    <section className="animate-rise overflow-hidden rounded-2xl border border-gold/60 bg-white">
      <div className="flex flex-wrap items-center gap-6 bg-ink p-6 text-parchment">
        <div className="flex h-24 w-24 shrink-0 flex-col items-center justify-center rounded-full border-4 border-gold">
          <span className="font-serif text-3xl">{score}</span>
          <span className="text-xs text-parchment/70">/ 100</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm text-gold">
            <Trophy className="h-4 w-4" aria-hidden /> {grade(score)}
          </p>
          <h2 className="text-2xl">{outcome}</h2>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-parchment/80">
            <Gavel className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {verdict.verdict}
          </p>
        </div>
      </div>

      <div className="grid gap-6 p-6 md:grid-cols-2">
        <div className="space-y-3">
          {(Object.keys(LABELS) as (keyof Verdict["scores"])[]).map((k) => (
            <div key={k}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{LABELS[k]}</span>
                <span className="font-semibold">{verdict.scores[k]}/10</span>
              </div>
              <div className="h-2 rounded-full bg-ink/10">
                <div className="h-2 rounded-full bg-gold" style={{ width: `${verdict.scores[k] * 10}%` }} />
              </div>
            </div>
          ))}
          <p className="pt-2 text-sm leading-relaxed text-ink-soft">{verdict.reasoning}</p>
        </div>

        <div className="space-y-5 text-sm">
          <Block icon={ThumbsUp} title="What you did well" items={verdict.strengths} />
          <Block icon={TrendingUp} title="How to improve" items={verdict.improvements} />
          {verdict.missed_authorities?.length > 0 && (
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-base">
                <BookMarked className="h-4 w-4 text-gold" aria-hidden /> Authorities you missed
              </h3>
              <ul className="space-y-1.5">
                {verdict.missed_authorities.map((a, i) => (
                  <li key={i}>
                    <span className="cite-chip mr-1">{a.citation}</span> {a.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Block({ icon: Icon, title, items }: { icon: React.ComponentType<{ className?: string }>; title: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-1.5 text-base">
        <Icon className="h-4 w-4 text-gold" /> {title}
      </h3>
      <ul className="list-disc space-y-1 pl-5">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}
