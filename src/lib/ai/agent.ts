import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
  ChatCompletionMessageToolCall,
} from "groq-sdk/resources/chat/completions";
import { chat, chatStream, cleanModelText, type StreamedMessage } from "./groq";
import type { CaseBrief, Source, TraceItem, Verdict } from "../types";
import { truncate } from "../text";

/** Everything a tool needs while an agent is running (shared by all its tool calls). */
export type AgentContext = {
  supabase: SupabaseClient; // acts as the logged-in user → RLS protects data
  caseId: string;
  trialId?: string;
  sources: Source[]; // retrieved evidence, shown as citation chips
  trace: TraceItem[]; // tool calls, shown in the UI
  calledTools: string[];
  state: {
    objectionsRaised: { id: number; ground: string; reason: string }[];
    rulings: { objection_id: number; ruling: string; reason: string }[];
    brief?: CaseBrief;
    verdict?: Verdict;
    score?: number;
  };
};

export function newContext(supabase: SupabaseClient, caseId: string, trialId?: string): AgentContext {
  return {
    supabase,
    caseId,
    trialId,
    sources: [],
    trace: [],
    calledTools: [],
    state: { objectionsRaised: [], rulings: [] },
  };
}

/** A tool = name + description + argument schema + the code that runs it. */
export type AgentTool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  run: (args: z.infer<S>, ctx: AgentContext) => Promise<{ result: unknown; summary: string }>;
};

export function defineTool<S extends z.ZodType>(tool: AgentTool<S>): AgentTool {
  return tool as unknown as AgentTool;
}

function toToolDefinition(tool: AgentTool): ChatCompletionTool {
  const parameters = z.toJSONSchema(tool.schema) as Record<string, unknown>;
  delete parameters.$schema;
  return { type: "function", function: { name: tool.name, description: tool.description, parameters } };
}

async function executeTool(
  call: ChatCompletionMessageToolCall,
  tools: Map<string, AgentTool>,
  ctx: AgentContext,
): Promise<string> {
  const name = call.function.name;
  const tool = tools.get(name);
  if (!tool) {
    ctx.trace.push({ tool: name, summary: "unknown tool", ok: false });
    return JSON.stringify({ error: `Unknown tool "${name}".` });
  }

  let rawArgs: unknown;
  try {
    rawArgs = JSON.parse(call.function.arguments || "{}");
  } catch {
    ctx.trace.push({ tool: name, summary: "malformed arguments", ok: false });
    return JSON.stringify({ error: "Arguments were not valid JSON. Try again." });
  }

  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    ctx.trace.push({ tool: name, summary: "invalid arguments", ok: false });
    return JSON.stringify({ error: `Invalid arguments: ${z.prettifyError(parsed.error)}` });
  }

  try {
    const { result, summary } = await tool.run(parsed.data, ctx);
    ctx.calledTools.push(name);
    ctx.trace.push({ tool: name, summary, ok: true });
    return truncate(JSON.stringify(result), 3500);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.trace.push({ tool: name, summary: `failed: ${truncate(message, 80)}`, ok: false });
    return JSON.stringify({ error: message });
  }
}

/** Live events while an agent works, used to stream its progress to the browser. */
export type AgentEvent =
  | { type: "delta"; text: string } // a few more words of the agent's answer
  | { type: "reset" } // discard the text streamed so far (it was not the final answer)
  | { type: "tool_start"; tool: string }
  | { type: "tool_done"; tool: string; summary: string; ok: boolean };

export type RunAgentOptions = {
  name: string;
  model: string;
  system: string;
  prompt: string;
  tools: AgentTool[];
  ctx: AgentContext;
  /** Max LLM calls (each may contain several tool calls). */
  maxSteps?: number;
  /** The agent is not finished until it has called this tool. */
  mustCall?: string;
  /** Stop immediately after this tool succeeds (no closing text needed). */
  stopAfter?: string;
  maxTokens?: number;
  temperature?: number;
  /** If given, the answer is streamed token by token and tool activity is reported live. */
  onEvent?: (event: AgentEvent) => void;
};

/**
 * THE AGENT LOOP
 * 1. Send the conversation + tool list to the LLM.
 * 2. If it asks for tools, run them and append the results.
 * 3. Repeat until it answers in plain text (or we hit maxSteps).
 */
export async function runAgent(opts: RunAgentOptions): Promise<string> {
  const { model, system, prompt, tools, ctx, mustCall, stopAfter } = opts;
  const maxSteps = opts.maxSteps ?? 5;
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const toolDefs = tools.map(toToolDefinition);
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    { role: "user", content: prompt },
  ];

  const pending = () => Boolean(mustCall && !ctx.calledTools.includes(mustCall));
  const emit = opts.onEvent;
  let finalText = "";
  let streamedText = false;

  /** One LLM call: streamed when someone is listening, otherwise a normal request. */
  const callModel = async (toolChoice: ChatCompletionToolChoiceOption): Promise<StreamedMessage> => {
    const params = {
      model,
      messages,
      tools: toolDefs,
      tool_choice: toolChoice,
      temperature: opts.temperature ?? 0.4,
      max_completion_tokens: opts.maxTokens ?? 1200,
    };
    streamedText = false;
    if (!emit) {
      const res = await chat(params);
      const m = res.choices[0]?.message;
      return { content: m?.content ?? "", tool_calls: m?.tool_calls ?? [] };
    }
    return chatStream(
      params,
      (text) => {
        streamedText = true;
        emit({ type: "delta", text });
      },
      () => {
        if (streamedText) emit({ type: "reset" });
        streamedText = false;
      },
    );
  };
  /** The text streamed in this step turned out not to be the final answer. */
  const discardStreamed = () => {
    if (emit && streamedText) emit({ type: "reset" });
    streamedText = false;
  };

  for (let step = 0; step < maxSteps; step++) {
    const lastStep = step === maxSteps - 1;
    let toolChoice: ChatCompletionToolChoiceOption = "auto";
    if (lastStep) toolChoice = pending() ? { type: "function", function: { name: mustCall! } } : "none";

    const msg = await callModel(toolChoice);
    const calls = msg.tool_calls;

    if (calls.length === 0) {
      finalText = cleanModelText(msg.content);
      if (pending()) {
        discardStreamed();
        messages.push({ role: "assistant", content: msg.content ?? "" });
        messages.push({ role: "user", content: `You have not called ${mustCall} yet. Call it now with complete arguments.` });
        continue;
      }
      return finalText;
    }

    discardStreamed(); // e.g. "Let me check the record…" said before calling tools
    messages.push({ role: "assistant", content: msg.content || null, tool_calls: calls });
    let stop = false;
    for (const call of calls) {
      emit?.({ type: "tool_start", tool: call.function.name });
      const output = await executeTool(call, toolMap, ctx);
      const last = ctx.trace[ctx.trace.length - 1];
      emit?.({ type: "tool_done", tool: call.function.name, summary: last?.summary ?? "", ok: last?.ok ?? false });
      messages.push({ role: "tool", tool_call_id: call.id, content: output });
      if (stopAfter && call.function.name === stopAfter && ctx.calledTools.includes(stopAfter)) stop = true;
    }
    if (stop) return finalText;
  }

  // Out of steps: if a required tool ran on the last step, ask once more for the spoken text.
  if (!finalText && !stopAfter) {
    finalText = cleanModelText((await callModel("none")).content);
  }
  return finalText;
}
