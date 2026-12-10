/**
 * Seeds the shared law library (law_sections table) with the study summaries
 * in data/law/seed-sections.json, embedding each section for vector search.
 *
 * Run:  npm run seed:law
 * Needs: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY),
 *        GEMINI_API_KEY (or JINA_API_KEY with EMBEDDING_PROVIDER=jina) in .env.local
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { embedDocuments, toPgVector } from "../src/lib/embeddings";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* env may already be set in the shell */
}

type SeedSection = { act: string; section_no: string; title: string; content: string };

export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (service role) in .env.local");
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/** The text we embed: act + section + title + body gives the best retrieval. */
export function embeddingText(s: SeedSection) {
  const label = s.act === "QSO" ? `Article ${s.section_no}` : `Section ${s.section_no}`;
  return `${s.act} ${label}: ${s.title}. ${s.content}`;
}

async function main() {
  const file = join(process.cwd(), "data/law/seed-sections.json");
  const { sections } = JSON.parse(readFileSync(file, "utf8")) as { sections: SeedSection[] };
  const supabase = adminClient();

  // Never overwrite official statutory text with a summary.
  const { data: existing, error: exErr } = await supabase
    .from("law_sections")
    .select("act, section_no")
    .eq("source", "official");
  if (exErr) throw exErr;
  const official = new Set((existing ?? []).map((r) => `${r.act}:${r.section_no}`));
  const todo = sections.filter((s) => !official.has(`${s.act}:${s.section_no}`));

  console.log(`Embedding ${todo.length} sections (${sections.length - todo.length} skipped: official text present)…`);
  const vectors = await embedDocuments(todo.map(embeddingText));

  const rows = todo.map((s, i) => ({
    act: s.act,
    section_no: s.section_no,
    title: s.title,
    content: s.content,
    source: "study-summary",
    embedding: toPgVector(vectors[i]),
  }));

  const { error } = await supabase.from("law_sections").upsert(rows, { onConflict: "act,section_no" });
  if (error) throw error;
  console.log(`✅ Law library ready: ${rows.length} sections upserted.`);
}

if (process.argv[1]?.includes("seed-law")) {
  main().catch((e) => {
    console.error("❌", e.message ?? e);
    process.exit(1);
  });
}
