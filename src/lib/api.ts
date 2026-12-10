import { NextResponse } from "next/server";
import { getUser } from "./supabase/server";
import { CourtError } from "./court/orchestrator";
import { RateLimitedError } from "./ai/groq";
import type { CourtEvent, Emit, TrialRow } from "./types";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Every API route starts here: no session → 401. */
export async function requireUser() {
  const { supabase, user } = await getUser();
  if (!user) throw new HttpError(401, "Please sign in.");
  return { supabase, user };
}

/** Turns any thrown error into a JSON response the UI can show. */
export function errorResponse(err: unknown) {
  if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof CourtError) return NextResponse.json({ error: err.message }, { status: 400 });
  if (err instanceof RateLimitedError) {
    return NextResponse.json({ error: err.message, retryAfter: err.retryAfterSeconds }, { status: 429 });
  }
  console.error(err);
  const message = err instanceof Error ? err.message : "Something went wrong.";
  return NextResponse.json({ error: message }, { status: 500 });
}

function errorPayload(err: unknown): { error: string; retryAfter?: number } {
  if (err instanceof RateLimitedError) return { error: err.message, retryAfter: err.retryAfterSeconds };
  if (err instanceof HttpError || err instanceof CourtError) return { error: err.message };
  console.error(err);
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

/**
 * Streams court events to the browser as NDJSON (one JSON object per line):
 * agent words, tool activity and saved messages arrive while the agents work.
 * The stream always ends with a "done" or an "error" event.
 */
export function streamCourt(work: (emit: Emit) => Promise<{ trial: TrialRow }>) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: CourtEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          closed = true; // the browser went away; the work still finishes and saves
        }
      };
      try {
        const { trial } = await work(send);
        send({ type: "done", trial });
      } catch (err) {
        send({ type: "error", ...errorPayload(err) });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
