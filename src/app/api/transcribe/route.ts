import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/api";
import { transcribe } from "@/lib/ai/groq";
import { normalizeSpokenLegal } from "@/lib/speech";

export const maxDuration = 60;

// Vercel limits request bodies to ~4.5 MB (about 15+ minutes of compressed speech).
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** Speech → text with Groq Whisper (free tier). Used when the browser has no live recognition. */
export async function POST(request: Request) {
  try {
    await requireUser();
    const form = await request.formData();
    const audio = form.get("audio");
    if (!(audio instanceof File)) throw new HttpError(400, "No audio received.");
    if (audio.size > MAX_AUDIO_BYTES) throw new HttpError(413, "Recording is too long. Keep each turn under ~10 minutes.");
    if (audio.size < 2000) return NextResponse.json({ text: "" }); // a click, not speech

    const raw = await transcribe(audio);
    return NextResponse.json({ text: normalizeSpokenLegal(raw) });
  } catch (err) {
    return errorResponse(err);
  }
}
