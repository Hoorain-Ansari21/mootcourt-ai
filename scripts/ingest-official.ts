/**
 * OPTIONAL: ingest the full OFFICIAL text of an Act into the law library.
 *
 * 1. Download the Act as PDF from https://pakistancode.gov.pk
 *    (e.g. "Pakistan Penal Code (Act XLV of 1860)").
 * 2. Preview what the parser finds:
 *      npm run ingest:official -- --act PPC --file ./data/law/ppc.pdf --dry-run
 * 3. Insert it:
 *      npm run ingest:official -- --act PPC --file ./data/law/ppc.pdf
 *
 * Each section becomes one row (structure-aware chunking), marked source='official'.
 * Official rows replace the study summaries for the same section.
 */
import { readFileSync } from "node:fs";
import { extractText, getDocumentProxy } from "unpdf";
import { embedDocuments, toPgVector } from "../src/lib/embeddings";
import { adminClient, embeddingText } from "./seed-law";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* ignore */
}

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function readText(file: string) {
  const buf = readFileSync(file);
  if (file.toLowerCase().endsWith(".pdf")) {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  }
  return buf.toString("utf8");
}

export type ParsedSection = { section_no: string; title: string; content: string };

/**
 * Finds headings like "379. Punishment for theft.— Whoever commits theft…"
 * and keeps only section numbers that move forward in order, which filters
 * out numbered list items inside a section.
 */
export function parseSections(text: string): ParsedSection[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ");
  const re = /(?:^|\n|\s{2,})(\d{1,3}(?:-[A-Z]{1,2})?)\.\s+([A-Z][^\n.:—]{3,140}?)\s*(?:\.?\s*[—–-]+|\.?:\s*[—–-]*|\.(?=\s))/g;
  type Head = { idx: number; end: number; no: string; num: number; title: string };
  const candidates: Head[] = [...clean.matchAll(re)].map((m) => ({
    idx: m.index!,
    end: m.index! + m[0].length,
    no: m[1],
    num: parseInt(m[1], 10),
    title: m[2].trim(),
  }));

  // Keep the longest chain of headings whose numbers go forward in small steps
  // (e.g. 378 → 379 → 380 → 380-A). Numbered list items inside a section break
  // the chain and are dropped.
  const best = candidates.map(() => 1);
  const prev = candidates.map(() => -1);
  for (let i = 0; i < candidates.length; i++) {
    for (let j = 0; j < i; j++) {
      const step = candidates[i].num - candidates[j].num;
      const ok = step > 0 ? step <= 40 : step === 0 && candidates[i].no !== candidates[j].no;
      if (ok && best[j] + 1 > best[i]) {
        best[i] = best[j] + 1;
        prev[i] = j;
      }
    }
  }
  const heads: Head[] = [];
  let k = best.indexOf(Math.max(0, ...best));
  while (k >= 0) {
    heads.unshift(candidates[k]);
    k = prev[k];
  }
  return heads.map((h, i) => ({
    section_no: h.no,
    title: h.title,
    content: clean
      .slice(h.end, i + 1 < heads.length ? heads[i + 1].idx : undefined)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 6000),
  }));
}

async function main() {
  const act = arg("act");
  const file = arg("file");
  if (!act || !file || !["PPC", "CrPC", "QSO"].includes(act)) {
    throw new Error("Usage: npm run ingest:official -- --act PPC|CrPC|QSO --file path/to/act.pdf [--dry-run]");
  }
  const sections = parseSections(await readText(file)).filter((s) => s.content.length > 20);
  console.log(`Parsed ${sections.length} sections from ${file}`);

  if (process.argv.includes("--dry-run")) {
    for (const s of sections.slice(0, 15)) console.log(`  ${act} ${s.section_no} — ${s.title}: ${s.content.slice(0, 90)}…`);
    console.log("Dry run only. Re-run without --dry-run to insert.");
    return;
  }

  const supabase = adminClient();
  const batch = 50;
  for (let i = 0; i < sections.length; i += batch) {
    const part = sections.slice(i, i + batch);
    const vectors = await embedDocuments(part.map((s) => embeddingText({ act, ...s })));
    const rows = part.map((s, j) => ({
      act,
      section_no: s.section_no,
      title: s.title,
      content: s.content,
      source: "official",
      embedding: toPgVector(vectors[j]),
    }));
    const { error } = await supabase.from("law_sections").upsert(rows, { onConflict: "act,section_no" });
    if (error) throw error;
    console.log(`  inserted ${Math.min(i + batch, sections.length)}/${sections.length}`);
  }
  console.log("✅ Official text ingested.");
}

if (process.argv[1]?.includes("ingest-official")) {
  main().catch((e) => {
    console.error("❌", e.message ?? e);
    process.exit(1);
  });
}
