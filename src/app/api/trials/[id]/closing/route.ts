import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/api";
import { advanceToClosing } from "@/lib/court/orchestrator";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    return NextResponse.json(await advanceToClosing(supabase, id));
  } catch (err) {
    return errorResponse(err);
  }
}
