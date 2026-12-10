// Retrieval (the "R" in RAG). All queries run as the logged-in user,
// so Row Level Security limits case-file search to the user's own cases.
import type { SupabaseClient } from "@supabase/supabase-js";
import { embedQuery, toPgVector } from "./embeddings";
import { citationLabel, keywordQuery } from "./text";

export type LawHit = {
  act: string;
  section_no: string;
  title: string;
  content: string;
  source: string;
  similarity: number;
  label: string;
};

export type CaseHit = { chunk_index: number; content: string; similarity: number; label: string };

/** Hybrid search over the law library: meaning (vectors) + exact words (full-text). */
export async function searchLaw(
  supabase: SupabaseClient,
  query: string,
  act?: string | null,
  count = 3,
): Promise<LawHit[]> {
  const embedding = await embedQuery(query);
  const { data, error } = await supabase.rpc("match_law_sections", {
    query_embedding: toPgVector(embedding),
    query_text: keywordQuery(query),
    match_count: count,
    act_filter: act ?? null,
  });
  if (error) throw new Error(`Law search failed: ${error.message}`);
  return (data ?? []).map((r: Omit<LawHit, "label">) => ({
    ...r,
    similarity: Number(r.similarity) || 0,
    label: citationLabel(r.act, r.section_no),
  }));
}

/** Exact lookup by act + section number (e.g. PPC 379). */
export async function getSection(
  supabase: SupabaseClient,
  act: string,
  sectionNo: string,
): Promise<LawHit | null> {
  const { data, error } = await supabase
    .from("law_sections")
    .select("act, section_no, title, content, source")
    .eq("act", act)
    .ilike("section_no", sectionNo.trim())
    .maybeSingle();
  if (error) throw new Error(`Section lookup failed: ${error.message}`);
  if (!data) return null;
  return { ...data, similarity: 1, label: citationLabel(data.act, data.section_no) };
}

/** Hybrid search inside one case file. */
export async function searchCaseFile(
  supabase: SupabaseClient,
  caseId: string,
  query: string,
  count = 3,
): Promise<CaseHit[]> {
  const embedding = await embedQuery(query);
  const { data, error } = await supabase.rpc("match_case_chunks", {
    query_embedding: toPgVector(embedding),
    query_text: keywordQuery(query),
    p_case_id: caseId,
    match_count: count,
  });
  if (error) throw new Error(`Case file search failed: ${error.message}`);
  return (data ?? []).map((r: Omit<CaseHit, "label">) => ({
    ...r,
    similarity: Number(r.similarity) || 0,
    label: `Case file ¶${r.chunk_index + 1}`,
  }));
}
