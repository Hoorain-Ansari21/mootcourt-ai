import { z } from "zod";
import { errorResponse, HttpError, requireUser, streamCourt } from "@/lib/api";
import { studentObjects } from "@/lib/court/orchestrator";

export const maxDuration = 120;

const Body = z.object({
  ground: z.enum(["misstates_facts", "no_evidence_on_record", "wrong_law", "inadmissible_evidence", "speculation", "irrelevant"]),
  reason: z.string().trim().min(10).max(600),
});

/** The student objects to opposing counsel's last statement; the judge rules. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose a ground and give a short reason (10+ characters).");
    return streamCourt((emit) => studentObjects(supabase, id, parsed.data.ground, parsed.data.reason, emit));
  } catch (err) {
    return errorResponse(err);
  }
}
