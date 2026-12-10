// Tests the agent loop against a scripted fake Groq server (no API key needed).
import http from "node:http";
import { z } from "zod";
process.env.GROQ_API_KEY = "test"; process.env.GROQ_BASE_URL = "http://127.0.0.1:4599";
const { runAgent, newContext, defineTool } = await import("../src/lib/ai/agent");
const { completionToSSE } = await import("./fake-sse.mjs");

type Reply = { status?: number; headers?: Record<string,string>; body: unknown };
let queue: Reply[] = []; const requests: any[] = [];
const server = http.createServer((req, res) => {
  let data = ""; req.on("data", c => data += c); req.on("end", () => {
    const reqBody = JSON.parse(data); requests.push(reqBody); const r = queue.shift() ?? { status: 500, body: { error: "queue empty" } };
    if (reqBody.stream && (r.status ?? 200) === 200) { res.writeHead(200, { "content-type": "text/event-stream" }); return res.end(completionToSSE(r.body)); }
    res.writeHead(r.status ?? 200, { "content-type": "application/json", ...(r.headers ?? {}) }); res.end(JSON.stringify(r.body));
  });
});
await new Promise<void>(r => server.listen(4599, r));
const completion = (message: any) => ({ body: { id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, finish_reason: message.tool_calls ? "tool_calls" : "stop", message: { role: "assistant", ...message } }] } });
const call = (id: string, name: string, args: unknown) => ({ id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } });

const searchLaw = defineTool({ name: "search_law", description: "d", schema: z.object({ query: z.string().min(3) }),
  async run({ query }, ctx) { ctx.sources.push({ kind: "law", label: "PPC s.379", text: "theft punishment" }); return { summary: `q=${query}`, result: [{ citation: "PPC s.379" }] }; } });
const objection = defineTool({ name: "raise_objection", description: "d", schema: z.object({ ground: z.enum(["misstates_facts"]), reason: z.string().min(10) }),
  async run(a, ctx) { ctx.state.objectionsRaised.push({ id: 7, ...a }); return { summary: "objection #7", result: { objection_id: 7 } }; } });
const brief = defineTool({ name: "create_case_brief", description: "d", schema: z.object({ summary: z.string() }),
  async run(a, ctx) { return { summary: "saved", result: { ok: true } }; } });
const ctx = () => newContext({} as any, "case-1", "trial-1");
let pass = 0, fail = 0; const check = (name: string, ok: boolean, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`); };

// 1. Two tools in one step, then a spoken answer
queue = [completion({ content: null, tool_calls: [call("c1", "search_law", { query: "theft from car" }), call("c2", "raise_objection", { ground: "misstates_facts", reason: "Case file ¶3 says otherwise" })] }), completion({ content: "My Lord, the theft is proved (PPC s.379)." })];
requests.length = 0; let c = ctx();
let out = await runAgent({ name: "opp", model: "openai/gpt-oss-120b", system: "s", prompt: "p", tools: [searchLaw, objection], ctx: c });
check("multi-tool step then answer", out.includes("PPC s.379") && c.trace.length === 2 && c.state.objectionsRaised.length === 1);
const second = requests[1].messages;
check("tool results fed back with matching ids", second.filter((m: any) => m.role === "tool").map((m: any) => m.tool_call_id).join() === "c1,c2");
check("gpt-oss gets reasoning_effort=low", requests[0].reasoning_effort === "low" && requests[0].include_reasoning === false);
check("tool schemas sent", requests[0].tools.length === 2 && requests[0].tools[0].function.parameters.type === "object");

// 2. mustCall + stopAfter: model answers in text first, gets nudged, then calls the tool
queue = [completion({ content: "Here is my brief in prose." }), completion({ content: null, tool_calls: [call("b1", "create_case_brief", { summary: "s" })] })];
requests.length = 0; c = ctx();
await runAgent({ name: "clerk", model: "openai/gpt-oss-120b", system: "s", prompt: "p", tools: [searchLaw, brief], ctx: c, mustCall: "create_case_brief", stopAfter: "create_case_brief" });
check("mustCall nudges model, stopAfter ends loop", c.calledTools.includes("create_case_brief") && requests.length === 2 && JSON.stringify(requests[1].messages).includes("You have not called create_case_brief"));

// 3. Rate limit with short retry-after is waited out
queue = [{ status: 429, headers: { "retry-after": "1" }, body: { error: { message: "rate limit" } } }, completion({ content: "Answer after waiting." })];
requests.length = 0; c = ctx(); const t0 = Date.now();
out = await runAgent({ name: "x", model: "openai/gpt-oss-20b", system: "s", prompt: "p", tools: [searchLaw], ctx: c });
check("429 retry-after honoured", out === "Answer after waiting." && Date.now() - t0 >= 1000, `(${Date.now() - t0}ms)`);

// 4. Long rate limit becomes a friendly error
queue = [{ status: 429, headers: { "retry-after": "45" }, body: { error: { message: "rate limit" } } }];
let err: any = null; try { await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: ctx() }); } catch (e) { err = e; }
check("long 429 → RateLimitedError", err?.constructor?.name === "RateLimitedError" && err.retryAfterSeconds === 45);

// 5. tool_use_failed twice → third attempt without tools
queue = [{ status: 400, body: { error: { message: "Failed to call a function", code: "tool_use_failed" } } }, { status: 400, body: { error: { message: "x", code: "tool_use_failed" } } }, completion({ content: "Plain answer." })];
requests.length = 0;
out = await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: ctx() });
check("tool_use_failed recovery", out === "Plain answer." && requests.length === 3 && requests[2].tool_choice === "none");

// 6. Invalid arguments are reported back to the model, which corrects itself
queue = [completion({ content: null, tool_calls: [call("i1", "search_law", { query: "x" })] }), completion({ content: null, tool_calls: [call("i2", "search_law", "{not json")] }), completion({ content: null, tool_calls: [call("i3", "search_law", { query: "theft" })] }), completion({ content: "Done." })];
requests.length = 0; c = ctx();
out = await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: c, maxSteps: 5 });
const toolMsgs = requests[3].messages.filter((m: any) => m.role === "tool").map((m: any) => m.content);
check("invalid args → error to model, then success", out === "Done." && /Invalid arguments/.test(toolMsgs[0]) && /not valid JSON/.test(toolMsgs[1]) && c.trace.filter(t => t.ok).length === 1);

// 7. Out of steps with required tool → forced tool_choice on the last step, then spoken text
queue = [completion({ content: null, tool_calls: [call("s1", "search_law", { query: "theft" })] }), completion({ content: null, tool_calls: [call("v1", "create_case_brief", { summary: "s" })] }), completion({ content: "Judgment pronounced." })];
requests.length = 0; c = ctx();
out = await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw, brief], ctx: c, maxSteps: 2, mustCall: "create_case_brief" });
check("forced tool on last step + final text", requests[1].tool_choice?.function?.name === "create_case_brief" && out === "Judgment pronounced." && requests[2].tool_choice === "none");

// 8. <think> tags stripped
queue = [completion({ content: "<think>secret</think>My Lord." })];
out = await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: ctx() });
check("think tags stripped", out === "My Lord.");

// ---------------- STREAMING (voice mode) ----------------
// 9. Text streams word by word; tool calls are assembled from split chunks; tool activity is reported
queue = [completion({ content: null, tool_calls: [call("t1", "search_law", { query: "theft from a parked car" })] }), completion({ content: "My Lord, the theft is proved beyond doubt (PPC s.379)." })];
requests.length = 0; c = ctx(); let events: any[] = [];
out = await runAgent({ name: "opp", model: "openai/gpt-oss-120b", system: "s", prompt: "p", tools: [searchLaw], ctx: c, onEvent: (e) => events.push(e) });
const streamed = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
check("streaming requested from Groq", requests.every((r) => r.stream === true));
check("deltas arrive in several pieces and add up to the answer", events.filter((e) => e.type === "delta").length >= 3 && streamed === out, `(${events.filter((e) => e.type === "delta").length} pieces)`);
check("split tool-call arguments reassembled", c.trace[0]?.ok === true && c.trace[0].summary.includes("theft from a parked car"));
check("tool_start then tool_done events", events.filter((e) => e.type.startsWith("tool")).map((e) => e.type).join() === "tool_start,tool_done");

// 10. Text written before a tool call is withdrawn with a reset event
queue = [completion({ content: "Let me check the record first.", tool_calls: [call("t2", "search_law", { query: "recovery" })] }), completion({ content: "Final answer." })];
events = []; c = ctx();
out = await runAgent({ name: "opp", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: c, onEvent: (e) => events.push(e) });
const order = events.map((e) => e.type).filter((t, i, a) => t !== a[i - 1]).join(",");
check("pre-tool chatter reset before the real answer", order === "delta,reset,tool_start,tool_done,delta" && out === "Final answer.", order);

// 11. <think> blocks never reach the stream
queue = [completion({ content: "<think>private plan</think>Counsel, proceed." })];
events = [];
out = await runAgent({ name: "j", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: ctx(), onEvent: (e) => events.push(e) });
const spoken = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
check("think tags filtered from stream", !spoken.includes("private") && spoken.trim() === "Counsel, proceed." && out === "Counsel, proceed.");

// 12. Rate limit while streaming is still waited out
queue = [{ status: 429, headers: { "retry-after": "1" }, body: { error: { message: "rate" } } }, completion({ content: "After the wait." })];
events = [];
out = await runAgent({ name: "x", model: "m", system: "s", prompt: "p", tools: [searchLaw], ctx: ctx(), onEvent: (e) => events.push(e) });
check("streaming 429 retry", out === "After the wait.");

console.log(`\n${pass} passed, ${fail} failed`); server.close(); process.exit(fail ? 1 : 0);
