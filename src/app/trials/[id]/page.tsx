import { notFound, redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import Courtroom from "@/components/Courtroom";
import type { CaseBrief, MessageRow, TrialRow } from "@/lib/types";

export default async function TrialPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ new?: string }>;
}) {
  const { id } = await params;
  const { new: isNew } = await searchParams;
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");

  const { data: trial } = await supabase.from("trials").select("*").eq("id", id).maybeSingle();
  if (!trial) notFound();
  const [{ data: kase }, { data: messages }] = await Promise.all([
    supabase.from("cases").select("title, brief").eq("id", trial.case_id).single(),
    supabase.from("messages").select("*").eq("trial_id", id).order("id"),
  ]);

  return (
    <Courtroom
      initialTrial={trial as TrialRow}
      initialMessages={(messages ?? []) as MessageRow[]}
      caseTitle={kase?.title ?? "Case"}
      brief={(kase?.brief as CaseBrief | null) ?? null}
      justStarted={isNew === "1"}
    />
  );
}
