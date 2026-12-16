import type { ProviderConfig } from "../types";
import { geminiProvider } from "./gemini";
import { openAiCompatibleProviders } from "./openai-compatible";
import {
  AIError,
  type AIProvider,
  type ChatTurn,
  type StreamEvent,
  type StreamOptions,
} from "./types";

/** Order here is the order shown in Settings. */
export const providers: AIProvider[] = [geminiProvider, ...openAiCompatibleProviders];

export function getProvider(id: string): AIProvider | undefined {
  return providers.find((p) => p.id === id);
}

export function requireProvider(config: ProviderConfig | null): { provider: AIProvider; config: ProviderConfig } {
  if (!config) throw new AIError("not_configured", "No AI provider configured. Add your API key in Settings.");
  const provider = getProvider(config.providerId);
  if (!provider) throw new AIError("not_configured", `Unknown provider "${config.providerId}". Re-save your settings.`);
  if (provider.requiresKey && !config.apiKey) throw new AIError("not_configured", "Your API key is missing. Open Settings.");
  if (!config.model) throw new AIError("not_configured", "No model selected. Open Settings.");
  return { provider, config };
}

/**
 * Stream with stop-reason reporting. Providers that implement `streamEvents`
 * report the model's real finish reason; the rest are wrapped so callers
 * always get a uniform event stream ending in a `done` event.
 */
export async function* streamEventsOf(
  provider: AIProvider,
  config: ProviderConfig,
  turns: ChatTurn[],
  opts?: StreamOptions,
): AsyncGenerator<StreamEvent, void, void> {
  if (provider.streamEvents) {
    yield* provider.streamEvents(config, turns, opts);
    return;
  }
  let emitted = false;
  for await (const text of provider.stream(config, turns, opts)) {
    if (text) {
      emitted = true;
      yield { type: "text", text };
    }
  }
  if (!emitted) throw new AIError("malformed", "The model returned no text.");
  yield { type: "done", reason: "STOP" };
}

/** Human-friendly guidance for each error kind. */
export function describeError(err: unknown): { title: string; detail: string; kind: string } {
  if (err instanceof AIError) {
    const titles: Record<string, string> = {
      auth: "API key rejected",
      quota: "Quota exhausted",
      rate_limit: "Rate limited",
      model: "Model unavailable",
      network: "Network / CORS error",
      malformed: "Unexpected response",
      truncated: "Output limit reached",
      aborted: "Stopped",
      blocked: "Blocked by safety filter",
      not_configured: "AI not configured",
      unknown: "Request failed",
    };
    return { title: titles[err.kind] ?? "Request failed", detail: err.message, kind: err.kind };
  }
  if (err instanceof Error) return { title: "Error", detail: err.message, kind: "unknown" };
  return { title: "Error", detail: String(err), kind: "unknown" };
}
