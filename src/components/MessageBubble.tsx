"use client";

import { useState } from "react";
import { Gavel, Hand, Landmark, Shield, User, Wrench, BookMarked, FileText, Volume2 } from "lucide-react";
import RichText from "./RichText";
import type { MessageRow, Side } from "@/lib/types";
import { opposingSide, sideLabel } from "@/lib/types";

function sideStyle(side: Side) {
  return side === "prosecution"
    ? { bg: "bg-maroon-soft", text: "text-maroon", Icon: Landmark }
    : { bg: "bg-navy-soft", text: "text-navy", Icon: Shield };
}

/** Small "listen again" button shown on AI and court messages when voice is available. */
function SpeakButton({ onSpeak, light }: { onSpeak?: () => void; light?: boolean }) {
  if (!onSpeak) return null;
  return (
    <button
      onClick={onSpeak}
      title="Listen"
      aria-label="Read this aloud"
      className={`ml-auto rounded p-1 ${light ? "text-white/80 hover:bg-white/15" : "text-ink-soft hover:bg-ink/10 hover:text-ink"}`}
    >
      <Volume2 className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

export default function MessageBubble({
  m,
  userSide,
  onSpeak,
}: {
  m: MessageRow;
  userSide: Side;
  onSpeak?: () => void;
}) {
  if (m.role === "system") {
    const isObjection = m.content.startsWith("OBJECTION");
    return (
      <div className="animate-rise flex justify-center">
        <div
          className={`flex max-w-[90%] items-start gap-2 rounded-2xl px-4 py-2 text-sm ${
            isObjection ? "bg-maroon text-left font-medium text-white" : "bg-ink/5 text-center text-ink-soft"
          }`}
        >
          {isObjection && <Hand className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          <span>{m.content}</span>
          <SpeakButton onSpeak={onSpeak} light={isObjection} />
        </div>
      </div>
    );
  }

  if (m.role === "judge") {
    return (
      <div className="animate-rise rounded-xl border border-gold/60 bg-gold-soft/60 p-4">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#7a5a1f]">
          <Gavel className="h-4 w-4" aria-hidden /> The Court (AI Judge)
          <SpeakButton onSpeak={onSpeak} />
        </p>
        <RichText text={m.content} />
        <Extras m={m} />
      </div>
    );
  }

  const isUser = m.role === "user";
  const side = isUser ? userSide : opposingSide(userSide);
  const { bg, text, Icon } = sideStyle(side);
  return (
    <div className={`animate-rise flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[88%] rounded-xl p-4 ${bg}`}>
        <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${text}`}>
          {isUser ? <User className="h-4 w-4" aria-hidden /> : <Icon className="h-4 w-4" aria-hidden />}
          {isUser ? `You — ${sideLabel(side)}` : `${sideLabel(side)} (AI)`}
          {!isUser && <SpeakButton onSpeak={onSpeak} />}
        </p>
        <RichText text={m.content} />
        {!isUser && <Extras m={m} />}
      </div>
    </div>
  );
}

/** Citation chips (retrieved sources) and the agent's tool calls. */
function Extras({ m }: { m: MessageRow }) {
  const [open, setOpen] = useState<number | null>(null);
  const sources = m.sources ?? [];
  const trace = m.tool_trace ?? [];
  if (!sources.length && !trace.length) return null;

  return (
    <div className="mt-3 space-y-2 border-t border-ink/10 pt-2">
      {sources.length > 0 && (
        <div>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((s, i) => (
              <button
                key={i}
                onClick={() => setOpen(open === i ? null : i)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
                  open === i ? "border-gold bg-white" : "border-ink/15 bg-white/70 hover:border-gold"
                }`}
              >
                {s.kind === "law" ? <BookMarked className="h-3 w-3 text-gold" /> : <FileText className="h-3 w-3 text-navy" />}
                {s.label}
              </button>
            ))}
          </div>
          {open !== null && sources[open] && (
            <div className="mt-2 rounded-lg bg-white p-3 text-xs leading-relaxed text-ink-soft">
              {sources[open].title && <p className="mb-1 font-semibold text-ink">{sources[open].title}</p>}
              {sources[open].text}
              {sources[open].origin === "study-summary" && (
                <p className="mt-1 italic">Study summary. Verify against the official text.</p>
              )}
            </div>
          )}
        </div>
      )}
      {trace.length > 0 && (
        <details className="text-xs text-ink-soft">
          <summary className="flex cursor-pointer items-center gap-1 hover:text-ink">
            <Wrench className="h-3 w-3" aria-hidden /> Agent used {trace.length} tool call{trace.length > 1 ? "s" : ""}
          </summary>
          <ol className="mt-1.5 space-y-1 pl-4">
            {trace.map((t, i) => (
              <li key={i}>
                <span className={`font-mono ${t.ok ? "text-navy" : "text-maroon"}`}>{t.tool}</span> — {t.summary}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
