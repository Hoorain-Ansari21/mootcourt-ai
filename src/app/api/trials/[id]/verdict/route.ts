import { errorResponse, requireUser, streamCourt } from "@/lib/api";
import { deliverVerdict } from "@/lib/court/orchestrator";

export const maxDuration = 120;

/** Opposing counsel closes, then the Judge agent deliberates and saves the scorecard. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    return streamCourt((emit) => deliverVerdict(supabase, id, emit));
  } catch (err) {
    return errorResponse(err);
  }
}
