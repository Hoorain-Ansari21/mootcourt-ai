import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, HttpError, requireUser } from "@/lib/api";
import { startTrial } from "@/lib/court/orchestrator";

export const maxDuration = 120;

const Body = z.object({ caseId: z.uuid(), side: z.enum(["defense", "prosecution"]) });

export async function POST(request: Request) {
  try {
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose a case and a side.");
    const trialId = await startTrial(supabase, parsed.data.caseId, parsed.data.side);
    return NextResponse.json({ trialId });
  } catch (err) {
    return errorResponse(err);
  }
}
