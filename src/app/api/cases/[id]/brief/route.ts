import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/api";
import { prepareBrief } from "@/lib/court/cases";

export const maxDuration = 120;

/** Re-run the Case Clerk agent (used when the first attempt failed). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const { data: kase } = await supabase.from("cases").select("id, title, raw_text").eq("id", id).maybeSingle();
    if (!kase) throw new HttpError(404, "Case not found.");
    await supabase.from("cases").update({ status: "processing" }).eq("id", id);
    try {
      await prepareBrief(supabase, id, kase.title, kase.raw_text);
    } catch (err) {
      await supabase.from("cases").update({ status: "failed" }).eq("id", id);
      throw err;
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
