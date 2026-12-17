import { FUNCTION_DECLARATIONS, SYSTEM_PROMPT } from "./tools.ts";
import type { Msg, LlmResult } from "./llm.ts";

export type GeminiCall = { name: string; args: Record<string, unknown> };
export type GeminiPart = Record<string, unknown>;
export type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };
export type GeminiResult =
  | { ok: true; text: string; calls: GeminiCall[]; parts: GeminiPart[]; model: string }
  | { ok: false; reason: "not_configured" | "quota" | "unavailable" | "bad_response"; message: string };

export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";

// Pure: turn a Gemini REST response body into text + proposed calls (+ the raw parts, which must be
// echoed back verbatim when we answer a function call). Unit-tested.
export function parseGemini(body: unknown): { text: string; calls: GeminiCall[]; parts: GeminiPart[] } | null {
  const parts = (body as { candidates?: { content?: { parts?: GeminiPart[] } }[] })?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  let text = "";
  const calls: GeminiCall[] = [];
  for (const p of parts) {
    if (typeof p.text === "string" && p.thought !== true) text += p.text;
    const fc = p.functionCall as { name?: unknown; args?: unknown } | undefined;
    if (fc && typeof fc.name === "string") calls.push({ name: fc.name, args: (fc.args && typeof fc.args === "object" ? fc.args : {}) as Record<string, unknown> });
  }
  return { text: text.trim(), calls, parts };
}

export const textContent = (role: "user" | "model", text: string): GeminiContent => ({ role, parts: [{ text }] });

export async function askGemini(contents: GeminiContent[], context: string): Promise<GeminiResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured", message: "The assistant has no Gemini key yet. Add GEMINI_API_KEY in Vercel to switch it on." };
  const model = process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\n${context}` }] },
        contents,
        tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
        toolConfig: { functionCallingConfig: { mode: "AUTO" } },
        generationConfig: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (res.status === 429) return { ok: false, reason: "quota", message: "Gemini's free limit is reached for now. Your note can be saved to the Inbox instead." };
    if (!res.ok) return { ok: false, reason: "unavailable", message: `Gemini is unavailable right now (HTTP ${res.status}).` };
    const parsed = parseGemini(await res.json());
    if (!parsed) return { ok: false, reason: "bad_response", message: "Gemini returned an answer the app could not read." };
    return { ok: true, ...parsed, model };
  } catch {
    return { ok: false, reason: "unavailable", message: "Could not reach Gemini (timeout or network)." };
  }
}

// Neutral messages -> Gemini "contents". An assistant turn that came from Gemini is echoed back with its raw parts
// (Gemini needs them for function calling); one that came from another provider is rebuilt from its text and calls.
export function toGeminiContents(msgs: Msg[]): GeminiContent[] {
  return msgs.map((m): GeminiContent => {
    if (m.role === "user") return { role: "user", parts: [...(m.files ?? []).map((f) => ({ inlineData: { mimeType: f.mime, data: f.data } })), { text: m.text }] };
    if (m.role === "assistant") {
      if (m.provider === "gemini" && Array.isArray(m.raw)) return { role: "model", parts: m.raw as GeminiPart[] };
      const parts: GeminiPart[] = [];
      if (m.text) parts.push({ text: m.text });
      for (const c of m.calls) parts.push({ functionCall: { name: c.name, args: c.args } });
      return { role: "model", parts: parts.length ? parts : [{ text: "…" }] };
    }
    return { role: "user", parts: m.results.map((r) => ({ functionResponse: { name: r.name, response: { output: r.output } } })) };
  });
}

// Gemini 2.5 "thinks" before answering, which adds seconds. For this assistant a thinking budget of 0 is faster and
// still follows the tools well. Other model families use different settings, so only 2.5 gets it.
export function generationConfig(model: string, think = false) {
  return { temperature: 0.2, ...(/gemini-2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: think ? 1024 : 0 } } : {}) };
}

export async function geminiChat(msgs: Msg[], context: string, think = false): Promise<LlmResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured", message: "No Gemini key is set." };
  const model = process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  const call = (withThinking: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\n${context}` }] },
      contents: toGeminiContents(msgs),
      tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
      toolConfig: { functionCallingConfig: { mode: "AUTO" } },
      generationConfig: withThinking ? generationConfig(model, think) : { temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(25000),
  });
  try {
    let res = await call(true);
    if (res.status === 400) res = await call(false);   // a model that rejects the thinking setting
    if (res.status === 429) {
      // The free tier also limits requests per MINUTE; a short wait often clears that, so wait once (max 6 s) before giving up.
      const wait = retryDelayMs(await res.text().catch(() => ""));
      if (wait !== null && wait <= 6000) { await new Promise((r) => setTimeout(r, wait)); res = await call(true); }
    }
    if (res.status === 429) return { ok: false, reason: "quota", message: "Gemini's free limit is reached for now." };
    if (!res.ok) return { ok: false, reason: "unavailable", message: `Gemini is unavailable right now (HTTP ${res.status}).` };
    const parsed = parseGemini(await res.json());
    if (!parsed) return { ok: false, reason: "bad_response", message: "Gemini returned an answer the app could not read." };
    return { ok: true, text: parsed.text, calls: parsed.calls.map((c, i) => ({ id: `g${i}`, name: c.name, args: c.args })), raw: parsed.parts, model, provider: "gemini" };
  } catch {
    return { ok: false, reason: "unavailable", message: "Could not reach Gemini (timeout or network)." };
  }
}

// Web search for the assistant. Gemini cannot mix Google Search with our own tools in one request, so the search is its own
// small request: the model searches, answers briefly, and the sources it used come back with it.
export type WebAnswer = { answer: string; sources: { title: string; url: string }[] };
export async function geminiSearch(query: string): Promise<WebAnswer | { error: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { error: "Web search needs a Gemini key." };
  const model = process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "Answer the question using Google Search. Plain, simple English, short sentences, under 150 words. Give ONE typical value per item (for a price: a typical price and the unit), not wide ranges, and say that prices vary, once if needed. No marketing words. Say briefly when sources disagree. For Pakistan, prefer local sources and prices in PKR." }] },
        contents: [{ role: "user", parts: [{ text: query.slice(0, 500) }] }],
        tools: [{ google_search: {} }], generationConfig: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (res.status === 429) return { error: "The search allowance is used up for now. Try again later." };
    if (!res.ok) return { error: `Search is unavailable right now (HTTP ${res.status}).` };
    return parseSearch(await res.json());
  } catch { return { error: "Could not reach the search service." }; }
}
export function parseSearch(body: unknown): WebAnswer | { error: string } {
  const c = (body as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[] })?.candidates?.[0];
  const answer = (c?.content?.parts ?? []).filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("").trim();
  if (!answer) return { error: "The search returned no answer." };
  const seen = new Set<string>();
  const sources = (c?.groundingMetadata?.groundingChunks ?? []).flatMap((g) => g.web?.uri && !seen.has(g.web.uri) ? (seen.add(g.web.uri), [{ title: String(g.web.title ?? g.web.uri), url: g.web.uri }]) : []).slice(0, 5);
  return { answer, sources };
}

/** Gemini says how long to wait in its 429 body, e.g. "retryDelay": "4s". Null when it gives no short delay (daily limit). */
export function retryDelayMs(body: string): number | null {
  const m = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return m ? Math.ceil(Number(m[1]) * 1000) + 300 : null;
}
