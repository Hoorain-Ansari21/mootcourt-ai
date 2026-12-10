import { Fragment, type ReactNode } from "react";

// Highlights legal citations like "PPC s.379", "QSO Art.38", "section 103 CrPC", "Case file ¶3".
const CITE_RE =
  /((?:PPC|CrPC|QSO)\s?(?:s\.|Art\.|section|article)\s?\d{1,3}(?:-[A-Z]{1,2})?|(?:section|article|s\.|Art\.)\s?\d{1,3}(?:-[A-Z]{1,2})?\s(?:PPC|CrPC|QSO)|Case file ¶\s?\d+)/gi;

function withCitations(text: string, keyBase: string): ReactNode[] {
  const parts = text.split(CITE_RE);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      // Keep closing punctuation glued to the chip so "s.379." never wraps the dot alone.
      const punct = parts[i + 1]?.match(/^[.,;:)\]]+/)?.[0] ?? "";
      if (punct) parts[i + 1] = parts[i + 1].slice(punct.length);
      out.push(
        <span key={`${keyBase}-${i}`} className="whitespace-nowrap">
          <span className="cite-chip">{parts[i]}</span>
          {punct}
        </span>,
      );
    } else if (parts[i]) {
      out.push(<Fragment key={`${keyBase}-${i}`}>{parts[i]}</Fragment>);
    }
  }
  return out;
}

function inline(text: string, keyBase: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).flatMap((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={`${keyBase}-b${i}`}>{withCitations(part.slice(2, -2), `${keyBase}-b${i}`)}</strong>
    ) : (
      withCitations(part, `${keyBase}-t${i}`)
    ),
  );
}

/** Minimal, safe formatter for agent text: paragraphs, bullet lists, **bold**, citation chips. */
export default function RichText({ text }: { text: string }) {
  const blocks = text.trim().split(/\n\s*\n/);
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        const isList = lines.length > 0 && lines.every((l) => /^([-*•]|\d+[.)])\s+/.test(l));
        if (isList) {
          return (
            <ul key={bi} className="list-disc space-y-1 pl-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^([-*•]|\d+[.)])\s+/, ""), `${bi}-${li}`)}</li>
              ))}
            </ul>
          );
        }
        return <p key={bi}>{inline(lines.join(" ").replace(/^#+\s*/, ""), `${bi}`)}</p>;
      })}
    </div>
  );
}
