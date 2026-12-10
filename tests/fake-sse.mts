// Converts a normal chat completion into Groq/OpenAI-style streaming chunks (Server-Sent Events),
// splitting text and tool-call arguments into pieces like a real stream does.
export function completionToSSE(completion: any): string {
  const msg = completion.choices[0].message;
  const base = { id: completion.id ?? "x", object: "chat.completion.chunk", created: 0, model: completion.model ?? "m" };
  const chunk = (delta: any, finish: string | null = null) =>
    `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  let out = chunk({ role: "assistant", content: "" });
  const text: string = msg.content ?? "";
  if (text) {
    const step = Math.max(1, Math.ceil(text.length / 4));
    for (let i = 0; i < text.length; i += step) out += chunk({ content: text.slice(i, i + step) });
  }
  (msg.tool_calls ?? []).forEach((tc: any, index: number) => {
    const args: string = tc.function.arguments ?? "";
    const half = Math.ceil(args.length / 2);
    out += chunk({ tool_calls: [{ index, id: tc.id, type: "function", function: { name: tc.function.name, arguments: args.slice(0, half) } }] });
    if (args.length > half) out += chunk({ tool_calls: [{ index, function: { arguments: args.slice(half) } }] });
  });
  out += chunk({}, msg.tool_calls?.length ? "tool_calls" : "stop");
  return out + "data: [DONE]\n\n";
}
