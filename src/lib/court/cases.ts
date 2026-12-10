import type { SupabaseClient } from "@supabase/supabase-js";
import { embedDocuments, toPgVector } from "../embeddings";
import { chunkText } from "../text";
import { newContext, runAgent } from "../ai/agent";
import { MODELS } from "../ai/groq";
import { TOOLSETS } from "../ai/tools";
import { CLERK_SYSTEM, clerkPrompt } from "../ai/prompts";

export const MAX_CASE_CHARS = 40_000;

/**
 * INGESTION PIPELINE for a user's case file:
 * text → chunks → embeddings → case_chunks (private to the user) → Case Clerk agent writes the brief.
 */
export async function createCase(supabase: SupabaseClient, title: string, rawText: string): Promise<string> {
  const text = rawText.slice(0, MAX_CASE_CHARS);
  const { data: created, error } = await supabase
    .from("cases")
    .insert({ title, raw_text: text, status: "processing" })
    .select("id")
    .single();
  if (error) throw new Error(`Could not create case: ${error.message}`);
  const caseId = created.id as string;

  try {
    const chunks = chunkText(text);
    const vectors = await embedDocuments(chunks);
    const rows = chunks.map((content, i) => ({
      case_id: caseId,
      chunk_index: i,
      content,
      embedding: toPgVector(vectors[i]),
    }));
    const { error: chunkErr } = await supabase.from("case_chunks").insert(rows);
    if (chunkErr) throw new Error(chunkErr.message);
  } catch (err) {
    // Without embeddings the case is unusable, so remove it.
    await supabase.from("cases").delete().eq("id", caseId);
    throw err;
  }

  try {
    await prepareBrief(supabase, caseId, title, text);
  } catch (err) {
    // Keep the case; the user can press "Retry brief" on the case page.
    await supabase.from("cases").update({ status: "failed" }).eq("id", caseId);
    console.error("Clerk failed:", err);
  }
  return caseId;
}

/** Runs the Case Clerk agent, which researches and saves a structured brief. */
export async function prepareBrief(supabase: SupabaseClient, caseId: string, title: string, rawText: string) {
  const ctx = newContext(supabase, caseId);
  await runAgent({
    name: "clerk",
    model: MODELS.main,
    system: CLERK_SYSTEM,
    prompt: clerkPrompt(title, rawText),
    tools: TOOLSETS.clerk,
    ctx,
    maxSteps: 6,
    mustCall: "create_case_brief",
    stopAfter: "create_case_brief",
    maxTokens: 3000,
    temperature: 0.2,
  });
  await supabase.from("cases").update({ brief_trace: ctx.trace }).eq("id", caseId);
  if (!ctx.state.brief) throw new Error("The clerk could not prepare a brief.");
  return ctx.state.brief;
}
