/**
 * OpenAI-compatible Chat Completions provider family.
 *
 * Endpoints (relative to base URL):
 *   GET  /models             -> { data: [{ id }] }
 *   POST /chat/completions   -> SSE with `data: {...}` and a final `data: [DONE]`
 * Auth: `Authorization: Bearer <key>`.
 *
 * Presets below are services that document browser-callable (CORS-enabled)
 * endpoints. Self-hosted servers (Ollama, LM Studio) need CORS enabled
 * locally, e.g. `OLLAMA_ORIGINS=*`.
 *
 * streamEvents() maps finish_reason "length" to MAX_TOKENS so the app can
 * continue long answers or retry artifacts with a tighter brief.
 */
import type { ProviderConfig } from "../types";
import {
  AIError,
  classifyHttpError,
  readErrorMessage,
  readSse,
  safeFetch,
  type AIProvider,
  type FinishReason,
  type ModelInfo,
  type StreamEvent,
  type StreamOptions,
} from "./types";

interface Preset {
  id: string;
  name: string;
  description: string;
  docsUrl: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  requiresKey: boolean;
  keyPlaceholder: string;
  supportsJsonMode: boolean;
  corsNote?: string;
}

const PRESETS: Preset[] = [
  {
    id: "openai",
    name: "OpenAI",
    description: "GPT models through the OpenAI platform API.",
    docsUrl: "https://platform.openai.com/api-keys",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"],
    requiresKey: true,
    keyPlaceholder: "sk-…",
    supportsJsonMode: true,
  },
  {
    id: "groq",
    name: "Groq",
    description: "Fast open-weight models (Llama, Gemma…) with a free tier.",
    docsUrl: "https://console.groq.com/keys",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    suggestedModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    requiresKey: true,
    keyPlaceholder: "gsk_…",
    supportsJsonMode: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description: "One key for many hosted models.",
    docsUrl: "https://openrouter.ai/keys",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.5-flash",
    suggestedModels: ["google/gemini-2.5-flash", "openai/gpt-4o-mini", "anthropic/claude-3.5-haiku"],
    requiresKey: true,
    keyPlaceholder: "sk-or-…",
    supportsJsonMode: false,
  },
  {
    id: "ollama",
    name: "Ollama / local server",
    description: "Any OpenAI-compatible server on your machine (Ollama, LM Studio, vLLM).",
    docsUrl: "https://github.com/ollama/ollama/blob/main/docs/openai.md",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "llama3.2",
    suggestedModels: ["llama3.2", "qwen2.5", "mistral"],
    requiresKey: false,
    keyPlaceholder: "(optional)",
    supportsJsonMode: false,
    corsNote:
      "Local servers must allow browser origins. For Ollama start it with OLLAMA_ORIGINS=* (or your site origin).",
  },
];

interface CompletionChunk {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
  error?: { message?: string; code?: number | string };
}

function headers(config: ProviderConfig): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey.trim()) h.Authorization = `Bearer ${config.apiKey.trim()}`;
  if (config.providerId === "openrouter" && typeof location !== "undefined") {
    h["HTTP-Referer"] = location.origin;
    h["X-Title"] = "Marginalia";
  }
  return h;
}

function makeProvider(preset: Preset): AIProvider {
  const base = (config: ProviderConfig) => (config.baseUrl?.trim() || preset.baseUrl).replace(/\/+$/, "");

  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    docsUrl: preset.docsUrl,
    keyPlaceholder: preset.keyPlaceholder,
    defaultModel: preset.defaultModel,
    supportsBaseUrl: true,
    defaultBaseUrl: preset.baseUrl,
    suggestedModels: preset.suggestedModels,
    requiresKey: preset.requiresKey,
    corsNote: preset.corsNote,

    async listModels(config) {
      const res = await safeFetch(`${base(config)}/models`, { headers: headers(config) });
      if (!res.ok) throw classifyHttpError(res.status, await readErrorMessage(res));
      const json = (await res.json()) as { data?: Array<{ id: string; name?: string }> };
      const models: ModelInfo[] = (json.data ?? []).map((m) => ({ id: m.id, label: m.name || m.id }));
      return models.sort((a, b) => a.id.localeCompare(b.id));
    },

    async testConnection(config) {
      if (preset.requiresKey && !config.apiKey.trim()) throw new AIError("not_configured", "Enter an API key first.");
      let models: ModelInfo[] = [];
      try {
        models = await this.listModels(config);
      } catch (err) {
        // Some gateways don't expose /models; the completion probe below is authoritative.
        if (err instanceof AIError && (err.kind === "auth" || err.kind === "network")) throw err;
      }
      const res = await safeFetch(`${base(config)}/chat/completions`, {
        method: "POST",
        headers: headers(config),
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "user", content: "Reply with the single word: ready" }],
          max_tokens: 8,
          temperature: 0,
          stream: false,
        }),
      });
      if (!res.ok) throw classifyHttpError(res.status, await readErrorMessage(res));
      return {
        ok: true,
        detail: `Connected to ${base(config)}. ${models.length ? `${models.length} models listed. ` : ""}Model "${config.model}" responded.`,
        models,
      };
    },

    async *stream(config, turns, opts: StreamOptions = {}) {
      for await (const ev of this.streamEvents!(config, turns, opts)) {
        if (ev.type === "text") yield ev.text;
      }
    },

    async *streamEvents(config, turns, opts: StreamOptions = {}): AsyncGenerator<StreamEvent, void, void> {
      const body: Record<string, unknown> = {
        model: config.model,
        messages: turns.map((t) => ({ role: t.role, content: t.content })),
        stream: true,
        temperature: opts.temperature ?? 0.4,
        ...(opts.maxOutputTokens ? { max_tokens: opts.maxOutputTokens } : {}),
        ...(opts.json && preset.supportsJsonMode ? { response_format: { type: "json_object" } } : {}),
      };
      const res = await safeFetch(`${base(config)}/chat/completions`, {
        method: "POST",
        headers: headers(config),
        body: JSON.stringify(body),
        signal: opts.signal,
      });
      if (!res.ok) throw classifyHttpError(res.status, await readErrorMessage(res));

      let emitted = false;
      let reason: FinishReason = "STOP";
      let detail: string | undefined;
      for await (const data of readSse(res, opts.signal)) {
        if (data === "[DONE]") break;
        let chunk: CompletionChunk;
        try {
          chunk = JSON.parse(data) as CompletionChunk;
        } catch {
          throw new AIError("malformed", "Received a malformed stream chunk from the provider.");
        }
        if (chunk.error) throw classifyHttpError(Number(chunk.error.code) || 500, chunk.error.message ?? "Stream error");
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          emitted = true;
          yield { type: "text", text: delta };
        }
        const finish = chunk.choices?.[0]?.finish_reason;
        if (finish === "content_filter")
          throw new AIError("blocked", "The response was blocked by the provider's content filter. Try a narrower, neutrally phrased question.");
        if (finish === "length") reason = "MAX_TOKENS";
        else if (finish && finish !== "stop") {
          reason = "OTHER";
          detail = finish;
        }
      }
      if (!emitted) {
        if (reason === "MAX_TOKENS")
          throw new AIError("malformed", "The model hit its output limit before producing any text. Try a narrower request or fewer sources.");
        throw new AIError("malformed", "The model returned no text.");
      }
      yield { type: "done", reason, detail };
    },
  };
}

export const openAiCompatibleProviders: AIProvider[] = PRESETS.map(makeProvider);
