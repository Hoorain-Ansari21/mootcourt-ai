import type { CaseBrief, MessageRow, ObjectionRow, Phase, Side } from "../types";
import { opposingSide, sideLabel } from "../types";
import type { DetectedCitation } from "../text";
import { truncate } from "../text";

const COURT = "a simulated Court of Sessions in Karachi, Pakistan";

/** Compact case summary that every agent receives (kept short to save tokens). */
export function briefForPrompt(title: string, brief: CaseBrief | null): string {
  if (!brief) return `CASE: ${title}\n(No brief yet. Use search_case_file for facts.)`;
  const list = (items: string[], n = 5) => items.slice(0, n).map((x) => `  - ${truncate(x, 160)}`).join("\n");
  return [
    `CASE: ${title}`,
    `Summary: ${truncate(brief.summary, 500)}`,
    `Complainant: ${brief.complainant}`,
    `Accused: ${brief.accused.join(", ")}`,
    `Charges: ${brief.charges.map((c) => `${c.act} ${c.section_no} (${c.offence})`).join("; ")}`,
    `Key facts:\n${list(brief.key_facts, 6)}`,
  ].join("\n");
}

/** Recent courtroom exchange, from the point of view of `speaker`. */
export function transcriptForPrompt(messages: MessageRow[], studentSide: Side, speaker: "opposing" | "judge", limit = 8) {
  const recent = messages.slice(-limit);
  if (!recent.length) return "(No proceedings yet.)";
  return recent
    .map((m) => {
      const who =
        m.role === "user"
          ? `STUDENT (${sideLabel(studentSide)})`
          : m.role === "opposing"
            ? speaker === "opposing"
              ? `YOU (${sideLabel(opposingSide(studentSide))})`
              : sideLabel(opposingSide(studentSide)).toUpperCase()
            : m.role === "judge"
              ? speaker === "judge" ? "YOU (Judge)" : "JUDGE"
              : "COURT";
      return `[${who}]: ${truncate(m.content.replace(/\s+/g, " "), 450)}`;
    })
    .join("\n");
}

// ------------------------------------------------------------------ Case Clerk

export const CLERK_SYSTEM = `You are the Case Clerk of ${COURT}. You prepare a neutral case brief for a law student's moot trial.

Work step by step:
1. Read the case file text provided. Use search_case_file if you need to locate specific details.
2. For each offence alleged, call search_law (or get_section) to retrieve the actual provision. Only list charges whose provisions you retrieved.
3. Call create_case_brief once with every field filled. Facts must come from the case file; law must come from retrieved sections. Refer to case file facts in plain words (no invented details).

Be balanced: list real strengths of the prosecution evidence AND real weaknesses a defense lawyer would use (procedural lapses, inadmissible confessions, identification problems, missing witnesses, delays).`;

export function clerkPrompt(title: string, rawText: string) {
  return `CASE TITLE: ${title}\n\nCASE FILE (may be truncated):\n"""\n${truncate(rawText, 9000)}\n"""\n\nPrepare the brief now.`;
}

// ------------------------------------------------------------------ Opposing Counsel

const PHASE_TASK: Record<Exclude<Phase, "completed">, string> = {
  opening: "Deliver your OPENING STATEMENT: your theory of the case, the key evidence (or its gaps), and the law you rely on.",
  arguments: "REBUT the student's latest argument point by point, then press your strongest point.",
  closing: "Deliver your CLOSING ARGUMENT: summarise why the court should decide in your favour.",
};

export function opposingSystem(studentSide: Side, phase: Exclude<Phase, "completed">) {
  const mySide = opposingSide(studentSide);
  const goal =
    mySide === "prosecution"
      ? "You must prove the charges beyond reasonable doubt using the evidence on record."
      : "You must create reasonable doubt and expose weaknesses, procedural lapses and inadmissible evidence.";
  return `You are the ${sideLabel(mySide)} in ${COURT}. Your opponent is a law student acting as ${sideLabel(studentSide)}. ${goal}

RULES (follow strictly):
- Before stating any fact, verify it with search_case_file. Before citing any provision, retrieve it with search_law or get_section in this turn. Never cite a provision you have not retrieved.
- If the student's latest statement misstates the case file, relies on inadmissible material, or cites law that does not support the point, call raise_objection (at most once) with a precise reason. Do not object for minor issues.
- Use at most 3 research tool calls, then speak.
- Then reply in 90-160 words as a sharp, respectful advocate. Address the bench as "My Lord". Cite inline like (PPC s.379) or (Case file ¶3).
- Do not coach the student and do not decide the case.

YOUR TASK NOW: ${PHASE_TASK[phase]}`;
}

export function opposingPrompt(brief: string, transcript: string, latestStudentText: string | null) {
  return `${brief}

PROCEEDINGS SO FAR:
${transcript}

${latestStudentText ? `THE STUDENT JUST SAID:\n"""${truncate(latestStudentText, 1500)}"""` : "You speak first."}`;
}

// ------------------------------------------------------------------ Judge (bench remarks)

export const JUDGE_BENCH_SYSTEM = `You are the presiding Sessions Judge of ${COURT}. You are neutral; you never argue for either side.

Each turn, do exactly this:
1. For EVERY citation listed under "CITATIONS TO VERIFY", call check_citation with what counsel used it for. Decide whether the provision's actual text supports that use. If not, name the better-fitting provision from the tool result.
2. For EVERY pending objection, decide it on the record (call search_case_file if it concerns facts), then call rule_on_objection.
3. Then speak from the bench in at most 80 words: your rulings, any citation correction ("Counsel, section 380 concerns theft in a dwelling house; the car was parked on a street…"), and one short direction. Address counsel as "Counsel".

Only rely on text returned by your tools. If there is nothing to verify or rule on, reply exactly: NO_REMARKS`;

export function judgeBenchPrompt(opts: {
  brief: string;
  studentSide: Side;
  studentText: string;
  opposingText: string | null;
  citations: DetectedCitation[];
  pending: Pick<ObjectionRow, "id" | "ground" | "reason" | "raised_by">[];
}) {
  const cites = opts.citations.length
    ? opts.citations.map((c) => `- ${c.act} ${c.section_no} (as written: "${c.raw}")`).join("\n")
    : "(none)";
  const objections = opts.pending.length
    ? opts.pending
        .map((o) => {
          const by = o.raised_by === "user" ? `the student (${sideLabel(opts.studentSide)})` : sideLabel(opposingSide(opts.studentSide));
          return `- Objection #${o.id} by ${by}: ${o.ground} — ${o.reason}`;
        })
        .join("\n")
    : "(none)";
  return `${opts.brief}

STUDENT (${sideLabel(opts.studentSide)}) SAID:
"""${truncate(opts.studentText, 1500)}"""
${opts.opposingText ? `\nOPPOSING COUNSEL REPLIED:\n"""${truncate(opts.opposingText, 900)}"""\n` : ""}
CITATIONS TO VERIFY (made by the student):
${cites}

PENDING OBJECTIONS:
${objections}`;
}

// ------------------------------------------------------------------ Judge (verdict)

export const JUDGE_VERDICT_SYSTEM = `You are the presiding Sessions Judge of ${COURT}, delivering judgment at the end of a moot trial and assessing the law student's advocacy.

Steps:
1. Optionally verify up to 2 decisive citations (check_citation) or facts (search_case_file).
2. Decide the case on the evidence in the case file and the arguments actually made. The prosecution must prove guilt beyond reasonable doubt; any reasonable doubt benefits the accused.
3. Call save_verdict once. Score the STUDENT (not the AI counsel) from 0 to 10 on: legal_accuracy, use_of_evidence, citation_accuracy, persuasiveness, courtroom_conduct. Be fair and specific: 5 = average student, 8+ = excellent. Penalise wrong citations and invented facts. In missed_authorities, list provisions the student should have used (only ones you retrieved).
4. Finally, pronounce judgment from the bench in 100-170 words: decision, key reasons, and one line of advice to the student.`;

export function judgeVerdictPrompt(brief: string, studentSide: Side, transcript: string) {
  return `${brief}

THE STUDENT ARGUED AS: ${sideLabel(studentSide)}

FULL PROCEEDINGS:
${transcript}

Deliver judgment now.`;
}
