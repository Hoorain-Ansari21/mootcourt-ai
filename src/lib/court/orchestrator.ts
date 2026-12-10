/**
 * COURT ORCHESTRATOR — the trial state machine.
 *
 *   opening ──► arguments (up to MAX_ROUNDS) ──► closing ──► completed (verdict)
 *
 * On every student turn it decides which agents act and in what order:
 *   1. Opposing Counsel agent  (researches, may raise an objection, replies)
 *   2. Judge agent (bench)     (verifies the student's citations, rules on objections)
 *   3. Phase transition        (announced by the court)
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { newContext, runAgent, type AgentContext, type AgentEvent } from "../ai/agent";
import { MODELS } from "../ai/groq";
import { TOOLSETS } from "../ai/tools";
import {
  JUDGE_BENCH_SYSTEM,
  JUDGE_VERDICT_SYSTEM,
  briefForPrompt,
  judgeBenchPrompt,
  judgeVerdictPrompt,
  opposingPrompt,
  opposingSystem,
  transcriptForPrompt,
} from "../ai/prompts";
import { detectCitations } from "../text";
import type { AgentRole, CaseBrief, Emit, MessageRow, ObjectionRow, Phase, Role, Side, Source, TrialRow } from "../types";
import { opposingSide, sideLabel } from "../types";

export const MAX_ROUNDS = 5;

export class CourtError extends Error {}

type Bundle = {
  trial: TrialRow;
  kase: { id: string; title: string; brief: CaseBrief | null };
  messages: MessageRow[];
};

async function loadBundle(supabase: SupabaseClient, trialId: string): Promise<Bundle> {
  const { data: trial, error } = await supabase.from("trials").select("*").eq("id", trialId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!trial) throw new CourtError("Trial not found.");
  const { data: kase } = await supabase.from("cases").select("id, title, brief").eq("id", trial.case_id).single();
  const { data: messages } = await supabase.from("messages").select("*").eq("trial_id", trialId).order("id");
  return { trial: trial as TrialRow, kase: kase as Bundle["kase"], messages: (messages ?? []) as MessageRow[] };
}

/** Keep only the retrieved sources the speaker actually referred to (fallback: first two). */
export function sourcesUsed(text: string, sources: Source[]): Source[] {
  const used = sources.filter((s) => {
    if (s.kind === "case") {
      const n = s.label.match(/¶(\d+)/)?.[1];
      return n ? new RegExp(`¶\\s?${n}(?!\\d)`).test(text) : false;
    }
    const num = s.label.split(/ s\.| Art\./)[1];
    if (!num) return false;
    const escaped = num.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
    return new RegExp(`(?<![\\d-])${escaped}(?![\\d])`, "i").test(text);
  });
  return (used.length ? used : sources.slice(0, 2)).slice(0, 6);
}

async function saveMessage(
  supabase: SupabaseClient,
  trial: TrialRow,
  role: Role,
  content: string,
  phase: Phase,
  ctx?: AgentContext,
): Promise<MessageRow> {
  const { data, error } = await supabase
    .from("messages")
    .insert({
      trial_id: trial.id,
      role,
      phase,
      content,
      sources: ctx ? sourcesUsed(content, ctx.sources) : [],
      tool_trace: ctx?.trace ?? [],
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as MessageRow;
}

async function setTrial(supabase: SupabaseClient, trial: TrialRow, patch: Partial<TrialRow>) {
  const { data, error } = await supabase.from("trials").update(patch).eq("id", trial.id).select("*").single();
  if (error) throw new Error(error.message);
  return data as TrialRow;
}

/**
 * Tracks everything written during one request so it can be undone if an agent fails,
 * and streams each saved message to the browser as it happens.
 */
class TurnLog {
  messages: MessageRow[] = [];
  objectionIds: number[] = [];
  constructor(public emit: Emit = () => {}) {}
  add(message: MessageRow) {
    this.messages.push(message);
    this.emit({ type: "message", message });
  }
  async rollback(supabase: SupabaseClient) {
    if (this.messages.length) await supabase.from("messages").delete().in("id", this.messages.map((m) => m.id));
    if (this.objectionIds.length) await supabase.from("objections").delete().in("id", this.objectionIds);
  }
}

/**
 * Converts an agent's live events into court events for the browser.
 * `hide` holds back a reply that is only a control word (the judge's NO_REMARKS),
 * so it is never shown or spoken.
 */
export function liveFeed(role: AgentRole, emit: Emit, hide?: string): (e: AgentEvent) => void {
  let held = "";
  let open = !hide;
  return (e) => {
    if (e.type === "delta") {
      if (open) return emit({ type: "delta", role, text: e.text });
      held += e.text;
      if (hide!.startsWith(held.trim())) return; // could still turn out to be the control word
      open = true;
      const text = held.replace(new RegExp(hide!, "g"), "");
      held = "";
      if (text.trim()) emit({ type: "delta", role, text });
    } else if (e.type === "reset") {
      held = "";
      open = !hide;
      emit({ type: "reset", role });
    } else if (e.type === "tool_start") {
      emit({ type: "tool", role, tool: e.tool, status: "start" });
    } else {
      emit({ type: "tool", role, tool: e.tool, status: "done", summary: e.summary, ok: e.ok });
    }
  };
}

// ------------------------------------------------------------------ agents

async function opposingSpeaks(
  supabase: SupabaseClient,
  b: Bundle,
  phase: Exclude<Phase, "completed">,
  studentText: string | null,
  log: TurnLog,
) {
  const ctx = newContext(supabase, b.trial.case_id, b.trial.id);
  log.emit({ type: "speaker", role: "opposing" });
  let text: string;
  try {
    text = await runAgent({
      name: "opposing",
      model: MODELS.main,
      system: opposingSystem(b.trial.user_side, phase),
      prompt: opposingPrompt(
        briefForPrompt(b.kase.title, b.kase.brief),
        transcriptForPrompt(b.messages, b.trial.user_side, "opposing"),
        studentText,
      ),
      tools: TOOLSETS.opposing,
      ctx,
      maxSteps: 4,
      maxTokens: 1500,
      onEvent: liveFeed("opposing", log.emit),
    });
  } finally {
    log.objectionIds.push(...ctx.state.objectionsRaised.map((o) => o.id));
  }
  const content = text || "My Lord, I rely on the record as it stands.";
  const message = await saveMessage(supabase, b.trial, "opposing", content, phase, ctx);
  log.add(message);
  b.messages.push(message);

  for (const o of ctx.state.objectionsRaised) {
    const banner = await saveMessage(
      supabase,
      b.trial,
      "system",
      `OBJECTION by the ${sideLabel(opposingSide(b.trial.user_side))} — ${o.ground.replace(/_/g, " ")}: ${o.reason} [#${o.id}]`,
      phase,
    );
    log.add(banner);
    b.messages.push(banner);
  }
  return content;
}

async function judgeRemarks(
  supabase: SupabaseClient,
  b: Bundle,
  phase: Exclude<Phase, "completed">,
  studentText: string,
  opposingText: string | null,
  log: TurnLog,
) {
  const citations = detectCitations(studentText);
  const { data: pendingRows } = await supabase
    .from("objections")
    .select("id, ground, reason, raised_by")
    .eq("trial_id", b.trial.id)
    .is("ruling", null);
  const pending = (pendingRows ?? []) as Pick<ObjectionRow, "id" | "ground" | "reason" | "raised_by">[];

  // Nothing to verify or rule on → the judge stays silent (saves tokens).
  if (!citations.length && !pending.length) return;

  const ctx = newContext(supabase, b.trial.case_id, b.trial.id);
  log.emit({ type: "speaker", role: "judge" });
  const text = await runAgent({
    name: "judge",
    model: MODELS.fast,
    system: JUDGE_BENCH_SYSTEM,
    prompt: judgeBenchPrompt({
      brief: briefForPrompt(b.kase.title, b.kase.brief),
      studentSide: b.trial.user_side,
      studentText,
      opposingText,
      citations,
      pending,
    }),
    tools: TOOLSETS.judgeBench,
    ctx,
    maxSteps: Math.min(3 + citations.length + pending.length, 7),
    maxTokens: 1200,
    temperature: 0.2,
    onEvent: liveFeed("judge", log.emit, "NO_REMARKS"),
  });

  let content = text.replace(/NO_REMARKS/g, "").trim();
  if (!content && ctx.state.rulings.length) {
    content = ctx.state.rulings
      .map((r) => `Objection #${r.objection_id} is ${r.ruling}. ${r.reason}`)
      .join(" ");
  }
  if (!content) {
    log.emit({ type: "reset", role: "judge" });
    return;
  }
  const message = await saveMessage(supabase, b.trial, "judge", content, phase, ctx);
  log.add(message);
  b.messages.push(message);
}

async function announce(supabase: SupabaseClient, b: Bundle, text: string, phase: Phase, log: TurnLog) {
  const message = await saveMessage(supabase, b.trial, "system", text, phase);
  log.add(message);
  b.messages.push(message);
}

async function updateTrial(supabase: SupabaseClient, b: Bundle, patch: Partial<TrialRow>, log: TurnLog) {
  b.trial = await setTrial(supabase, b.trial, patch);
  log.emit({ type: "trial", trial: b.trial });
}

// ------------------------------------------------------------------ public API

export async function startTrial(supabase: SupabaseClient, caseId: string, side: Side) {
  const { data: kase } = await supabase.from("cases").select("id, title, brief, status").eq("id", caseId).maybeSingle();
  if (!kase) throw new CourtError("Case not found.");
  if (kase.status !== "ready") throw new CourtError("The case brief is not ready yet.");

  const { data: trial, error } = await supabase
    .from("trials")
    .insert({ case_id: caseId, user_side: side })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  const b: Bundle = { trial: trial as TrialRow, kase: kase as Bundle["kase"], messages: [] };
  const log = new TurnLog();
  await announce(
    supabase,
    b,
    `Court is in session: ${kase.title}. You appear as ${sideLabel(side)}. ${
      side === "defense" ? "The Prosecution will open." : "Counsel for the Prosecution, please open your case."
    }`,
    "opening",
    log,
  );

  if (side === "defense") {
    try {
      await opposingSpeaks(supabase, b, "opening", null, log);
    } catch (err) {
      // Not fatal: the prosecutor will open after the student's statement instead.
      console.error("Prosecution opening failed:", err);
    }
  }
  return b.trial.id;
}

export async function handleStudentTurn(supabase: SupabaseClient, trialId: string, text: string, emit?: Emit) {
  const b = await loadBundle(supabase, trialId);
  const phase = b.trial.phase;
  if (phase === "completed") throw new CourtError("This trial is over.");
  if (phase === "closing" && b.messages.some((m) => m.role === "user" && m.phase === "closing")) {
    throw new CourtError("You have already delivered your closing argument. Request the verdict.");
  }

  const log = new TurnLog(emit);
  try {
    const userMessage = await saveMessage(supabase, b.trial, "user", text, phase);
    log.add(userMessage);
    b.messages.push(userMessage);

    const opposingOpened = b.messages.some((m) => m.role === "opposing" && m.phase === "opening");
    let opposingText: string | null = null;
    if (phase !== "opening" || !opposingOpened) {
      opposingText = await opposingSpeaks(supabase, b, phase, text, log);
    }
    await judgeRemarks(supabase, b, phase, text, opposingText, log);

    if (phase === "opening") {
      await updateTrial(supabase, b, { phase: "arguments" }, log);
      await announce(
        supabase,
        b,
        "Opening statements are concluded. Counsel may now present arguments. Address the evidence and cite your authorities.",
        "arguments",
        log,
      );
    } else if (phase === "arguments") {
      const round = b.trial.round + 1;
      if (round >= MAX_ROUNDS) {
        await updateTrial(supabase, b, { round, phase: "closing" }, log);
        await announce(supabase, b, "Arguments are concluded. Counsel, deliver your closing argument.", "closing", log);
      } else {
        await updateTrial(supabase, b, { round }, log);
      }
    }
    // In the closing phase the client next calls /verdict, so a rate limit
    // there cannot lose the student's closing argument.
    return { messages: log.messages, trial: b.trial };
  } catch (err) {
    await log.rollback(supabase);
    throw err;
  }
}

/** The student raises an objection against opposing counsel's last statement; the judge rules. */
export async function studentObjects(
  supabase: SupabaseClient,
  trialId: string,
  ground: string,
  reason: string,
  emit?: Emit,
) {
  const b = await loadBundle(supabase, trialId);
  if (b.trial.phase === "completed") throw new CourtError("This trial is over.");
  const lastOpposing = [...b.messages].reverse().find((m) => m.role === "opposing");
  if (!lastOpposing) throw new CourtError("There is no statement from opposing counsel to object to yet.");

  const log = new TurnLog(emit);
  try {
    const { data: obj, error } = await supabase
      .from("objections")
      .insert({ trial_id: trialId, raised_by: "user", ground, reason })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    log.objectionIds.push(obj.id);

    const statement = `OBJECTION, My Lord! (${ground.replace(/_/g, " ")}) ${reason}`;
    const msg = await saveMessage(supabase, b.trial, "user", statement, b.trial.phase);
    log.add(msg);
    b.messages.push(msg);
    await judgeRemarks(supabase, b, b.trial.phase as Exclude<Phase, "completed">, statement, lastOpposing.content, log);
    return { messages: log.messages, trial: b.trial };
  } catch (err) {
    await log.rollback(supabase);
    throw err;
  }
}

export async function advanceToClosing(supabase: SupabaseClient, trialId: string) {
  const b = await loadBundle(supabase, trialId);
  if (b.trial.phase !== "arguments") throw new CourtError("You can only move to closing during arguments.");
  if (b.trial.round < 1) throw new CourtError("Make at least one argument before closing.");
  const log = new TurnLog();
  b.trial = await setTrial(supabase, b.trial, { phase: "closing" });
  await announce(supabase, b, "The court will now hear closing arguments. Counsel, you may proceed.", "closing", log);
  return { messages: log.messages, trial: b.trial };
}

export async function deliverVerdict(supabase: SupabaseClient, trialId: string, emit?: Emit) {
  const b = await loadBundle(supabase, trialId);
  if (b.trial.phase === "completed") return { messages: [], trial: b.trial };
  if (b.trial.phase !== "closing" || !b.messages.some((m) => m.role === "user" && m.phase === "closing")) {
    throw new CourtError("The verdict comes after your closing argument.");
  }

  const log = new TurnLog(emit);
  try {
    // Opposing counsel's closing (once).
    if (!b.messages.some((m) => m.role === "opposing" && m.phase === "closing")) {
      const lastStudent = [...b.messages].reverse().find((m) => m.role === "user")?.content ?? null;
      await opposingSpeaks(supabase, b, "closing", lastStudent, log);
    }

    const ctx = newContext(supabase, b.trial.case_id, b.trial.id);
    log.emit({ type: "speaker", role: "judge" });
    const text = await runAgent({
      name: "judge-verdict",
      model: process.env.GROQ_MODEL_VERDICT || MODELS.main,
      system: JUDGE_VERDICT_SYSTEM,
      prompt: judgeVerdictPrompt(
        briefForPrompt(b.kase.title, b.kase.brief),
        b.trial.user_side,
        transcriptForPrompt(b.messages, b.trial.user_side, "judge", 18),
      ),
      tools: TOOLSETS.judgeVerdict,
      ctx,
      maxSteps: 5,
      mustCall: "save_verdict",
      maxTokens: 2500,
      temperature: 0.2,
      onEvent: liveFeed("judge", log.emit),
    });
    if (!ctx.state.verdict) throw new Error("The judge could not record a verdict. Please try again.");

    const judgment = text || `${ctx.state.verdict.verdict} ${ctx.state.verdict.reasoning}`;
    const message = await saveMessage(supabase, b.trial, "judge", judgment, "completed", ctx);
    log.add(message);
    const { data: trial } = await supabase.from("trials").select("*").eq("id", trialId).single();
    log.emit({ type: "trial", trial: trial as TrialRow });
    return { messages: log.messages, trial: trial as TrialRow };
  } catch (err) {
    await log.rollback(supabase);
    throw err;
  }
}
