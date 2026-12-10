// Tests the voice-mode text helpers (dictation clean-up, speakable text, sentence streaming).
import { normalizeSpokenLegal, speakable, takeSentences, splitForSpeech, chunkLong } from "../src/lib/speech";
import { detectCitations } from "../src/lib/text";
import { thinkFilter } from "../src/lib/ai/groq";
import { pickVoices } from "../src/hooks/useSpeechOutput";

let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};

// Dictation clean-up
eq("p p c → PPC", normalizeSpokenLegal("my lord under section 379 p p c the theft is not proved"), "My Lord under section 379 PPC the theft is not proved");
eq("c r p c and q s o", normalizeSpokenLegal("recovery violates section 103 c r p c and article 38 q s o"), "recovery violates section 103 CrPC and article 38 QSO");
eq("p.p.c. with dots", normalizeSpokenLegal("charged under 380 P.P.C. as well"), "charged under 380 PPC as well");
eq("kanoon e shahadat", normalizeSpokenLegal("the kanoon e shahadat bars it"), "the Qanun-e-Shahadat bars it");
eq("section 337 a", normalizeSpokenLegal("under section 337 a the hurt"), "under section 337-A the hurt");
eq("leaves normal words alone", normalizeSpokenLegal("The happy cop stopped the car."), "The happy cop stopped the car.");
eq("judge can still detect dictated citations", detectCitations(normalizeSpokenLegal("section 103 c r p c and article 38 q s o")).map((c) => `${c.act}:${c.section_no}`), ["CrPC:103", "QSO:38"]);

// Speakable text
eq("citations read aloud", speakable("Theft is punishable (PPC s.379) and the confession is barred (QSO Art.38)."), "Theft is punishable, section 379 P P C, and the confession is barred, Article 38 Q S O.");
eq("case file paragraph", speakable("See Case file ¶4 and ¶5."), "See case file, paragraph 4 and paragraph 5.");
eq("markdown + objection id stripped", speakable("**Objection** sustained [#3]"), "Objection sustained");
eq("NO_REMARKS never spoken", speakable("NO_REMARKS"), "");
eq("Rs and FIR", speakable("Rs. 18,000 was in the wallet per the FIR."), "rupees 18,000 was in the wallet per the F I R.");

// Streaming sentence splitting
let r = takeSentences("My Lord, the prosecution relies on s. 379 and the IMEI trace. The accused sold the ph");
eq("abbreviation 's.' does not split", r.sentences, ["My Lord, the prosecution relies on s. 379 and the IMEI trace."]);
eq("unfinished text kept", r.rest, " The accused sold the ph");
r = takeSentences("Yes. Counsel, proceed with the argument now. More");
eq("short sentence merged with next", r.sentences, ["Yes. Counsel, proceed with the argument now."]);
eq("splitForSpeech flushes the rest", splitForSpeech("First sentence is long enough here. Second part without a dot"), ["First sentence is long enough here.", "Second part without a dot"]);
eq("long sentence cut at comma", chunkLong("a".repeat(150) + ", " + "b".repeat(150), 220).length, 2);
eq("list lines split", takeSentences("Strengths:\n- Used the record well\n- Cited QSO Art.38\nNext").sentences.length, 3);

// <think> filter across chunk boundaries
const f = thinkFilter();
const out = ["Hel", "lo <thi", "nk>secret</th", "ink> My", " Lord."].map((c) => f.push(c)).join("") + f.flush();
eq("think tags removed across chunks", out, "Hello  My Lord.");

// Voice choice on a Mac with Chrome: three different, natural voices; novelty voices avoided
const mac = ["Albert", "Bad News", "Daniel", "Eddy (English (US))", "Fred", "Karen", "Moira", "Rishi", "Samantha", "Google US English", "Google UK English Female", "Google UK English Male", "Zarvox"]
  .map((name) => ({ name, lang: name === "Rishi" ? "en-IN" : name.includes("UK") || name === "Daniel" ? "en-GB" : "en-US" })) as any;
const picked = pickVoices(mac);
eq("judge / prosecutor / defense voices on a Mac", [picked.judge?.name, picked.prosecution?.name, picked.defense?.name], ["Daniel", "Google UK English Female", "Rishi"]);
eq("enhanced voice preferred when installed", pickVoices([{ name: "Daniel", lang: "en-GB" }, { name: "Daniel (Enhanced)", lang: "en-GB" }] as any).judge?.name, "Daniel (Enhanced)");
const tiny = pickVoices([{ name: "Samantha", lang: "en-US" }, { name: "Alex", lang: "en-US" }] as any);
eq("still works with only two voices", Boolean(tiny.judge && tiny.prosecution && tiny.defense), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
