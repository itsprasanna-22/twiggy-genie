// Any OpenAI-compatible endpoint with tool calling (Groq, Gemini, OpenRouter, ...), streamed.
export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string }; [k: string]: unknown }
export type Msg = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export interface Usage { prompt_tokens: number; completion_tokens: number }
export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: unknown } };
export type LLM = (messages: Msg[], tools: ToolDef[], onText: (d: string) => void) => Promise<{ message: Msg; usage: Usage }>;

export const chat: LLM = async (messages, tools, onText) => {
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error("LLM_API_KEY is not set");
  const url = `${process.env.LLM_BASE_URL ?? "https://api.groq.com/openai/v1"}/chat/completions`;
  const body = JSON.stringify({ model: process.env.LLM_MODEL ?? "openai/gpt-oss-120b", messages, tools, temperature: 0.2, stream: true, stream_options: { include_usage: true } });
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body, signal: AbortSignal.timeout(60_000) });
    if (res.status !== 429 || attempt >= 5) break; // free tiers rate-limit often
    await new Promise((r) => setTimeout(r, Number(res.headers.get("retry-after") ?? 2 ** attempt * 2) * 1000));
  }
  if (!res.ok) throw new Error(`LLM error ${res.status}: ${(await res.text()).slice(0, 300)}`);

  let content = "", buf = "";
  const calls: ToolCall[] = [];
  let usage: Usage = { prompt_tokens: 0, completion_tokens: 0 };
  const decoder = new TextDecoder();
  for await (const chunk of res.body as any) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
      const j = JSON.parse(line.slice(5));
      if (j.usage) usage = j.usage;
      const d = j.choices?.[0]?.delta;
      if (d?.content) { content += d.content; onText(d.content); }
      for (const t of d?.tool_calls ?? []) {
        // some providers omit index and send each call whole
        const i = t.index ?? (t.id ? calls.length : calls.length - 1);
        const cur = (calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        const { index, function: fn, id, ...extra } = t;
        Object.assign(cur, extra); // keeps provider fields such as Gemini thought signatures
        if (id) cur.id = id;
        if (fn?.name) cur.function.name = fn.name;
        if (fn?.arguments) cur.function.arguments += fn.arguments;
      }
    }
  }
  const tool_calls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  return { message: { role: "assistant", content: content || null, ...(tool_calls.length ? { tool_calls } : {}) }, usage };
};
