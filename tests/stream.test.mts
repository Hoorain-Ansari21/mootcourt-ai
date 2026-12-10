// Tests the NDJSON streaming response (server) and its reader (browser), incl. errors and broken connections.
process.env.GROQ_API_KEY = "test";
const { streamCourt } = await import("../src/lib/api");
const { postCourtStream, CourtRequestError } = await import("../src/lib/court-client");
const { RateLimitedError } = await import("../src/lib/ai/groq");

let pass = 0, fail = 0;
const check = (n: string, ok: boolean, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n} ${extra}`); };
const trial: any = { id: "t", phase: "arguments" };
const realFetch = globalThis.fetch;
const serve = (res: Response) => { globalThis.fetch = (async () => res) as any; };

// 1. Normal stream: events arrive in order, ends with done
let res = streamCourt(async (emit) => { emit({ type: "speaker", role: "opposing" }); emit({ type: "delta", role: "opposing", text: "My Lord, " }); emit({ type: "delta", role: "opposing", text: "the record shows…" }); return { trial }; });
check("content-type is NDJSON", (res.headers.get("content-type") ?? "").includes("ndjson"));
serve(res); let got: any[] = [];
await postCourtStream("/x", {}, (e) => got.push(e));
check("events received in order", got.map((e) => e.type).join() === "speaker,delta,delta,done");

// 2. Server error becomes an error event → reader throws with the friendly message
serve(streamCourt(async () => { throw new RateLimitedError(40); }));
let err: any = null; try { await postCourtStream("/x", {}, () => {}); } catch (e) { err = e; }
check("rate limit reaches the browser as a readable error", err instanceof CourtRequestError && /catching its breath/.test(err.message) && !err.interrupted);

// 3. Stream that stops without done → 'interrupted'
const enc = new TextEncoder();
serve(new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(JSON.stringify({ type: "speaker", role: "judge" }) + "\n")); c.close(); } }), { headers: { "content-type": "application/x-ndjson" } }));
err = null; try { await postCourtStream("/x", {}, () => {}); } catch (e) { err = e; }
check("missing 'done' is reported as interrupted", err instanceof CourtRequestError && err.interrupted === true);

// 4. Lines split across network chunks are reassembled
const line = JSON.stringify({ type: "delta", role: "judge", text: "Counsel, proceed." }) + "\n" + JSON.stringify({ type: "done", trial }) + "\n";
serve(new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(line.slice(0, 17))); c.enqueue(enc.encode(line.slice(17, 60))); c.enqueue(enc.encode(line.slice(60))); c.close(); } }), { headers: { "content-type": "application/x-ndjson" } }));
got = []; await postCourtStream("/x", {}, (e) => got.push(e));
check("split lines reassembled", got.length === 2 && got[0].text === "Counsel, proceed.");

// 5. JSON error response (e.g. 401 before streaming starts)
serve(new Response(JSON.stringify({ error: "Please sign in." }), { status: 401, headers: { "content-type": "application/json" } }));
err = null; try { await postCourtStream("/x", {}, () => {}); } catch (e) { err = e; }
check("auth error shown", err?.message === "Please sign in.");

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
