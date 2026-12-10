// Turns text into 768-number vectors so we can search by meaning.
// Default provider: Google Gemini (free API key from aistudio.google.com).
// Alternative: Jina AI (set EMBEDDING_PROVIDER=jina).
//
// Groq (our LLM) does not offer embeddings, so we use a separate provider.

export const EMBEDDING_DIM = 768;

type TaskType = "document" | "query";

/** Scale a vector to length 1 so cosine distance works correctly after truncation. */
export function normalize(vec: number[]): number[] {
  const v = vec.slice(0, EMBEDDING_DIM);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

async function geminiEmbed(texts: string[], task: TaskType): Promise<number[][]> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`;
  const taskType = task === "document" ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY";

  const send = async (withConfig: boolean) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: `models/${model}`,
          content: { parts: [{ text }] },
          ...(withConfig
            ? { embedContentConfig: { taskType, outputDimensionality: EMBEDDING_DIM } }
            : {}),
        })),
      }),
    });

  // Try with task type + 768 dims; if the API rejects the config fields,
  // fall back to a plain request and truncate the vectors ourselves
  // (gemini-embedding-001 is trained so that truncated vectors still work).
  let res = await send(true);
  if (res.status === 400) res = await send(false);
  if (!res.ok) {
    throw new Error(`Gemini embedding failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as { embeddings: { values: number[] }[] };
  return data.embeddings.map((e) => normalize(e.values));
}

async function jinaEmbed(texts: string[], task: TaskType): Promise<number[][]> {
  const key = process.env.JINA_API_KEY;
  if (!key) throw new Error("JINA_API_KEY is not set");
  const res = await fetch("https://api.jina.ai/v1/embeddings", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.JINA_EMBEDDING_MODEL || "jina-embeddings-v3",
      task: task === "document" ? "retrieval.passage" : "retrieval.query",
      dimensions: EMBEDDING_DIM,
      input: texts,
    }),
  });
  if (!res.ok) {
    throw new Error(`Jina embedding failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as { data: { embedding: number[] }[] };
  return data.data.map((d) => normalize(d.embedding));
}

/** Embed many texts, in batches, for storing in the vector database. */
export async function embedDocuments(texts: string[]): Promise<number[][]> {
  const provider = process.env.EMBEDDING_PROVIDER || "gemini";
  const out: number[][] = [];
  const batchSize = 50;
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const vecs =
      provider === "jina" ? await jinaEmbed(batch, "document") : await geminiEmbed(batch, "document");
    out.push(...vecs);
  }
  return out;
}

/** Embed a single search query. */
export async function embedQuery(text: string): Promise<number[]> {
  const provider = process.env.EMBEDDING_PROVIDER || "gemini";
  const [vec] =
    provider === "jina" ? await jinaEmbed([text], "query") : await geminiEmbed([text], "query");
  return vec;
}

/** pgvector accepts vectors as a string like "[0.1,0.2,...]". */
export function toPgVector(vec: number[]): string {
  return `[${vec.join(",")}]`;
}
