import { z } from "zod";
import { defineTool, type AgentContext } from "./agent";
import { getSection, searchCaseFile, searchLaw, type CaseHit, type LawHit } from "../rag";
import { truncate } from "../text";
import type { CaseBrief, Verdict } from "../types";

const Act = z.enum(["PPC", "CrPC", "QSO"]);

function rememberLaw(ctx: AgentContext, hit: LawHit) {
  if (!ctx.sources.some((s) => s.label === hit.label)) {
    ctx.sources.push({ kind: "law", label: hit.label, title: hit.title, text: hit.content, origin: hit.source });
  }
}
function rememberCase(ctx: AgentContext, hit: CaseHit) {
  if (!ctx.sources.some((s) => s.label === hit.label)) {
    ctx.sources.push({ kind: "case", label: hit.label, text: hit.content });
  }
}

// ---------------------------------------------------------------- research tools

export const searchLawTool = defineTool({
  name: "search_law",
  description:
    "Search the Pakistani law library (PPC, CrPC, Qanun-e-Shahadat) by meaning and keywords. Use it before relying on any legal provision. Returns the most relevant sections with their text.",
  schema: z.object({
    query: z.string().min(3).describe("What the law should cover, e.g. 'theft from a parked car' or 'confession made to police'"),
    act: Act.nullish().describe("Optional: limit to one Act"),
  }),
  async run({ query, act }, ctx) {
    const hits = await searchLaw(ctx.supabase, query, act, 3);
    hits.forEach((h) => rememberLaw(ctx, h));
    return {
      summary: `"${truncate(query, 50)}" → ${hits.map((h) => h.label).join(", ") || "no results"}`,
      result: hits.length
        ? hits.map((h) => ({
            citation: h.label,
            title: h.title,
            text: truncate(h.content, 450),
            relevance: Number(h.similarity.toFixed(2)),
          }))
        : { note: "No authority found in the law library for this query." },
    };
  },
});

export const getSectionTool = defineTool({
  name: "get_section",
  description: "Fetch the exact text of one provision by Act and section/article number, e.g. PPC 379 or QSO 38.",
  schema: z.object({
    act: Act,
    section_no: z.string().describe("Section or article number, e.g. '379' or '337-A'"),
  }),
  async run({ act, section_no }, ctx) {
    const hit = await getSection(ctx.supabase, act, section_no);
    if (!hit) {
      return {
        summary: `${act} ${section_no} → not in library`,
        result: { found: false, note: `${act} ${section_no} is not in the law library. Do not cite it.` },
      };
    }
    rememberLaw(ctx, hit);
    return {
      summary: `${hit.label} → ${truncate(hit.title, 40)}`,
      result: { found: true, citation: hit.label, title: hit.title, text: truncate(hit.content, 1200) },
    };
  },
});

export const searchCaseFileTool = defineTool({
  name: "search_case_file",
  description:
    "Search the uploaded case file (FIR, witness statements, recovery memos, investigation notes). Use it to verify any fact before stating it.",
  schema: z.object({
    query: z.string().min(3).describe("The fact to look for, e.g. 'who witnessed the recovery' or 'time of occurrence'"),
  }),
  async run({ query }, ctx) {
    const hits = await searchCaseFile(ctx.supabase, ctx.caseId, query, 3);
    hits.forEach((h) => rememberCase(ctx, h));
    return {
      summary: `"${truncate(query, 50)}" → ${hits.map((h) => h.label.replace("Case file ", "")).join(", ") || "nothing"}`,
      result: hits.length
        ? hits.map((h) => ({ ref: h.label, text: truncate(h.content, 600) }))
        : { note: "Nothing in the case file matches. Do not assume this fact." },
    };
  },
});

// ---------------------------------------------------------------- judge tools

export const checkCitationTool = defineTool({
  name: "check_citation",
  description:
    "Verify a provision cited by counsel: returns the cited provision's actual text (or that it does not exist) plus the provisions that best match what counsel used it for. Use for EVERY citation you must check.",
  schema: z.object({
    act: Act,
    section_no: z.string(),
    claimed_use: z.string().describe("What counsel used this provision to argue, in a few words"),
  }),
  async run({ act, section_no, claimed_use }, ctx) {
    const [cited, matches] = await Promise.all([
      getSection(ctx.supabase, act, section_no),
      searchLaw(ctx.supabase, claimed_use, null, 3),
    ]);
    if (cited) rememberLaw(ctx, cited);
    const alternatives = matches.filter((m) => !cited || m.label !== cited.label);
    alternatives.slice(0, 2).forEach((m) => rememberLaw(ctx, m));
    return {
      summary: `${act} ${section_no} → ${cited ? "found" : "NOT FOUND"}`,
      result: {
        cited: cited
          ? { found: true, citation: cited.label, title: cited.title, text: truncate(cited.content, 600) }
          : { found: false, note: "This provision is not in the law library." },
        best_matches_for_claimed_use: alternatives.slice(0, 3).map((m) => ({
          citation: m.label,
          title: m.title,
          text: truncate(m.content, 220),
        })),
      },
    };
  },
});

export const raiseObjectionTool = defineTool({
  name: "raise_objection",
  description:
    "Formally object to the student's last statement. Only when it misstates the case file, relies on inadmissible material, or cites law that does not support the point. Maximum one per turn.",
  schema: z.object({
    ground: z.enum([
      "misstates_facts",
      "no_evidence_on_record",
      "wrong_law",
      "inadmissible_evidence",
      "speculation",
      "irrelevant",
    ]),
    reason: z.string().min(10).describe("One sentence citing the case file paragraph or provision"),
  }),
  async run({ ground, reason }, ctx) {
    if (!ctx.trialId) throw new Error("No active trial");
    if (ctx.state.objectionsRaised.length >= 1) throw new Error("Only one objection per turn.");
    const { data, error } = await ctx.supabase
      .from("objections")
      .insert({ trial_id: ctx.trialId, raised_by: "opposing", ground, reason })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    ctx.state.objectionsRaised.push({ id: data.id, ground, reason });
    return { summary: `Objection #${data.id}: ${ground.replace(/_/g, " ")}`, result: { objection_id: data.id, status: "raised" } };
  },
});

export const ruleOnObjectionTool = defineTool({
  name: "rule_on_objection",
  description: "Rule on a pending objection: 'sustained' if it is well-founded on the record or the law, otherwise 'overruled'.",
  schema: z.object({
    objection_id: z.coerce.number().int(),
    ruling: z.enum(["sustained", "overruled"]),
    reason: z.string().min(5).describe("One sentence explaining the ruling"),
  }),
  async run({ objection_id, ruling, reason }, ctx) {
    const { data, error } = await ctx.supabase
      .from("objections")
      .update({ ruling, ruling_reason: reason })
      .eq("id", objection_id)
      .eq("trial_id", ctx.trialId!)
      .is("ruling", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error(`No pending objection with id ${objection_id}.`);
    ctx.state.rulings.push({ objection_id, ruling, reason });
    return { summary: `Objection #${objection_id} ${ruling}`, result: { ok: true } };
  },
});

// ---------------------------------------------------------------- output tools

export const createCaseBriefTool = defineTool({
  name: "create_case_brief",
  description: "Save the structured case brief. Call exactly once, after researching the case file and the law.",
  schema: z.object({
    summary: z.string().describe("3-4 sentence neutral summary of the case"),
    complainant: z.string(),
    accused: z.array(z.string()),
    charges: z.array(
      z.object({
        act: z.string(),
        section_no: z.string(),
        offence: z.string(),
        why: z.string().describe("Which facts make this provision relevant"),
      }),
    ),
    key_facts: z.array(z.string()).describe("Up to 8 decisive facts, each with its case file reference"),
    prosecution_evidence: z.array(z.string()),
    defense_points: z.array(z.string()),
    weaknesses_in_prosecution: z.array(z.string()),
  }),
  async run(brief, ctx) {
    const clean: CaseBrief = {
      ...brief,
      accused: brief.accused.slice(0, 5),
      charges: brief.charges.slice(0, 6),
      key_facts: brief.key_facts.slice(0, 8),
      prosecution_evidence: brief.prosecution_evidence.slice(0, 6),
      defense_points: brief.defense_points.slice(0, 6),
      weaknesses_in_prosecution: brief.weaknesses_in_prosecution.slice(0, 6),
    };
    const { error } = await ctx.supabase.from("cases").update({ brief: clean, status: "ready" }).eq("id", ctx.caseId);
    if (error) throw new Error(error.message);
    ctx.state.brief = clean;
    return { summary: `brief saved (${clean.charges.length} charges, ${clean.key_facts.length} facts)`, result: { ok: true } };
  },
});

const Score = z.number().describe("0 to 10");

export const saveVerdictTool = defineTool({
  name: "save_verdict",
  description: "Record the judgment and the student's advocacy scorecard. Call exactly once.",
  schema: z.object({
    verdict: z.string().describe("The court's decision in one sentence, e.g. 'Accused acquitted of s.379 PPC; benefit of doubt.'"),
    winner: z.enum(["student", "opposing", "split"]).describe("Whose side the decision favours"),
    reasoning: z.string().describe("3-5 sentences of legal reasoning grounded in the record"),
    scores: z.object({
      legal_accuracy: Score,
      use_of_evidence: Score,
      citation_accuracy: Score,
      persuasiveness: Score,
      courtroom_conduct: Score,
    }),
    strengths: z.array(z.string()),
    improvements: z.array(z.string()),
    missed_authorities: z
      .array(z.object({ citation: z.string(), why: z.string() }))
      .describe("Provisions the student should have used"),
  }),
  async run(input, ctx) {
    const clamp = (n: number) => Math.max(0, Math.min(10, Math.round(Number(n) || 0)));
    const scores = Object.fromEntries(
      Object.entries(input.scores).map(([k, v]) => [k, clamp(v)]),
    ) as Verdict["scores"];
    const verdict: Verdict = {
      ...input,
      scores,
      strengths: input.strengths.slice(0, 5),
      improvements: input.improvements.slice(0, 5),
      missed_authorities: input.missed_authorities.slice(0, 4),
    };
    const total = Object.values(scores).reduce((a, b) => a + b, 0);
    const score = Math.round((total / 50) * 100);
    const { error } = await ctx.supabase
      .from("trials")
      .update({ verdict, score, phase: "completed" })
      .eq("id", ctx.trialId!);
    if (error) throw new Error(error.message);
    ctx.state.verdict = verdict;
    ctx.state.score = score;
    return { summary: `verdict recorded, score ${score}/100`, result: { ok: true, score } };
  },
});

/** Which tools each agent may use. */
export const TOOLSETS = {
  clerk: [searchCaseFileTool, searchLawTool, getSectionTool, createCaseBriefTool],
  opposing: [searchLawTool, getSectionTool, searchCaseFileTool, raiseObjectionTool],
  judgeBench: [checkCitationTool, searchCaseFileTool, ruleOnObjectionTool],
  judgeVerdict: [checkCitationTool, searchCaseFileTool, searchLawTool, saveVerdictTool],
};
