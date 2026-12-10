// Small pure helpers for text processing (chunking, keyword queries, citation detection).
// They have no external dependencies, so they are easy to unit test.

/**
 * Split a case file into overlapping chunks of roughly `maxChars`,
 * keeping paragraphs together where possible.
 */
export function chunkText(text: string, maxChars = 900, overlapChars = 150): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!clean) return [];

  // Break into paragraphs; split very long paragraphs into sentences.
  const pieces: string[] = [];
  for (const para of clean.split(/\n\s*\n|\n(?=[A-Z0-9][A-Z0-9 .,&()-]{3,}\n)/)) {
    const p = para.replace(/\n/g, " ").trim();
    if (!p) continue;
    if (p.length <= maxChars) {
      pieces.push(p);
    } else {
      const sentences = p.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [p];
      let buf = "";
      for (const s of sentences) {
        if ((buf + s).length > maxChars && buf) {
          pieces.push(buf.trim());
          buf = "";
        }
        // A single sentence longer than maxChars is hard-split.
        if (s.length > maxChars) {
          for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars).trim());
        } else {
          buf += s;
        }
      }
      if (buf.trim()) pieces.push(buf.trim());
    }
  }

  // Merge small pieces into chunks, carrying a little overlap forward.
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current && (current + "\n" + piece).length > maxChars) {
      chunks.push(current);
      const tail = current.slice(-overlapChars);
      const cut = tail.indexOf(" ");
      current = (cut >= 0 ? tail.slice(cut + 1) : tail) + "\n" + piece;
    } else {
      current = current ? current + "\n" + piece : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const STOP_WORDS = new Set(
  "a an and are as at be by for from has have he her his i in is it its of on or she that the their them they this to was were will with who whom which what when where why how not no do does did can could would should shall may might must my your our you we me us him".split(
    " ",
  ),
);

/**
 * Build a Postgres `websearch_to_tsquery` string that ORs the meaningful words,
 * e.g. "theft at night from a house" → "theft or night or house".
 */
export function keywordQuery(text: string, maxTerms = 8): string {
  const words = (text.toLowerCase().match(/[a-z0-9-]{2,}/g) ?? []).filter(
    (w) => !STOP_WORDS.has(w) && w !== "or",
  );
  return [...new Set(words)].slice(0, maxTerms).join(" or ");
}

export type DetectedCitation = { act: "PPC" | "CrPC" | "QSO"; section_no: string; raw: string };

function normaliseAct(raw: string | undefined, fallback: DetectedCitation["act"]): DetectedCitation["act"] {
  if (!raw) return fallback;
  const r = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (r.startsWith("crpc") || r.includes("criminalprocedure")) return "CrPC";
  if (r.startsWith("qso") || r.includes("qanun") || r.includes("shahadat") || r.includes("evidence")) return "QSO";
  return "PPC";
}

const ACT = String.raw`(PPC|P\.P\.C\.?|Pakistan Penal Code|CrPC|Cr\.P\.C\.?|Code of Criminal Procedure|QSO|Q\.S\.O\.?|Qanun-e-Shahadat(?: Order)?)`;
const SEC = String.raw`(\d{1,3}(?:-[A-Z]{1,2})?)`;

/**
 * Find legal citations in free text, so the Judge agent can verify each one.
 * Handles "section 379 PPC", "s.380", "u/s 457 read with 34", "Article 38 QSO", "406 PPC".
 */
export function detectCitations(text: string): DetectedCitation[] {
  const found = new Map<string, DetectedCitation>();
  const add = (act: DetectedCitation["act"], section_no: string, raw: string) => {
    const key = `${act}:${section_no.toUpperCase()}`;
    if (!found.has(key)) found.set(key, { act, section_no: section_no.toUpperCase(), raw: raw.trim() });
  };

  // "section 379", "s. 380 PPC", "u/s 457", "sections 457 and 380 PPC", "read with 34"
  const sectionRe = new RegExp(
    String.raw`\b(?:sections?|secs?\.?|s\.|u\/s|read with)\s*${SEC}((?:\s*(?:,|and|&|\/|read with)\s*${SEC.replace("(", "(?:")})*)\s*(?:of\s+(?:the\s+)?)?${ACT}?`,
    "gi",
  );
  for (const m of text.matchAll(sectionRe)) {
    const act = normaliseAct(m[3], "PPC");
    add(act, m[1], m[0]);
    for (const extra of (m[2] ?? "").match(/\d{1,3}(?:-[A-Z]{1,2})?/gi) ?? []) add(act, extra, m[0]);
  }

  // "Article 38 QSO", "Art. 40"
  const articleRe = new RegExp(String.raw`\b(?:articles?|arts?\.)\s*${SEC}\s*(?:of\s+(?:the\s+)?)?${ACT}?`, "gi");
  for (const m of text.matchAll(articleRe)) add(normaliseAct(m[2], "QSO"), m[1], m[0]);

  // "379 PPC", "103 CrPC"
  const trailingActRe = new RegExp(String.raw`\b${SEC}\s+${ACT}`, "gi");
  for (const m of text.matchAll(trailingActRe)) add(normaliseAct(m[2], "PPC"), m[1], m[0]);

  // "PPC 379", "CrPC s.103"
  const leadingActRe = new RegExp(String.raw`${ACT}\s*(?:s\.|section)?\s*${SEC}\b`, "gi");
  for (const m of text.matchAll(leadingActRe)) add(normaliseAct(m[1], "PPC"), m[2], m[0]);

  return [...found.values()].slice(0, 6);
}

export function citationLabel(act: string, section: string): string {
  return act === "QSO" ? `QSO Art.${section}` : `${act} s.${section}`;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}
