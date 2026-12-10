import { z } from "zod";
import { errorResponse, HttpError, requireUser, streamCourt } from "@/lib/api";
import { handleStudentTurn } from "@/lib/court/orchestrator";

export const maxDuration = 120;

const Body = z.object({ text: z.string().trim().min(15).max(4000) });

/** The student speaks; opposing counsel and the judge respond. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Write at least a sentence or two (15+ characters).");
    return streamCourt((emit) => handleStudentTurn(supabase, id, parsed.data.text, emit));
  } catch (err) {
    return errorResponse(err);
  }
}
