"use client";

import type { CourtEvent, MessageRow, TrialRow } from "./types";

export class CourtRequestError extends Error {
  constructor(message: string, public interrupted = false) {
    super(message);
  }
}

/**
 * POSTs to a streaming court route and calls `onEvent` for every event as it arrives
 * (one JSON object per line). Throws if the server reports an error or the stream breaks.
 */
export async function postCourtStream(url: string, body: unknown, onEvent: (e: CourtEvent) => void) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("ndjson") || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new CourtRequestError(data.error ?? `Request failed (${res.status}).`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const event = JSON.parse(line) as CourtEvent;
        if (event.type === "error") throw new CourtRequestError(event.error);
        if (event.type === "done") finished = true;
        onEvent(event);
      }
    }
  } catch (err) {
    if (err instanceof CourtRequestError) throw err;
    throw new CourtRequestError("The connection to the court was interrupted.", true);
  }
  if (!finished) throw new CourtRequestError("The connection to the court was interrupted.", true);
}

/** Plain JSON POST (used for the non-AI "proceed to closing" action). */
export async function postJson(url: string, body: unknown): Promise<{ messages: MessageRow[]; trial: TrialRow }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CourtRequestError(data.error ?? "Something went wrong.");
  return data;
}
