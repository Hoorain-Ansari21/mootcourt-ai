export type Side = "defense" | "prosecution";
export type Phase = "opening" | "arguments" | "closing" | "completed";
export type Role = "user" | "judge" | "opposing" | "clerk" | "system";

/** A retrieved piece of evidence shown under a message as a citation chip. */
export type Source = {
  kind: "law" | "case";
  label: string; // "PPC s.379" or "Case file ¶3"
  title?: string;
  text: string;
  origin?: string; // 'study-summary' | 'official' for law
};

/** One tool call made by an agent, shown in the UI so the agent's work is visible. */
export type TraceItem = {
  tool: string;
  summary: string;
  ok: boolean;
};

export type Charge = { act: string; section_no: string; offence: string; why: string };

export type CaseBrief = {
  summary: string;
  complainant: string;
  accused: string[];
  charges: Charge[];
  key_facts: string[];
  prosecution_evidence: string[];
  defense_points: string[];
  weaknesses_in_prosecution: string[];
};

export type Scores = {
  legal_accuracy: number;
  use_of_evidence: number;
  citation_accuracy: number;
  persuasiveness: number;
  courtroom_conduct: number;
};

export type Verdict = {
  verdict: string;
  winner: "student" | "opposing" | "split";
  reasoning: string;
  scores: Scores;
  strengths: string[];
  improvements: string[];
  missed_authorities: { citation: string; why: string }[];
};

export type CaseRow = {
  id: string;
  user_id: string;
  title: string;
  raw_text: string;
  brief: CaseBrief | null;
  status: "processing" | "ready" | "failed";
  created_at: string;
};

export type TrialRow = {
  id: string;
  user_id: string;
  case_id: string;
  user_side: Side;
  phase: Phase;
  round: number;
  verdict: Verdict | null;
  score: number | null;
  created_at: string;
};

export type MessageRow = {
  id: number;
  trial_id: string;
  role: Role;
  phase: string;
  content: string;
  sources: Source[];
  tool_trace: TraceItem[];
  created_at: string;
};

export type ObjectionRow = {
  id: number;
  trial_id: string;
  raised_by: "opposing" | "user";
  ground: string;
  reason: string;
  ruling: "sustained" | "overruled" | null;
  ruling_reason: string | null;
  created_at: string;
};

export function opposingSide(side: Side): Side {
  return side === "defense" ? "prosecution" : "defense";
}

export function sideLabel(side: Side): string {
  return side === "defense" ? "Defense Counsel" : "Prosecutor";
}

/** Events streamed from the server to the courtroom while agents work (one JSON object per line). */
export type AgentRole = "opposing" | "judge";
export type CourtEvent =
  | { type: "message"; message: MessageRow } // a message was saved
  | { type: "speaker"; role: AgentRole } // an agent starts working
  | { type: "delta"; role: AgentRole; text: string } // more words of its answer
  | { type: "reset"; role: AgentRole } // discard its partial answer
  | { type: "tool"; role: AgentRole; tool: string; status: "start" | "done"; summary?: string; ok?: boolean }
  | { type: "trial"; trial: TrialRow }
  | { type: "done"; trial: TrialRow }
  | { type: "error"; error: string; retryAfter?: number };
export type Emit = (event: CourtEvent) => void;
