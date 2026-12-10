// End-to-end trial test: real Postgres (PGlite + pgvector) + the real app code, with a fake LLM and fake embeddings.
import http from "node:http";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

process.env.GROQ_API_KEY = "test"; process.env.GROQ_BASE_URL = "http://127.0.0.1:4600"; process.env.GEMINI_API_KEY = "test";
const USER = "11111111-1111-1111-1111-111111111111";

// ---------- Postgres with the real schema ----------
const db = new PGlite({ extensions: { vector } });
await db.exec(`create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role authenticated nologin; insert into auth.users values ('${USER}');`);
await db.exec(readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8"));
await db.exec(`select set_config('request.jwt.claim.sub', '${USER}', false)`);

// ---------- fake embeddings: hashed bag of words (so similar text ≈ similar vectors) ----------
function hashEmbed(text: string) { const v = new Array(3072).fill(0); for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) { let h = 0; for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0; v[h % 768] += 1; } return v; }
const realFetch = globalThis.fetch;
let embedCalls = 0;
globalThis.fetch = (async (url: any, init: any) => {
  if (String(url).includes("generativelanguage")) { embedCalls++; const body = JSON.parse(init.body);
    return new Response(JSON.stringify({ embeddings: body.requests.map((r: any) => ({ values: hashEmbed(r.content.parts[0].text) })) }), { status: 200 }); }
  return realFetch(url, init);
}) as any;

// ---------- minimal supabase-js look-alike on top of PGlite ----------
const JSON_COLS = new Set(["brief", "brief_trace", "verdict", "sources", "tool_trace"]);
class Q { op = "select"; cols = "*"; ret: string | null = null; filters: [string, unknown][] = []; ord = ""; lim = ""; payload: any; mode = "";
  constructor(public table: string) {}
  select(c = "*") { if (this.op === "select") this.cols = c; else this.ret = c; return this; }
  insert(p: any) { this.op = "insert"; this.payload = Array.isArray(p) ? p : [p]; return this; }
  update(p: any) { this.op = "update"; this.payload = p; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c: string, v: unknown) { this.filters.push([`${c} = $`, v]); return this; }
  ilike(c: string, v: unknown) { this.filters.push([`${c} ilike $`, v]); return this; }
  is(c: string, _v: null) { this.filters.push([`${c} is null`, undefined]); return this; }
  in(c: string, v: unknown[]) { this.filters.push([`${c} = any($)`, v]); return this; }
  order(c: string, o: { ascending?: boolean } = {}) { this.ord = ` order by ${c} ${o.ascending === false ? "desc" : "asc"}`; return this; }
  limit(n: number) { this.lim = ` limit ${n}`; return this; }
  single() { this.mode = "single"; return this; } maybeSingle() { this.mode = "maybe"; return this; }
  val(k: string, v: unknown) { return JSON_COLS.has(k) && v !== null ? JSON.stringify(v) : v; }
  async run() {
    const params: unknown[] = []; const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const where = () => this.filters.length ? " where " + this.filters.map(([f, v]) => v === undefined ? f : f.replace("$", p(v))).join(" and ") : "";
    let sql = "";
    if (this.op === "select") sql = `select ${this.cols} from ${this.table}${where()}${this.ord}${this.lim}`;
    else if (this.op === "insert") { const keys = Object.keys(this.payload[0]);
      sql = `insert into ${this.table} (${keys.join(",")}) values ${this.payload.map((r: any) => `(${keys.map(k => p(this.val(k, r[k]))).join(",")})`).join(",")}${this.ret ? ` returning ${this.ret}` : ""}`; }
    else if (this.op === "update") { const sets = Object.entries(this.payload).map(([k, v]) => `${k} = ${p(this.val(k, v))}`).join(", ");
      sql = `update ${this.table} set ${sets}${where()}${this.ret ? ` returning ${this.ret}` : ""}`; }
    else sql = `delete from ${this.table}${where()}`;
    try { const rows = (await db.query(sql, params)).rows as any[];
      if (this.mode === "single") return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: `expected 1 row, got ${rows.length}` } };
      if (this.mode === "maybe") return { data: rows[0] ?? null, error: null };
      return { data: this.ret || this.op === "select" ? rows : null, error: null };
    } catch (e: any) { return { data: null, error: { message: e.message } }; }
  }
  then(res: any, rej: any) { return this.run().then(res, rej); }
}
const supabase: any = { from: (t: string) => new Q(t),
  rpc: async (fn: string, args: Record<string, unknown>) => { const keys = Object.keys(args);
    try { const r = await db.query(`select * from ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`, keys.map(k => args[k])); return { data: r.rows, error: null }; }
    catch (e: any) { return { data: null, error: { message: e.message } }; } } };

// ---------- fake Groq that plays each agent ----------
const { completionToSSE } = await import("./fake-sse.mjs");
let forceRateLimit = false; const agentCalls: string[] = [];
const tc = (name: string, args: unknown) => ({ id: "call_" + Math.random().toString(36).slice(2, 8), type: "function", function: { name, arguments: JSON.stringify(args) } });
function respond(body: any) {
  const sys: string = body.messages[0].content; const user: string = body.messages[1].content;
  const toolMsgs = body.messages.filter((m: any) => m.role === "tool");
  const agent = sys.includes("Case Clerk") ? "clerk" : sys.includes("delivering judgment") ? "verdict" : sys.includes("presiding Sessions Judge") ? "judge" : "opposing";
  agentCalls.push(agent);
  const done = toolMsgs.length > 0 || body.tool_choice === "none";
  if (agent === "clerk") return done ? { content: "Brief saved." } : { tool_calls: [tc("search_law", { query: "punishment for theft from a vehicle" }), tc("create_case_brief", {
      summary: "Theft of a phone and wallet from a parked car; phone traced by IMEI to a repair shop.", complainant: "Usman Raza", accused: ["Bilal Ahmed", "Naveed Akhtar"],
      charges: [{ act: "PPC", section_no: "379", offence: "Theft", why: "Phone taken from car" }, { act: "PPC", section_no: "411", offence: "Receiving stolen property", why: "Shop owner bought phone" }],
      key_facts: ["Occurrence 15 Sep 2026 at 9:40 PM (Case file ¶2)"], prosecution_evidence: ["IMEI trace"], defense_points: ["No identification parade"], weaknesses_in_prosecution: ["Police-only recovery witnesses"] })] };
  if (agent === "opposing") {
    if (forceRateLimit) return "RATE";
    if (done) return { content: "My Lord, the IMEI trace connects the accused to the phone (Case file ¶4), and theft is punishable under (PPC s.379)." };
    const calls = [tc("search_case_file", { query: "IMEI trace recovery of phone" }), tc("get_section", { act: "PPC", section_no: "379" })];
    if (/section 380/i.test(user) && /THE STUDENT JUST SAID/.test(user)) calls.push(tc("raise_objection", { ground: "wrong_law", reason: "Section 380 PPC concerns dwelling houses; the car was on a street." }));
    return { tool_calls: calls };
  }
  if (agent === "judge") {
    if (done) return { content: "Counsel, section 380 concerns theft in a dwelling house; the relevant provision is section 379 PPC. The objection is sustained." };
    const calls: any[] = [];
    for (const m of user.matchAll(/- (PPC|CrPC|QSO) (\S+) \(as written/g)) calls.push(tc("check_citation", { act: m[1], section_no: m[2], claimed_use: "theft from a parked car" }));
    for (const m of user.matchAll(/Objection #(\d+)/g)) calls.push(tc("rule_on_objection", { objection_id: Number(m[1]), ruling: "sustained", reason: "Supported by the record." }));
    return calls.length ? { tool_calls: calls } : { content: "NO_REMARKS" };
  }
  // verdict
  if (done) return { content: "Judgment: the accused is acquitted; identification was not proved. Counsel argued well." };
  return { tool_calls: [tc("save_verdict", { verdict: "Accused acquitted of s.379 PPC.", winner: "student", reasoning: "No identification parade; police-only recovery.",
    scores: { legal_accuracy: 7, use_of_evidence: 8, citation_accuracy: 6, persuasiveness: 7, courtroom_conduct: 9 }, strengths: ["Used the record"], improvements: ["Cite precisely"], missed_authorities: [{ citation: "QSO Art.22", why: "identification" }] })] };
}
const server = http.createServer((req, res) => { let d = ""; req.on("data", c => d += c); req.on("end", () => {
  const out = respond(JSON.parse(d));
  if (out === "RATE") { res.writeHead(429, { "content-type": "application/json", "retry-after": "60" }); return res.end(JSON.stringify({ error: { message: "rate" } })); }
  const completion = { id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: (out as any).content ?? null, tool_calls: (out as any).tool_calls } }] };
  if (JSON.parse(d).stream) { res.writeHead(200, { "content-type": "text/event-stream" }); return res.end(completionToSSE(completion)); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(completion));
}); });
await new Promise<void>(r => server.listen(4600, r));

// ---------- run the app's real code ----------
const { createCase } = await import("../src/lib/court/cases");
const orch = await import("../src/lib/court/orchestrator");
const { SAMPLE_CASES } = await import("../src/data/sample-cases");
const { embedDocuments, toPgVector } = await import("../src/lib/embeddings");

let pass = 0, fail = 0; const check = (n: string, ok: boolean, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n} ${extra}`); };
const count = async (t: string, w = "") => ((await db.query(`select count(*)::int n from ${t} ${w}`)).rows[0] as { n: number }).n;

// seed law library (same text format as scripts/seed-law.ts)
const { sections } = JSON.parse(readFileSync(new URL("../data/law/seed-sections.json", import.meta.url), "utf8"));
const vecs = await embedDocuments(sections.map((s: any) => `${s.act} ${s.section_no}: ${s.title}. ${s.content}`));
for (let i = 0; i < sections.length; i++) { const s = sections[i];
  await db.query(`insert into law_sections (act, section_no, title, content, embedding) values ($1,$2,$3,$4,$5)`, [s.act, s.section_no, s.title, s.content, toPgVector(vecs[i])]); }
check("law library seeded", (await count("law_sections")) === sections.length, `(${sections.length} sections)`);

const sample = SAMPLE_CASES[0];
const caseId = await createCase(supabase, sample.title, sample.text);
const kase = (await db.query(`select status, brief, brief_trace from cases where id=$1`, [caseId])).rows[0] as any;
check("case created, chunks embedded", (await count("case_chunks")) >= 5, `(${await count("case_chunks")} chunks)`);
check("clerk agent saved brief", kase.status === "ready" && kase.brief.charges.length === 2 && kase.brief_trace.length === 2);

const trialId = await orch.startTrial(supabase, caseId, "defense");
let msgs = (await db.query(`select role, phase, content, sources, tool_trace from messages where trial_id=$1 order by id`, [trialId])).rows as any[];
check("trial start: court announcement + prosecution opening", msgs.map(m => m.role).join() === "system,opposing");
check("opening has sources + tool trace", msgs[1].sources.length > 0 && msgs[1].tool_trace.length === 2, JSON.stringify(msgs[1].sources.map((s: any) => s.label)));

let r = await orch.handleStudentTurn(supabase, trialId, "My Lord, the defense submits that under section 380 PPC the charge cannot stand and identity is not proved.");
check("opening turn: user + judge(citation check) + announcement; prosecutor does not repeat", r.messages.map((m: any) => m.role).join() === "user,judge,system", r.messages.map((m: any) => m.role).join());
check("phase → arguments", r.trial.phase === "arguments");
check("judge used check_citation", (r.messages[1] as any).tool_trace.some((t: any) => t.tool === "check_citation"));

const events: any[] = [];
r = await orch.handleStudentTurn(supabase, trialId, "My Lord, the theft falls under section 380 PPC and the confession is barred by Article 38 QSO.", (e) => events.push(e));
// --- what the browser receives while the agents work (voice/streaming mode) ---
const kinds = events.map((e) => e.type === "message" ? `message:${e.message.role}` : e.type === "speaker" ? `speaker:${e.role}` : e.type).filter((t, i, a) => t !== a[i - 1]);
check("stream order: student msg → prosecutor tools+words → objection → judge → trial", kinds.join(">") === "message:user>speaker:opposing>tool>delta>message:opposing>message:system>speaker:judge>tool>delta>message:judge>trial", kinds.join(">"));
const oppText = events.filter((e) => e.type === "delta" && e.role === "opposing").map((e) => e.text).join("");
check("streamed prosecutor words = saved message", oppText === events.find((e) => e.type === "message" && e.message.role === "opposing").message.content);
check("every tool_start has a tool_done", events.filter((e) => e.type === "tool" && e.status === "start").length === events.filter((e) => e.type === "tool" && e.status === "done").length);
const roles = r.messages.map((m: any) => m.role).join();
check("argument turn: user, opposing, OBJECTION banner, judge", roles === "user,opposing,system,judge", roles);
const objRow = (await db.query(`select ruling from objections where trial_id=$1 and raised_by='opposing'`, [trialId])).rows[0] as any;
check("judge ruled on the prosecutor's objection", objRow?.ruling === "sustained");
check("round counter = 1", r.trial.round === 1);

r = await orch.studentObjects(supabase, trialId, "misstates_facts", "The recovery memo shows police witnesses only (Case file ¶5).");
check("student objection: user + judge ruling", r.messages.map((m: any) => m.role).join() === "user,judge");
check("student objection ruled", (await count("objections", `where raised_by='user' and ruling is not null`)) === 1);

// rollback: a rate-limited turn must leave no half-written messages
const before = await count("messages");
forceRateLimit = true; let rateErr: any = null;
try { await orch.handleStudentTurn(supabase, trialId, "A further argument that will hit the rate limit."); } catch (e) { rateErr = e; }
forceRateLimit = false;
check("rate-limited turn throws friendly error", rateErr?.constructor?.name === "RateLimitedError");
check("…and rolls back the student's message", (await count("messages")) === before);

r = await orch.advanceToClosing(supabase, trialId);
check("advance to closing", r.trial.phase === "closing");
r = await orch.handleStudentTurn(supabase, trialId, "In closing, My Lord, identification was never proved and the recovery was witnessed only by police.");
check("closing turn: student + opposing closing, phase held until verdict", r.trial.phase === "closing" && r.messages.map((m: any) => m.role).slice(0, 2).join() === "user,opposing", r.messages.map((m: any) => m.role).join());
let dup: any = null; try { await orch.handleStudentTurn(supabase, trialId, "Another closing argument attempt here."); } catch (e) { dup = e; }
check("second closing rejected", dup instanceof orch.CourtError);

r = await orch.deliverVerdict(supabase, trialId);
check("verdict: judgment only (opposing already closed)", r.messages.map((m: any) => m.role).join() === "judge", r.messages.map((m: any) => m.role).join());
check("trial completed with score", r.trial.phase === "completed" && r.trial.score === 74, `score=${r.trial.score}`);
check("verdict JSON stored", (r.trial as any).verdict?.winner === "student" && (r.trial as any).verdict.scores.courtroom_conduct === 9);
let over: any = null; try { await orch.handleStudentTurn(supabase, trialId, "Can I still argue after the verdict?"); } catch (e) { over = e; }
check("no turns after judgment", over instanceof orch.CourtError);

// The judge's control word NO_REMARKS must never be streamed (or spoken)
const guardOut: any[] = []; const feedFn = orch.liveFeed("judge", (e) => guardOut.push(e), "NO_REMARKS");
["NO_", "REM", "ARKS"].forEach((t) => feedFn({ type: "delta", text: t }));
check("NO_REMARKS held back", guardOut.filter((e) => e.type === "delta").length === 0);
const feed2 = orch.liveFeed("judge", (e) => guardOut.push(e), "NO_REMARKS");
["Coun", "sel, proceed."].forEach((t) => feed2({ type: "delta", text: t }));
check("real judge words still stream", guardOut.filter((e) => e.type === "delta").map((e) => e.text).join("") === "Counsel, proceed.");

console.log(`\nAgent LLM calls: ${agentCalls.length} (${[...new Set(agentCalls)].join(", ")}), embedding calls: ${embedCalls}`);
console.log(`${pass} passed, ${fail} failed`); server.close(); process.exit(fail ? 1 : 0);
