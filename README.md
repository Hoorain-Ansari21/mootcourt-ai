# ⚖️ MootCourt AI

**Law students practise arguing Pakistani criminal cases against an AI prosecutor and an AI judge, and every argument is checked against the actual law.**

> DSTP Sindh · Agentic AI + RAG SaaS · Final Project
>
> 🔗 **Live app:** `mootcourt-ai-for-law-students.vercel.app`
> 🔗 **Linkedin post:** `https://www.linkedin.com/posts/hoorain-ansari-017ab920a_legaltech-agenticai-rag-activity-7537588271594299393-o7nJ?utm_source=share&utm_medium=member_desktop&rcm=ACoAADUzT9MBmcjxruS735g_DmQ_wetC3YpQEdI`

---

## 1. The problem

| | |
|---|---|
| **User** | Law students (LLB) in Pakistan preparing for moot courts, exams and practice |
| **Pain** | Moot practice needs a judge and an opposing counsel, and teachers rarely have time. Students also often cite the wrong section or rely on inadmissible evidence (for example a confession to police), and nobody catches it until the real moot. |
| **Solution** | Upload a case file (or pick a sample), choose a side, and argue a full trial: opening, arguments, objections, closing and judgment. The AI opposing counsel fights back using the case file and the law. The AI judge verifies every section you cite and scores your advocacy out of 100. |

## 2. Features

- 🔐 **Sign up / login**, with each user's cases and trials private to them (Postgres Row Level Security)
- 📄 **Upload your own case file** (PDF / TXT / pasted text), or use 3 built-in practice cases
- 🗂️ **Case Clerk agent** reads the file, researches the law and writes a structured **case brief**
- ⚔️ **Opposing Counsel agent** researches facts and law, rebuts you, and **raises objections**
- 🧑‍⚖️ **Judge agent** **checks every citation** you make, rules on objections (yours and the AI's) and delivers a **judgment + scorecard**
- 📚 **RAG over Pakistani law**: PPC, CrPC and Qanun-e-Shahadat (one row per section), using **hybrid search** (vectors + keywords, merged with Reciprocal Rank Fusion)
- 🔎 Every AI message shows its **sources** (click to read the retrieved text) and the **tools the agent called**
- 📈 Dashboard with trial history, average and best score
- 🎙️ **Voice mode (speech-to-speech, streaming):** argue out loud; the AI counsel and judge **answer out loud while they are still thinking**, each with a different voice. Hands-free mode listens, submits when you pause, and listens again after the court speaks
- ⚡ **Live streaming:** you watch each agent search the case file and the law, then its words appear as they are generated
- 📱 Installable on phones as an app (web app manifest)

## 3. Architecture

```mermaid
flowchart TB
  UI["Next.js web app<br/>(login, case brief, courtroom)"] -->|API routes| ORCH["Court orchestrator<br/>(trial state machine)"]
  ORCH --> CLERK["Case Clerk agent"]
  ORCH --> OPP["Opposing Counsel agent"]
  ORCH --> JUDGE["Judge agent"]
  CLERK & OPP & JUDGE -->|function calling| TOOLS["Tools<br/>search_law · get_section · search_case_file<br/>check_citation · raise_objection · rule_on_objection<br/>create_case_brief · save_verdict"]
  CLERK & OPP & JUDGE -.->|LLM| GROQ["Groq<br/>gpt-oss-120b / gpt-oss-20b"]
  TOOLS -->|hybrid search| LAW[("law_sections<br/>shared, pgvector")]
  TOOLS -->|hybrid search, RLS| CASE[("case_chunks<br/>private per user")]
  TOOLS -->|write, RLS| REC[("cases · trials · messages · objections")]
  TOOLS -.->|embed query| EMB["Gemini embeddings (768-d)"]
  subgraph Supabase
    LAW
    CASE
    REC
  end
```

### What happens on one turn

```mermaid
sequenceDiagram
  participant S as Student
  participant O as Orchestrator
  participant P as Opposing Counsel agent
  participant J as Judge agent
  S->>O: "My client is charged under section 380 PPC…"
  O->>P: brief + transcript + student's words
  P->>P: search_case_file("recovery witnesses")
  P->>P: get_section(PPC, 379)
  P->>P: raise_objection(wrong_law, …)
  P-->>O: rebuttal with citations
  O->>O: detect citations in student text → [PPC 380]
  O->>J: citations to verify + pending objections
  J->>J: check_citation(PPC, 380, "theft from a car")
  J->>J: rule_on_objection(#3, sustained)
  J-->>O: "Counsel, s.380 concerns dwelling houses…"
  O-->>S: new messages (+ phase change if due)
```

### The agent loop (`src/lib/ai/agent.ts`)

1. Send the system prompt, the task and the **tool list** to the LLM.
2. If the LLM asks for tools, validate the arguments (zod), **run the tools**, and append the results.
3. Repeat until the LLM answers in plain text (or `maxSteps` is reached).
4. `mustCall` forces an agent to finish by calling a tool (e.g. the Clerk must call `create_case_brief`, the Judge must call `save_verdict`).

The loop handles Groq rate limits (waits on `retry-after`), malformed tool calls (`tool_use_failed`), and invalid arguments (the error goes back to the model so it can fix itself).

### RAG design (`supabase/schema.sql`, `src/lib/rag.ts`)

| Decision | Why |
|---|---|
| **One chunk per legal section** with `act`, `section_no`, `title` metadata | "Structure-aware chunking": a section is the natural unit a lawyer cites; enables exact lookup (`get_section`) |
| **Case files** split into ~900-character overlapping chunks by paragraph | Keeps FIR / statements / memos coherent; overlap prevents facts being cut in half |
| **Hybrid search** = pgvector cosine + Postgres full-text, merged with **Reciprocal Rank Fusion** | Vectors catch meaning ("phone taken from a car" → theft); keywords catch exact terms (names, "IMEI", "section 103") |
| `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` embeddings, 768 dimensions, normalised | Better retrieval quality and smaller index |
| Agents must retrieve before citing; tools say "No authority found" when nothing matches | Answers come from retrieved data, not the model's memory |
| UI shows the exact retrieved text behind every citation | Grounding is visible and checkable |

### Multi-tenancy & security

- Every user table has `user_id default auth.uid()` and an RLS policy `user_id = auth.uid()`.
- The server talks to the database **as the logged-in user** (their session cookie), so even a bug in server code cannot return someone else's cases. The search functions are `SECURITY INVOKER`, so RLS also applies inside vector search.
- The law library is **read-only** for users. Only the seed script (with the secret key, run on your computer) can write it.
- Tested: user B sees 0 of user A's cases, trials, messages and chunks, even through vector search.

### Voice mode: speech-to-speech with streaming (all free)

```mermaid
flowchart LR
  MIC["🎙️ You speak"] -->|"Live: browser speech recognition<br/>(words appear as you talk)"| BOX["Argument text<br/>('c r p c' → CrPC)"]
  MIC -->|"Whisper: record → /api/transcribe<br/>(Groq Whisper, free tier)"| BOX
  BOX -->|"pause (hands-free) or Submit"| API["/api/trials/:id/turn<br/>streams NDJSON events"]
  API -->|"tool activity + words as Groq generates them"| UI["Courtroom<br/>(live bubble)"]
  UI -->|"each finished sentence"| TTS["🔊 Browser voices<br/>judge · prosecutor · defense"]
  TTS -->|"court finished speaking"| MIC
```

| Part | How | Cost |
|---|---|---|
| Speech → text (live) | Browser Web Speech API with interim results, so words appear while you talk (Chrome, Edge, Safari) | Free |
| Speech → text (accurate) | Records your turn and sends it to **Groq Whisper** (`whisper-large-v3-turbo`) with a legal-vocabulary prompt; works in every browser incl. Firefox | Free tier: 20 requests/min, 2,000/day |
| Agent → browser | Groq **token streaming** → orchestrator events → **NDJSON** HTTP stream (`src/lib/api.ts → streamCourt`) | Free |
| Text → speech | Browser `speechSynthesis`; each sentence is spoken as soon as it is complete, so the voice starts before the agent finishes | Free |

Details that make it robust: legal terms are cleaned after dictation (`p p c` → `PPC`, `kanoon e shahadat` → `Qanun-e-Shahadat`) so the judge can still verify spoken citations; text is made speakable (`PPC s.379` → "section 379 P P C", `¶4` → "paragraph 4"); the judge's internal `NO_REMARKS` is never streamed or spoken; the microphone is off while the court speaks (no echo), and pressing **Speak** interrupts the court; recognition restarts automatically after browser timeouts; a watchdog prevents the voice queue from getting stuck; if anything fails mid-turn, the server rolls back and your words are put back in the box.

## 4. How it maps to the marking scheme

| Criterion | Where |
|---|---|
| Problem & usefulness (20) | Real gap in Pakistani legal education; built around PPC / CrPC / QSO and Karachi case files |
| Agent design & tool use (25) | 3 agents (Clerk, Opposing Counsel, Judge) + orchestrator; 8 tools incl. **actions** (raise/rule objections, save brief, save verdict); multi-step autonomous loops; tool calls visible in the UI |
| RAG quality (25) | Own knowledge base (law library + user PDFs), embeddings, pgvector, hybrid search with RRF, section-level chunking, citation verification, sources shown |
| SaaS completeness (20) | Supabase Auth, RLS multi-tenancy, dashboard, deployed on Vercel |
| Demo & docs (10) | This README, diagrams, setup steps, demo script below |
| Bonus | Multi-agent; streaming speech-to-speech voice mode; installable mobile web app |

## 5. Tech stack

Next.js 16 (App Router, TypeScript, Tailwind) · Supabase (Auth, Postgres, pgvector, RLS) · Groq (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`) via `groq-sdk` · Google Gemini embeddings · zod · unpdf · Vercel. **No no-code tools.**

## 6. Project structure (what each file does)

```
supabase/schema.sql            Tables, pgvector indexes, RLS policies, hybrid-search SQL functions
data/law/seed-sections.json    Law library: 50 key PPC / CrPC / QSO provisions (study summaries)
scripts/seed-law.ts            Embeds the law library and loads it into Supabase
scripts/ingest-official.ts     Optional: parse the official PPC PDF into one row per section
src/data/sample-cases.ts       3 fictional practice case files (FIRs, statements, memos)

src/lib/ai/groq.ts             Groq client, model choice, retries for rate limits / bad tool calls
src/lib/ai/agent.ts            THE AGENT LOOP (function calling, validation, mustCall)
src/lib/ai/tools.ts            The 8 tools and which agent may use which
src/lib/ai/prompts.ts          System prompts for Clerk, Opposing Counsel, Judge (bench + verdict)
src/lib/court/orchestrator.ts  Trial state machine: who speaks when, phases, objections, rollback
src/lib/court/cases.ts         Ingestion: text → chunks → embeddings → Clerk agent brief
src/lib/rag.ts                 Retrieval: searchLaw, getSection, searchCaseFile
src/lib/embeddings.ts          Gemini (or Jina) embeddings
src/lib/text.ts                Chunker, keyword query builder, citation detector (regex)
src/lib/speech.ts              Voice text helpers: clean dictation, make text speakable, split streams into sentences
src/lib/court-client.ts        Browser side of streaming: reads the NDJSON event stream
src/lib/voice-settings.ts      Voice preferences saved in the browser
src/hooks/useSpeechInput.ts    Microphone: live browser recognition or Whisper recording, silence detection
src/hooks/useSpeechOutput.ts   Voices: per-role voice choice, sentence queue, stop/replay
src/app/api/transcribe/        Speech → text with Groq Whisper
src/lib/supabase/*             Supabase clients (server = acts as the user; browser = auth)
src/proxy.ts                   Refreshes the session; protects private pages

src/app/api/cases/…            Create case (upload / sample / paste), retry brief
src/app/api/trials/…           Start trial, student turn, objection, move to closing, verdict (turn/objection/verdict stream live)
src/app/…                      Pages: landing, login, dashboard, new case, case brief, courtroom
src/components/…               Courtroom UI, message bubbles with sources, scorecard, forms
```

## 7. Setup (about 15 minutes)

### 7.1 Create the free accounts / keys

1. **Supabase**: create a project at [supabase.com](https://supabase.com).
   - **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**. It includes the table permissions (grants) that new Supabase projects no longer add automatically. If you created the tables with an older copy and see `permission denied for table …`, run `supabase/fix-permissions.sql` once.
   - **Authentication → Sign In / Providers → Email**: for the demo, turn **off "Confirm email"** so new accounts can log in immediately (or keep it on; the app supports confirmation links).
   - **Project Settings → API Keys**: copy the Project URL, the **publishable** key and the **secret** key.
2. **Groq**: [console.groq.com](https://console.groq.com) → API Keys → create key.
3. **Gemini** (embeddings): [aistudio.google.com](https://aistudio.google.com) → Get API key.

### 7.2 Run locally

```bash
npm install
cp .env.example .env.local      # then fill in the values
npm run seed:law                # embeds and loads the law library (run once)
npm run dev                     # open http://localhost:3000
```

### 7.3 Deploy to Vercel

1. Push the project to GitHub.
2. [vercel.com](https://vercel.com) → **Add New → Project** → import the repo.
3. Add environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`. **Do not** add the secret key; it is only for the seed script.
4. Deploy.
5. Back in Supabase → **Authentication → URL Configuration**: set **Site URL** to your Vercel URL and add `https://YOUR-APP.vercel.app/auth/callback` to **Redirect URLs**.

### 7.4 Optional: full official statute text

The built-in library contains **plain-language study summaries** of 50 key provisions (clearly labelled in the UI). For the full text, download the Act from [pakistancode.gov.pk](https://pakistancode.gov.pk) and run:

```bash
npm run ingest:official -- --act PPC --file ./data/law/ppc.pdf --dry-run   # preview
npm run ingest:official -- --act PPC --file ./data/law/ppc.pdf             # insert
```

Official rows replace summaries for the same section.

## 8. Demo video script (4 minutes)

| Time | Show |
|---|---|
| 0:00 | The problem: law students can't practise moots; wrong citations go unnoticed |
| 0:30 | Sign up → **New case** → "The State vs. Bilal Ahmed" → watch the **Clerk agent** build the brief; open "How the clerk built this brief" |
| 1:15 | **Argue for the Defense** → the AI Prosecutor's opening, with source chips (click one) and "Agent used 2 tool calls" |
| 1:45 | Type an opening that **deliberately cites section 380 PPC** → the Judge corrects you to s.379 using the retrieved text |
| 2:15 | Argue "confession is barred by Article 38 QSO; recovery breaches section 103 CrPC" → the Prosecutor objects → the Judge rules. Press **Objection** yourself |
| 2:45 | Turn on **Hands-free** and argue the next point **out loud**: show the words appearing, the prosecutor answering in its own voice while still streaming, and the judge's different voice |
| 3:15 | **Proceed to closing** → closing → **verdict + scorecard** |
| 3:30 | Log in as a **second user** → empty dashboard (RLS). Show the architecture diagram + `agent.ts` loop |

## 9. Free-tier notes

Groq's free tier is limited **per model** (roughly 8K tokens/minute). The app uses two models so the agents share the load, keeps prompts compact, waits automatically on short rate limits, and **never loses your argument**: if a turn fails, everything from that turn is rolled back and your text is put back in the box. If you see "the AI court is catching its breath", wait ~30 seconds and resend. For a smooth recorded demo, pause a few seconds between turns.

## 10. Testing

- Schema, hybrid search and **RLS isolation** were tested against real Postgres + pgvector.
- The agent loop was tested against a scripted fake LLM (multi-tool steps, forced tools, rate-limit waits, malformed tool calls, invalid arguments).
- A full trial (case → brief → opening → arguments → objections → closing → verdict, plus rollback on failure) was tested end to end, including the **streamed event order** the browser receives.
- Streaming: NDJSON reader/writer (errors, broken connections, lines split across chunks); Groq stream assembly (split tool-call arguments, `<think>` removal, resets).
- Voice: dictation clean-up, speakable text, sentence splitting, voice choice on macOS; and in a real Chromium browser, hands-free listen → auto-submit → streamed speech → listen again, plus Whisper recording with a fake microphone.
- Run everything with `npm test`.

## 11. Using voice mode

1. Open a trial. Use **Chrome** (or Edge / Safari) for live recognition; any browser works with Whisper mode.
2. Press **Speak**, allow the microphone, and argue. Words appear in the box as you talk; you can edit them. Press **Stop & submit** (or **Stop**, then **Address the court**).
3. **Voice on** reads the court's replies aloud. **Stop speaking** silences it; the 🔊 button on any message reads it again.
4. **Hands-free**: the app listens on its own, submits when you pause for about 2.5 seconds, and listens again after the court has spoken.
5. ⚙️ settings: recognition mode (**Live** or **Whisper**), your accent (South Asian English works best for Pakistani speakers), and voice speed.

**Tips for a Mac:**
- If the microphone is blocked: **System Settings → Privacy & Security → Microphone** → allow your browser, then allow it for the site in the address bar.
- For more natural voices: **System Settings → Accessibility → Spoken Content → System voice → Manage Voices…** and download e.g. *Daniel (Enhanced)*. The app prefers Enhanced/Premium voices automatically.
- Say citations clearly ("section three seven nine P P C" or "section 379 P P C"). If live mode mishears legal terms, switch to **Whisper** in ⚙️.

**Privacy:** live mode uses your browser's speech service (Chrome sends audio to Google to recognise it); Whisper mode sends your recording to Groq. Nothing is stored.

## 12. Limitations

- Training tool for students, **not legal advice**. Built-in law entries are study summaries; ingest the official text for full accuracy.
- The AI can still make mistakes; the judge only verifies citations against the law library it has.
- Speech recognition can mishear names and legal terms; you can always correct the text before submitting.
- Sample cases are fictional.
