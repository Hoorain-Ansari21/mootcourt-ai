// Pure text helpers for voice mode (no browser APIs here, so they are easy to test).

/**
 * Fixes how speech recognition writes legal terms:
 * "p p c" → "PPC", "c r p c" → "CrPC", "q s o" → "QSO", "kanoon e shahadat" → "Qanun-e-Shahadat", "my lord" → "My Lord".
 */
export function normalizeSpokenLegal(text: string): string {
  return text
    .replace(/\bc\.?\s?r\.?\s?p\.?\s?c\b\.?/gi, "CrPC")
    .replace(/\bcriminal procedure code\b/gi, "CrPC")
    .replace(/\bp\.?\s?p\.?\s?c\b\.?/gi, "PPC")
    .replace(/\bq\.?\s?s\.?\s?o\b\.?/gi, "QSO")
    .replace(/\b[qk]an?o?o?n[\s-]*e[\s-]*shahadat\b/gi, "Qanun-e-Shahadat")
    .replace(/\bf\.\s?i\.\s?r\b\.?|\bf i r\b/gi, "FIR")
    .replace(/\bi\.?\s?m\.?\s?e\.?\s?i\b\.?/gi, "IMEI")
    .replace(/\b(?:my lord|milord|mi lord)\b/gi, "My Lord")
    .replace(/\b(sections?|articles?)\s+(\d+)\s*-?\s*([a-d])\b(?=[\s.,;]|$)/gi, (_, w, n, l) => `${w} ${n}-${l.toUpperCase()}`)
    .replace(/[ \t]+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .trim();
}

const ACT_SPOKEN: Record<string, string> = { PPC: "P P C", CrPC: "C R P C", QSO: "Q S O" };

/** Turns an agent's written text into something a voice reads naturally. */
export function speakable(text: string): string {
  return text
    .replace(/NO_REMARKS/g, "")
    .replace(/\[#\d+\]/g, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/Case file ¶\s?(\d+)/gi, "case file, paragraph $1")
    .replace(/¶\s?(\d+)/g, "paragraph $1")
    .replace(/\b(PPC|CrPC|QSO)\s?s\.\s?(\d+(?:-[A-Z]{1,2})?)/g, (_, act, n) => `section ${n} ${ACT_SPOKEN[act]}`)
    .replace(/\b(PPC|CrPC|QSO)\s?Art\.\s?(\d+)/g, (_, act, n) => `Article ${n} ${ACT_SPOKEN[act]}`)
    .replace(/\bss\.\s?(?=\d)/g, "sections ")
    .replace(/\bs\.\s?(?=\d)/g, "section ")
    .replace(/\bArts?\.\s?(?=\d)/g, "Article ")
    .replace(/\b(PPC|CrPC|QSO)\b/g, (act) => ACT_SPOKEN[act])
    .replace(/\bFIR\b/g, "F I R")
    .replace(/\bIMEI\b/g, "I M E I")
    .replace(/\bCNIC\b/g, "C N I C")
    .replace(/\bu\/s\b/gi, "under section")
    .replace(/\bRs\.?\s?(?=\d)/g, "rupees ")
    .replace(/\be\.g\./gi, "for example")
    .replace(/\bi\.e\./gi, "that is")
    .replace(/\bvs\.?(?=\s)/gi, "versus")
    .replace(/[—–]/g, ", ")
    .replace(/[()[\]]/g, ", ")
    .replace(/\s*,(\s*,)+/g, ",")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/([.;:!?]),/g, "$1")
    .replace(/,([.;:!?])/g, "$1")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// A period after one of these words is not the end of a sentence.
const ABBREVIATION = /^(?:s|ss|art|arts|no|nos|mr|mrs|ms|dr|rs|vs|sr|jr|st|etc|para|sec|e\.g|i\.e|u\/s|[a-z])\.$/i;

/**
 * Takes complete sentences off the front of a streaming buffer, leaving the
 * unfinished part in `rest`. Very short sentences are merged with the next one
 * so the voice does not stutter.
 */
export function takeSentences(buffer: string, minLength = 25): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  const boundary = /[.!?;]+["'”’)\]]*(?=\s)|\n+/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = boundary.exec(buffer))) {
    const end = m.index + m[0].length;
    if (m[0].startsWith(".")) {
      const word = buffer.slice(start, m.index + 1).match(/(\S+)$/)?.[1]?.replace(/^[("'“]+/, "") ?? "";
      if (ABBREVIATION.test(word)) continue;
    }
    const sentence = buffer.slice(start, end).trim();
    if (sentence.length < minLength && !m[0].startsWith("\n")) continue;
    if (sentence) sentences.push(sentence);
    start = end;
  }
  return { sentences, rest: buffer.slice(start) };
}

/** Splits a whole text into speakable pieces of at most ~`max` characters. */
export function splitForSpeech(text: string, max = 220): string[] {
  const { sentences, rest } = takeSentences(text + " ");
  if (rest.trim()) sentences.push(rest.trim());
  return sentences.flatMap((s) => chunkLong(s, max));
}

/** Long sentences are cut at commas (browsers can stall on very long utterances). */
export function chunkLong(sentence: string, max = 220): string[] {
  if (sentence.length <= max) return [sentence];
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(", ", max);
    if (cut < max / 3) cut = rest.lastIndexOf(" ", max);
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}
