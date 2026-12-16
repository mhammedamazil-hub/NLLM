/** Official Gemini REST API. Keys go only to Google's fixed HTTPS origin.
 * Chat: streamGenerateContent?alt=sse, WHATWG-framed events.
 * Structured artifacts: generateContent + JSON schema, one atomic response.
 * Transport errors are not confused with truncated model output.
 */
import type { ProviderConfig } from "../types";
import {
  AIError, classifyHttpError, readErrorMessage, readSse, safeFetch,
  type AIProvider, type ChatTurn, type FinishReason, type StreamEvent, type StreamOptions,
} from "./types";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; code?: number };
}
function endpoint(config: ProviderConfig, method: string) {
  const model = config.model.replace(/^models\//, "").trim();
  if (!/^[\w.-]+$/.test(model)) throw new AIError("model", "Enter a Gemini model ID, such as gemini-2.5-flash.");
  return `${BASE}/models/${encodeURIComponent(model)}:${method}`;
}
function bodyFor(config: ProviderConfig, turns: ChatTurn[], opts: StreamOptions) {
  const system = turns.filter(t => t.role === "system").map(t => t.content).join("\n\n");
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: turns.filter(t => t.role !== "system").map(t => ({
      role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }],
    })),
    generationConfig: {
      temperature: opts.temperature ?? 0.4,
      maxOutputTokens: opts.maxOutputTokens ?? 8192,
      ...(opts.json ? { responseMimeType: "application/json" } : {}),
      ...(opts.json && opts.jsonSchema ? { responseJsonSchema: opts.jsonSchema } : {}),
      // Flash 2.5 permits disabling its hidden thinking budget. This leaves
      // the requested output budget available for the answer/schema itself.
      ...(/^gemini-2\.5-flash(?:-lite)?$/.test(config.model.replace(/^models\//, ""))
        ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };
}
async function request(config: ProviderConfig, method: string, turns: ChatTurn[], opts: StreamOptions) {
  const res = await safeFetch(endpoint(config, method), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
    body: JSON.stringify(bodyFor(config, turns, opts)), signal: opts.signal,
  });
  if (!res.ok) throw classifyHttpError(res.status, await readErrorMessage(res));
  return res;
}
function decode(value: unknown): GeminiResponse {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AIError("malformed", "Gemini returned an invalid response envelope.");
  return value as GeminiResponse;
}
function checkResponse(json: GeminiResponse): FinishReason {
  if (json.error) throw classifyHttpError(json.error.code ?? 500, json.error.message ?? "Gemini request failed.");
  if (json.promptFeedback?.blockReason)
    throw new AIError("blocked", `Gemini blocked this request (${json.promptFeedback.blockReason}). Try a narrower question.`);
  const reason = json.candidates?.[0]?.finishReason;
  if (!reason || reason === "STOP") return "STOP";
  if (reason === "MAX_TOKENS") return "MAX_TOKENS";
  if (reason === "RECITATION") throw new AIError("blocked", "Gemini stopped to avoid reproducing a long passage. Ask for a summary instead.");
  if (["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"].includes(reason))
    throw new AIError("blocked", `Gemini's content filter stopped the answer (${reason}).`);
  throw new AIError("unknown", `Gemini stopped unexpectedly (${reason}). Try again or select another model.`);
}
function textOf(json: GeminiResponse) {
  return (json.candidates?.[0]?.content?.parts ?? []).filter(p => !p.thought && typeof p.text === "string").map(p => p.text).join("");
}
async function jsonBody(res: Response): Promise<unknown> {
  try { return await res.json(); }
  catch { throw new AIError("malformed", "Gemini's response was incomplete or was not JSON. Please retry."); }
}

/** Google rejects some schemas at compile time; retrying without one keeps JSON mode. */
const SCHEMA_REJECTED = /schema|too many states|constraint|responseJsonSchema|response_json_schema/i;

async function generate(config: ProviderConfig, turns: ChatTurn[], opts: StreamOptions = {}): Promise<string> {
  let res: Response;
  try {
    res = await request(config, "generateContent", turns, opts);
  } catch (err) {
    if (opts.jsonSchema && err instanceof AIError && err.status === 400 && SCHEMA_REJECTED.test(err.message)) {
      res = await request(config, "generateContent", turns, { ...opts, jsonSchema: undefined });
    } else throw err;
  }
  const json = decode(await jsonBody(res));
  const reason = checkResponse(json);
  if (reason === "MAX_TOKENS") throw new AIError("truncated", "Gemini reached its output limit before completing the response.");
  const text = textOf(json);
  if (!text.trim()) throw new AIError("malformed", "Gemini responded without answer text. Try another model or a smaller request.");
  return text;
}

export const geminiProvider: AIProvider = {
  id: "gemini", name: "Google Gemini",
  description: "Connect directly to Google with your own AI Studio key.",
  docsUrl: "https://ai.google.dev/gemini-api/docs/api-key",
  keyPlaceholder: "AIza…", defaultModel: "gemini-2.5-flash",
  supportsBaseUrl: false, requiresKey: true,
  suggestedModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
  async listModels(config) {
    const res = await safeFetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": config.apiKey } });
    if (!res.ok) throw classifyHttpError(res.status, await readErrorMessage(res));
    const json = await jsonBody(res) as { models?: Array<{ name: string; displayName?: string; supportedGenerationMethods?: string[] }> };
    if (!Array.isArray(json.models)) throw new AIError("malformed", "Google did not return a model list.");
    return json.models.filter(m => m.supportedGenerationMethods?.includes("generateContent"))
      .map(m => ({ id: m.name.replace(/^models\//, ""), label: m.displayName || m.name }))
      .filter(m => /gemini/i.test(m.id) && !/embedding|tts|image|audio|live/i.test(m.id));
  },
  async testConnection(config) {
    if (!config.apiKey.trim()) throw new AIError("not_configured", "Enter an API key first.");
    const reply = await generate(config, [{ role: "user", content: "Reply with the single word: ready" }], { maxOutputTokens: 2048, temperature: 0 });
    return { ok: true, detail: `Verified: ${config.model} returned a text response (${reply.trim().length} characters).` };
  },
  generate,
  async *stream(config, turns, opts) {
    for await (const ev of this.streamEvents!(config, turns, opts)) if (ev.type === "text") yield ev.text;
  },
  async *streamEvents(config, turns, opts = {}): AsyncGenerator<StreamEvent, void, void> {
    const res = await request(config, "streamGenerateContent?alt=sse", turns, opts);
    let emitted = false;
    let reason: FinishReason = "STOP";
    const mime = res.headers.get("content-type") ?? "";
    if (mime.includes("application/json")) {
      // Gemini also documents a JSON-array transport. Never feed that to SSE.
      const envelope = await jsonBody(res);
      for (const value of Array.isArray(envelope) ? envelope : [envelope]) {
        const json = decode(value);
        const currentReason = checkResponse(json);
        if (currentReason !== "STOP") reason = currentReason;
        const text = textOf(json);
        if (text) { emitted = true; yield { type: "text", text }; }
      }
    } else {
      if (mime && !mime.includes("text/event-stream"))
        throw new AIError("malformed", "Expected Gemini's event stream but received a different format. Check for a network filter or retry.");
      for await (const payload of readSse(res, opts.signal)) {
        if (!payload.trim() || payload.trim() === "[DONE]") continue;
        let value: unknown;
        try { value = JSON.parse(payload); }
        catch { throw new AIError("malformed", "Gemini sent an invalid JSON event. Any partial answer is kept; retry the request."); }
        const json = decode(value);
        const currentReason = checkResponse(json);
        if (currentReason !== "STOP") reason = currentReason;
        const text = textOf(json);
        if (text) { emitted = true; yield { type: "text", text }; }
      }
    }
    if (!emitted) throw new AIError(reason === "MAX_TOKENS" ? "truncated" : "malformed", "Gemini returned no answer text. Try a smaller request or another model.");
    yield { type: "done", reason };
  },
};
