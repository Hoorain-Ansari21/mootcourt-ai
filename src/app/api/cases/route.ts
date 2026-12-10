import { NextResponse } from "next/server";
import { extractText, getDocumentProxy } from "unpdf";
import { errorResponse, HttpError, requireUser } from "@/lib/api";
import { createCase } from "@/lib/court/cases";
import { getSampleCase } from "@/data/sample-cases";

export const maxDuration = 120;

const MAX_FILE_BYTES = 4 * 1024 * 1024; // Vercel request bodies are limited to ~4.5 MB

async function fileToText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "File is too large (max 4 MB).");
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  }
  if (name.endsWith(".txt") || name.endsWith(".md") || file.type.startsWith("text/")) return file.text();
  throw new HttpError(415, "Please upload a PDF or a .txt file.");
}

/** Create a case from a sample, an uploaded file, or pasted text. */
export async function POST(request: Request) {
  try {
    const { supabase } = await requireUser();
    const form = await request.formData();
    const mode = String(form.get("mode") ?? "");
    let title = String(form.get("title") ?? "").trim();
    let text = "";

    if (mode === "sample") {
      const sample = getSampleCase(String(form.get("sampleId") ?? ""));
      if (!sample) throw new HttpError(400, "Unknown sample case.");
      title = sample.title;
      text = sample.text;
    } else if (mode === "upload") {
      const file = form.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "No file received.");
      text = await fileToText(file);
      title ||= file.name.replace(/\.[^.]+$/, "");
    } else if (mode === "paste") {
      text = String(form.get("text") ?? "");
    } else {
      throw new HttpError(400, "Invalid mode.");
    }

    text = text.trim();
    if (text.length < 300) {
      throw new HttpError(400, "The case file is too short. Include the FIR, statements and evidence (at least ~300 characters).");
    }
    if (!title) throw new HttpError(400, "Please give the case a title.");

    const caseId = await createCase(supabase, title.slice(0, 140), text);
    return NextResponse.json({ caseId });
  } catch (err) {
    return errorResponse(err);
  }
}
