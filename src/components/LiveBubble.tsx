"use client";

import { Gavel, Landmark, Shield, CheckCircle2, Loader2, XCircle } from "lucide-react";
import RichText from "./RichText";
import type { AgentRole, Side } from "@/lib/types";
import { opposingSide, sideLabel } from "@/lib/types";

export type LiveTool = { tool: string; status: "start" | "done"; summary?: string; ok?: boolean };
export type LiveState = { role: AgentRole; text: string; tools: LiveTool[] };

const TOOL_LABEL: Record<string, string> = {
  search_law: "Searching the law library",
  get_section: "Reading the provision",
  search_case_file: "Checking the case file",
  check_citation: "Verifying a citation",
  raise_objection: "Raising an objection",
  rule_on_objection: "Ruling on the objection",
  save_verdict: "Recording the verdict and scorecard",
};

/** The message an agent is writing right now: its tool activity, then its words as they stream in. */
export default function LiveBubble({ live, userSide }: { live: LiveState; userSide: Side }) {
  const isJudge = live.role === "judge";
  const side = opposingSide(userSide);
  const Icon = isJudge ? Gavel : side === "prosecution" ? Landmark : Shield;
  const box = isJudge
    ? "border border-gold/60 bg-gold-soft/60"
    : side === "prosecution"
      ? "bg-maroon-soft"
      : "bg-navy-soft";
  const label = isJudge ? "The Court (AI Judge)" : `${sideLabel(side)} (AI)`;
  const color = isJudge ? "text-[#7a5a1f]" : side === "prosecution" ? "text-maroon" : "text-navy";

  return (
    <div className={isJudge ? "" : "flex justify-start"} aria-live="polite">
      <div className={`rounded-xl p-4 ${box} ${isJudge ? "" : "max-w-[88%]"}`}>
        <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${color}`}>
          <Icon className="h-4 w-4" aria-hidden /> {label}
        </p>
        {live.tools.length > 0 && (
          <ul className="mb-2 space-y-1 text-xs text-ink-soft">
            {live.tools.map((t, i) => (
              <li key={i} className="flex items-start gap-1.5">
                {t.status === "start" ? (
                  <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-gold" aria-hidden />
                ) : t.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-700" aria-hidden />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-maroon" aria-hidden />
                )}
                <span>
                  {TOOL_LABEL[t.tool] ?? t.tool}
                  {t.summary ? <span className="text-ink-soft/80"> · {t.summary}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        {live.text ? (
          <div className="after:ml-0.5 after:inline-block after:h-4 after:w-1.5 after:animate-pulse after:bg-ink/40 after:align-middle">
            <RichText text={live.text} />
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-ink-soft">
            <Loader2 className="h-4 w-4 animate-spin text-gold" aria-hidden />
            {live.tools.length ? "Preparing to speak…" : isJudge ? "The judge is considering…" : "Reviewing the record…"}
          </p>
        )}
      </div>
    </div>
  );
}
