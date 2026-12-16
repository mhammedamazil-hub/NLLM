/**
 * Provider abstraction. Each provider talks to its API *directly from the
 * browser* using the user's own key. Adding a provider = implementing
 * `AIProvider` and registering it in ./registry.ts.
 */
import type { ProviderConfig } from "../types";

export interface ChatTurn {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamOptions {
  signal?: AbortSignal;
  temperature?: number;
  /** Ask the provider for a JSON-only response when it supports it. */
  json?: boolean;
  maxOutputTokens?: number;
  jsonSchema?: Record<string, unknown>;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface ConnectionResult {
  ok: true;
  detail: string;
  models?: ModelInfo[];
}

export interface AIProvider {
  id: string;
  name: string;
  description: string;
  docsUrl: string;
  keyPlaceholder: string;
  defaultModel: string;
  /** Whether the provider accepts a user-specified base URL. */
  supportsBaseUrl: boolean;
  defaultBaseUrl?: string;
  /** Optional hard-coded suggestions shown before live listing. */
  suggestedModels: string[];
  /** Whether a key is required (local servers like Ollama may not need one). */
  requiresKey: boolean;
  corsNote?: string;
  listModels(config: ProviderConfig): Promise<ModelInfo[]>;
  testConnection(config: ProviderConfig): Promise<ConnectionResult>;
  stream(config: ProviderConfig, turns: ChatTurn[], opts?: StreamOptions): AsyncGenerator<string, void, void>;
  /** Complete, non-streaming structured generation (when the provider supports it). */
  generate?(config: ProviderConfig, turns: ChatTurn[], opts?: StreamOptions): Promise<string>;
  /**
   * Optional richer streaming that reports *why* generation stopped
   * (output limit, safety refusal, ...). When absent, the registry wraps
   * stream() and reports STOP.
   */
  streamEvents?(
    config: ProviderConfig,
    turns: ChatTurn[],
    opts?: StreamOptions,
  ): AsyncGenerator<StreamEvent, void, void>;
}

/** Why the model stopped generating. */
export type FinishReason = "STOP" | "MAX_TOKENS" | "SAFETY" | "RECITATION" | "OTHER";

export interface StreamTextEvent {
  type: "text";
  text: string;
}

export interface StreamDoneEvent {
  type: "done";
  reason: FinishReason;
  detail?: string;
}

export type StreamEvent = StreamTextEvent | StreamDoneEvent;

export type AIErrorKind =
  | "auth"
  | "quota"
  | "rate_limit"
  | "model"
  | "network"
  | "malformed"
  | "truncated"
  | "aborted"
  | "blocked"
  | "not_configured"
  | "unknown";

export class AIError extends Error {
  kind: AIErrorKind;
  status?: number;
  constructor(kind: AIErrorKind, message: string, status?: number) {
    super(message);
    this.name = "AIError";
    this.kind = kind;
    this.status = status;
  }
}

/** Map an HTTP status + provider message into a stable error class. */
export function classifyHttpError(status: number, message: string): AIError {
  const m = message || `Request failed with status ${status}`;
  if (status === 401 || status === 403 || /api key|unauthori[sz]ed|invalid.*key|permission/i.test(m))
    return new AIError("auth", `Authentication failed: ${m}`, status);
  if (status === 429) {
    if (/quota|billing|exceeded your current/i.test(m)) return new AIError("quota", `Quota exceeded: ${m}`, status);
    return new AIError("rate_limit", `Rate limited: ${m}`, status);
  }
  if (status === 404 || /model.*not (found|exist)|unsupported model|does not exist/i.test(m))
    return new AIError("model", `Model problem: ${m}`, status);
  if (status === 400) return new AIError("malformed", `Bad request: ${m}`, status);
  if (status >= 500) return new AIError("network", `Provider error (${status}): ${m}`, status);
  return new AIError("unknown", m, status);
}

/** Wrap fetch so network/CORS failures and aborts become AIErrors. */
export async function safeFetch(input: string, init: RequestInit): Promise<Response> {
  try {
    const signal = typeof AbortSignal.any === "function"
      ? AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(120_000)])
      : init.signal;
    return await fetch(input, { ...init, signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw new AIError("aborted", "Generation stopped.");
    throw new AIError(
      "network",
      "Network request failed. This is usually an offline connection, a blocked/CORS-restricted endpoint, or an invalid base URL.",
    );
  }
}

/**
 * WHATWG SSE framing, independent of network chunk boundaries.
 * CRLF, lone CR and LF all terminate lines. A blank LINE terminates an event;
 * a TCP chunk does not. CRLF may straddle reads, as may a UTF-8 code point.
 * https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation
 */
export async function* readSse(res: Response, signal?: AbortSignal): AsyncGenerator<string, void, void> {
  if (!res.body) throw new AIError("malformed", "Provider returned an empty response body.");
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "";
  let data: string[] = [];
  let skipLF = false;
  let eventSize = 0;
  let ended = false;
  const MAX_EVENT_CHARS = 2_000_000;
  const aborted = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", aborted, { once: true });

  const consumeLine = (): string | undefined => {
    const value = line;
    line = "";
    if (value === "") {
      const payload = data.length ? data.join("\n") : undefined;
      data = [];
      eventSize = 0;
      return payload;
    }
    if (value.startsWith(":")) return;
    const colon = value.indexOf(":");
    const field = colon < 0 ? value : value.slice(0, colon);
    let content = colon < 0 ? "" : value.slice(colon + 1);
    if (content.startsWith(" ")) content = content.slice(1);
    if (field === "data") data.push(content);
  };

  try {
    for (;;) {
      if (signal?.aborted) throw new AIError("aborted", "Generation stopped.");
      const { value, done } = await reader.read();
      if (signal?.aborted) throw new AIError("aborted", "Generation stopped.");
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      for (const ch of text) {
        if (skipLF) {
          skipLF = false;
          if (ch === "\n") continue;
        }
        if (ch === "\r" || ch === "\n") {
          skipLF = ch === "\r";
          const event = consumeLine();
          if (event !== undefined) yield event;
        } else {
          line += ch;
          if (++eventSize > MAX_EVENT_CHARS) throw new AIError("malformed", "A provider event exceeded the 2 MB safety limit.");
        }
      }
      if (done) {
        ended = true;
        // Provider-specific tolerance: accept a complete final data line at EOF.
        // Invalid/truncated JSON still fails in the provider decoder, never fabricated.
        if (line) consumeLine();
        if (data.length) yield data.join("\n");
        break;
      }
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError"))
      throw new AIError("aborted", "Generation stopped.");
    if (err instanceof AIError) throw err;
    throw new AIError("network", "The response stream was interrupted. Your partial answer is retained; retry when connected.");
  } finally {
    signal?.removeEventListener("abort", aborted);
    if (!ended) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { error?: { message?: string; status?: string } | string; message?: string };
      if (typeof json.error === "string") return json.error;
      return json.error?.message || json.message || text.slice(0, 300);
    } catch {
      return text.slice(0, 300) || res.statusText;
    }
  } catch {
    return res.statusText;
  }
}
