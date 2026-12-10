import Groq from "groq-sdk";
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageToolCall,
} from "groq-sdk/resources/chat/completions";

// Two models so the agents share Groq's free-tier limits (limits are per model):
//  - MAIN: Opposing Counsel, Case Clerk, final verdict (needs the best reasoning)
//  - FAST: Judge's quick bench remarks (citation checks, objection rulings)
export const MODELS = {
  main: process.env.GROQ_MODEL_MAIN || "openai/gpt-oss-120b",
  fast: process.env.GROQ_MODEL_FAST || "openai/gpt-oss-20b",
};

let client: Groq | null = null;
function groq() {
  if (!process.env.GROQ_API_KEY) throw new Error("GROQ_API_KEY is not set");
  client ??= new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });
  return client;
}

/** Thrown when Groq's free-tier limit is hit and waiting would take too long. */
export class RateLimitedError extends Error {
  constructor(public retryAfterSeconds: number) {
    super(
      `The AI court is catching its breath (Groq free-tier rate limit). Please try again in about ${retryAfterSeconds} seconds.`,
    );
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfterSeconds(err: unknown): number {
  const headers = (err as { headers?: Headers | Record<string, string> })?.headers;
  const raw =
    headers instanceof Headers
      ? headers.get("retry-after")
      : (headers as Record<string, string> | undefined)?.["retry-after"];
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? Math.ceil(n) : 10;
}

function isToolUseFailed(err: unknown) {
  const e = err as { status?: number; error?: { error?: { code?: string } }; message?: string };
  return e?.status === 400 && (e.error?.error?.code === "tool_use_failed" || /tool_use_failed/.test(e.message ?? ""));
}

/**
 * Runs one Groq request with sensible retries:
 *  - 429 rate limit → wait (if short) and retry
 *  - 400 tool_use_failed (model produced a malformed tool call) → retry, then retry without tools
 */
async function withRetries<T>(
  params: ChatCompletionCreateParamsNonStreaming,
  run: (p: ChatCompletionCreateParamsNonStreaming) => Promise<T>,
  onRetry?: () => void,
): Promise<T> {
  const extra: Record<string, unknown> = {};
  if (params.model.startsWith("openai/gpt-oss")) {
    // Short internal reasoning keeps us inside the free-tier token budget.
    extra.reasoning_effort = process.env.GROQ_REASONING_EFFORT || "low";
    extra.include_reasoning = false;
  }

  let toolFailures = 0;
  let rateLimitWaits = 0;
  let current = { ...params, ...extra } as ChatCompletionCreateParamsNonStreaming;

  for (;;) {
    try {
      return await run(current);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 429) {
        const wait = retryAfterSeconds(err);
        if (wait <= 20 && rateLimitWaits < 2) {
          rateLimitWaits++;
          onRetry?.();
          await sleep(wait * 1000 + 500);
          continue;
        }
        throw new RateLimitedError(wait);
      }
      if (isToolUseFailed(err) && toolFailures < 2) {
        toolFailures++;
        onRetry?.();
        if (toolFailures === 2) {
          // Give up on tools for this step and just answer.
          current = { ...current, tool_choice: "none" };
        }
        continue;
      }
      throw err;
    }
  }
}

/** One chat completion (whole answer at once). */
export async function chat(params: ChatCompletionCreateParamsNonStreaming): Promise<ChatCompletion> {
  return withRetries(params, (p) => groq().chat.completions.create(p));
}

export type StreamedMessage = { content: string; tool_calls: ChatCompletionMessageToolCall[] };

/**
 * One STREAMING chat completion: `onText` receives the answer word by word as Groq
 * generates it, while tool calls are assembled from their chunks.
 * If a retry happens after some text was already sent, `onReset` tells the caller
 * to throw that partial text away.
 */
export async function chatStream(
  params: ChatCompletionCreateParamsNonStreaming,
  onText: (delta: string) => void,
  onReset: () => void,
): Promise<StreamedMessage> {
  return withRetries(
    params,
    async (p) => {
      const stream = (await groq().chat.completions.create({
        ...p,
        stream: true,
      } as ChatCompletionCreateParamsStreaming)) as AsyncIterable<ChatCompletionChunk>;
      const hideThink = thinkFilter();
      let content = "";
      const calls: ChatCompletionMessageToolCall[] = [];
      for await (const chunk of stream) {
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          content += delta.content;
          const visible = hideThink.push(delta.content);
          if (visible) onText(visible);
        }
        for (const tc of delta.tool_calls ?? []) {
          const slot = (calls[tc.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name && !slot.function.name) slot.function.name = tc.function.name;
          if (tc.function?.arguments) slot.function.arguments += tc.function.arguments;
        }
      }
      const rest = hideThink.flush();
      if (rest) onText(rest);
      return {
        content,
        tool_calls: calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` })),
      };
    },
    onReset,
  );
}

/** Removes <think>…</think> blocks from a stream, even when the tags arrive split across chunks. */
export function thinkFilter() {
  const OPEN = "<think>";
  const CLOSE = "</think>";
  let buf = "";
  let inThink = false;
  // Length of the longest end of `s` that could be the start of `tag` (a tag split across chunks).
  const partial = (s: string, tag: string) => {
    for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.startsWith(s.slice(-n))) return n;
    return 0;
  };
  return {
    push(chunk: string) {
      buf += chunk;
      let out = "";
      for (;;) {
        if (inThink) {
          const end = buf.indexOf(CLOSE);
          if (end < 0) {
            buf = buf.slice(buf.length - partial(buf, CLOSE));
            return out;
          }
          buf = buf.slice(end + CLOSE.length);
          inThink = false;
        } else {
          const start = buf.indexOf(OPEN);
          if (start < 0) {
            const keep = partial(buf, OPEN);
            out += buf.slice(0, buf.length - keep);
            buf = buf.slice(buf.length - keep);
            return out;
          }
          out += buf.slice(0, start);
          buf = buf.slice(start + OPEN.length);
          inThink = true;
        }
      }
    },
    flush() {
      const out = inThink ? "" : buf;
      buf = "";
      return out;
    },
  };
}

/** Some models wrap private reasoning in <think> tags; never show that to users. */
export function cleanModelText(text: string | null | undefined): string {
  return (text ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

/** Words Whisper should expect, so legal terms are spelled correctly. */
const WHISPER_PROMPT =
  "Moot court in Karachi, Pakistan. My Lord, the accused, section 379 PPC, section 103 CrPC, Article 38 QSO, Qanun-e-Shahadat, FIR, challan, recovery memo, identification parade, IMEI, beyond reasonable doubt, objection.";

/** Speech-to-text with Groq Whisper (free tier: 20 requests/minute). */
export async function transcribe(audio: File): Promise<string> {
  try {
    const res = await groq().audio.transcriptions.create({
      file: audio,
      model: process.env.GROQ_MODEL_STT || "whisper-large-v3-turbo",
      language: "en",
      prompt: WHISPER_PROMPT,
      temperature: 0,
      response_format: "json",
    });
    return (res.text ?? "").trim();
  } catch (err) {
    if ((err as { status?: number })?.status === 429) throw new RateLimitedError(retryAfterSeconds(err));
    throw err;
  }
}
