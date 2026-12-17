import type { Message, Source, Citation } from "../types";
import type { BuiltPrompt, Chunk } from "./context";

type RustPromptRequest = {
  question: string;
  history: Message[];
  sources: Source[];
  texts: Map<string, string>;
  budget: number;
  notebookTitle: string;
  notebookDescription?: string;
  maxHistory?: number;
};

type RustCoreExports = {
  memory: WebAssembly.Memory;
  marginalia_alloc(length: number): number;
  marginalia_free(pointer: number, length: number): void;
  marginalia_strip_citations(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_linkify_citations(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_normalize_text(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_build_artifact_prompt(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_build_chat_prompt(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_render_context(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_build_chunks(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
  marginalia_select_chunks(
    inputPointer: number,
    inputLength: number,
    outputPointer: number,
    outputCapacity: number,
  ): number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
let corePromise: Promise<RustCoreExports> | undefined;

async function loadCore(): Promise<RustCoreExports> {
  const response = await fetch("/marginalia_core.wasm");
  if (!response.ok) {
    throw new Error(`Rust grounding module could not be loaded (${response.status}). Rebuild the app with Rust/WASM enabled.`);
  }
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const exports = instance.exports as unknown as RustCoreExports;
  if (
    !(exports.memory instanceof WebAssembly.Memory)
    || typeof exports.marginalia_linkify_citations !== "function"
    || typeof exports.marginalia_strip_citations !== "function"
    || typeof exports.marginalia_normalize_text !== "function"
    || typeof exports.marginalia_build_chunks !== "function"
    || typeof exports.marginalia_build_artifact_prompt !== "function"
    || typeof exports.marginalia_build_chat_prompt !== "function"
    || typeof exports.marginalia_render_context !== "function"
    || typeof exports.marginalia_select_chunks !== "function"
  ) {
    throw new Error("The grounding module has an incompatible Rust/WASM ABI.");
  }
  return exports;
}

function core(): Promise<RustCoreExports> {
  corePromise ??= loadCore().catch((error: unknown) => {
    corePromise = undefined;
    throw error;
  });
  return corePromise;
}

function u32(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new RangeError(`${label} must be a non-negative 32-bit integer.`);
  }
  return value;
}

class PacketBuilder {
  private readonly parts: Uint8Array[] = [];
  private size = 0;

  number(value: number, label = "packet field"): void {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, u32(value, label), true);
    this.parts.push(bytes);
    this.size += bytes.length;
  }

  string(value: string): void {
    const bytes = encoder.encode(value);
    this.number(bytes.length, "string length");
    this.parts.push(bytes);
    this.size += bytes.length;
  }

  finish(): Uint8Array {
    const packet = new Uint8Array(this.size);
    let cursor = 0;
    for (const part of this.parts) {
      packet.set(part, cursor);
      cursor += part.length;
    }
    return packet;
  }
}

function encodeString(value: string): Uint8Array {
  const packet = new PacketBuilder();
  packet.string(value);
  return packet.finish();
}

function decodeString(packet: Uint8Array): string {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  if (packet.length < 4) throw new Error("Rust grounding module returned a truncated string.");
  const length = view.getUint32(0, true);
  if (length !== packet.length - 4) throw new Error("Rust grounding module returned an invalid string length.");
  return decoder.decode(packet.subarray(4));
}

function encodePromptRequest(args: RustPromptRequest): Uint8Array {
  const packet = new PacketBuilder();
  packet.string(args.question);
  packet.number(args.budget, "budget");
  packet.string(args.notebookTitle);
  packet.number(args.notebookDescription === undefined ? 0 : 1);
  if (args.notebookDescription !== undefined) packet.string(args.notebookDescription);
  packet.number(args.maxHistory === undefined ? 0 : 1);
  if (args.maxHistory !== undefined) packet.number(args.maxHistory, "maxHistory");
  packet.number(args.sources.length, "source count");
  for (const source of args.sources) {
    packet.string(source.id);
    packet.string(source.name);
    packet.string(source.type);
    packet.number(source.meta.pages === undefined ? 0 : 1);
    if (source.meta.pages !== undefined) packet.number(source.meta.pages, "source pages");
    const text = args.texts.get(source.id);
    packet.number(text === undefined ? 0 : 1);
    if (text !== undefined) packet.string(text);
  }
  packet.number(args.history.length, "history count");
  for (const message of args.history) {
    packet.string(message.role);
    packet.string(message.content);
    packet.number(message.error === undefined ? 0 : 1);
    if (message.error !== undefined) packet.string(message.error);
  }
  return packet.finish();
}

function encodeRequest(chunks: Chunk[], query: string, budget: number): Uint8Array {
  const queryBytes = encoder.encode(query);
  const records = chunks.map((chunk) => ({
    chunk,
    sourceId: encoder.encode(chunk.sourceId),
    sourceName: encoder.encode(chunk.sourceName),
    text: encoder.encode(chunk.text),
    label: encoder.encode(chunk.label),
  }));
  let size = 12 + queryBytes.length;
  for (const { chunk, sourceId, sourceName, text, label } of records) {
    u32(chunk.sourceIndex, "sourceIndex");
    u32(chunk.chunkIndex, "chunkIndex");
    size += 24 + sourceId.length + sourceName.length + text.length + label.length;
  }
  const packet = new Uint8Array(size);
  const view = new DataView(packet.buffer);
  let cursor = 0;
  const writeNumber = (value: number) => {
    view.setUint32(cursor, u32(value, "packet field"), true);
    cursor += 4;
  };
  const writeString = (bytes: Uint8Array) => {
    writeNumber(bytes.length);
    packet.set(bytes, cursor);
    cursor += bytes.length;
  };
  writeString(queryBytes);
  writeNumber(budget);
  writeNumber(records.length);
  for (const { chunk, sourceId, sourceName, text, label } of records) {
    writeString(sourceId);
    writeString(sourceName);
    writeNumber(chunk.sourceIndex);
    writeNumber(chunk.chunkIndex);
    writeString(text);
    writeString(label);
  }
  return packet;
}

function encodeBuildRequest(sources: Source[], texts: Map<string, string>): Uint8Array {
  const records = sources.map((source) => ({
    source,
    id: encoder.encode(source.id),
    name: encoder.encode(source.name),
    type: encoder.encode(source.type),
    text: texts.get(source.id),
  }));
  let size = 4;
  for (const { source, id, name, type, text } of records) {
    u32(source.meta.pages ?? 0, "source pages");
    size += 20 + id.length + name.length + type.length;
    if (source.meta.pages !== undefined) size += 4;
    if (text !== undefined) size += 4 + encoder.encode(text).length;
  }
  const packet = new Uint8Array(size);
  const view = new DataView(packet.buffer);
  let cursor = 0;
  const writeNumber = (value: number) => {
    view.setUint32(cursor, u32(value, "packet field"), true);
    cursor += 4;
  };
  const writeString = (bytes: Uint8Array) => {
    writeNumber(bytes.length);
    packet.set(bytes, cursor);
    cursor += bytes.length;
  };
  writeNumber(records.length);
  for (const { source, id, name, type, text } of records) {
    writeString(id);
    writeString(name);
    writeString(type);
    writeNumber(source.meta.pages === undefined ? 0 : 1);
    if (source.meta.pages !== undefined) writeNumber(source.meta.pages);
    writeNumber(text === undefined ? 0 : 1);
    if (text !== undefined) writeString(encoder.encode(text));
  }
  return packet;
}

function encodeRenderRequest(chunks: Chunk[], sources: Source[]): Uint8Array {
  const sourceRecords = sources.map((source) => ({
    source,
    id: encoder.encode(source.id),
    name: encoder.encode(source.name),
    type: encoder.encode(source.type),
  }));
  const chunkRecords = chunks.map((chunk) => ({
    chunk,
    sourceId: encoder.encode(chunk.sourceId),
    sourceName: encoder.encode(chunk.sourceName),
    text: encoder.encode(chunk.text),
    label: encoder.encode(chunk.label),
  }));
  let size = 8;
  for (const { source, id, name, type } of sourceRecords) {
    u32(source.meta.pages ?? 0, "source pages");
    size += 16 + id.length + name.length + type.length;
    if (source.meta.pages !== undefined) size += 4;
  }
  for (const { chunk, sourceId, sourceName, text, label } of chunkRecords) {
    u32(chunk.sourceIndex, "sourceIndex");
    u32(chunk.chunkIndex, "chunkIndex");
    size += 24 + sourceId.length + sourceName.length + text.length + label.length;
  }
  const packet = new Uint8Array(size);
  const view = new DataView(packet.buffer);
  let cursor = 0;
  const writeNumber = (value: number) => {
    view.setUint32(cursor, u32(value, "packet field"), true);
    cursor += 4;
  };
  const writeString = (bytes: Uint8Array) => {
    writeNumber(bytes.length);
    packet.set(bytes, cursor);
    cursor += bytes.length;
  };
  writeNumber(sourceRecords.length);
  for (const { source, id, name, type } of sourceRecords) {
    writeString(id);
    writeString(name);
    writeString(type);
    writeNumber(source.meta.pages === undefined ? 0 : 1);
    if (source.meta.pages !== undefined) writeNumber(source.meta.pages);
  }
  writeNumber(chunkRecords.length);
  for (const { chunk, sourceId, sourceName, text, label } of chunkRecords) {
    writeString(sourceId);
    writeString(sourceName);
    writeNumber(chunk.sourceIndex);
    writeNumber(chunk.chunkIndex);
    writeString(text);
    writeString(label);
  }
  return packet;
}

function decodeRenderedContext(packet: Uint8Array): { context: string; citations: Citation[] } {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let cursor = 0;
  const readNumber = (): number => {
    if (cursor + 4 > packet.length) throw new Error("Rust grounding module returned a truncated packet.");
    const value = view.getUint32(cursor, true);
    cursor += 4;
    return value;
  };
  const readString = (): string => {
    const length = readNumber();
    if (cursor + length > packet.length) throw new Error("Rust grounding module returned an invalid string length.");
    const value = decoder.decode(packet.subarray(cursor, cursor + length));
    cursor += length;
    return value;
  };
  const context = readString();
  const count = readNumber();
  if (count > 100_000) throw new Error("Rust grounding module returned an unreasonable citation count.");
  const citations: Citation[] = [];
  for (let index = 0; index < count; index++) {
    citations.push({
      label: readString(),
      sourceId: readString(),
      sourceName: readString(),
      chunkIndex: readNumber(),
      quote: readString(),
    });
  }
  if (cursor !== packet.length) throw new Error("Rust grounding module returned trailing data.");
  return { context, citations };
}

function decodeChunks(packet: Uint8Array): Chunk[] {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let cursor = 0;
  const readNumber = (): number => {
    if (cursor + 4 > packet.length) throw new Error("Rust grounding module returned a truncated packet.");
    const value = view.getUint32(cursor, true);
    cursor += 4;
    return value;
  };
  const readString = (): string => {
    const length = readNumber();
    if (cursor + length > packet.length) throw new Error("Rust grounding module returned an invalid string length.");
    const value = decoder.decode(packet.subarray(cursor, cursor + length));
    cursor += length;
    return value;
  };
  const count = readNumber();
  if (count > 100_000) throw new Error("Rust grounding module returned an unreasonable chunk count.");
  const chunks: Chunk[] = [];
  for (let index = 0; index < count; index++) {
    const sourceId = readString();
    const sourceName = readString();
    const sourceIndex = readNumber();
    const chunkIndex = readNumber();
    const text = readString();
    const label = readString();
    chunks.push({ sourceId, sourceName, sourceIndex, chunkIndex, text, label });
  }
  if (cursor !== packet.length) throw new Error("Rust grounding module returned trailing data.");
  return chunks;
}

function decodeTurns(packet: Uint8Array): BuiltPrompt["turns"] {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let cursor = 0;
  const readNumber = (): number => {
    if (cursor + 4 > packet.length) throw new Error("Rust grounding module returned a truncated turn packet.");
    const value = view.getUint32(cursor, true);
    cursor += 4;
    return value;
  };
  const readString = (): string => {
    const length = readNumber();
    if (cursor + length > packet.length) throw new Error("Rust grounding module returned an invalid turn string.");
    const value = decoder.decode(packet.subarray(cursor, cursor + length));
    cursor += length;
    return value;
  };
  const count = readNumber();
  if (count > 100_000) throw new Error("Rust grounding module returned an unreasonable turn count.");
  const turns: BuiltPrompt["turns"] = [];
  for (let index = 0; index < count; index++) {
    turns.push({ role: readString() as BuiltPrompt["turns"][number]["role"], content: readString() });
  }
  if (cursor !== packet.length) throw new Error("Rust grounding module returned trailing turn data.");
  return turns;
}

function decodeBuiltPrompt(packet: Uint8Array): BuiltPrompt {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let cursor = 0;
  const readNumber = (): number => {
    if (cursor + 4 > packet.length) throw new Error("Rust grounding module returned a truncated prompt.");
    const value = view.getUint32(cursor, true);
    cursor += 4;
    return value;
  };
  const readString = (): string => {
    const length = readNumber();
    if (cursor + length > packet.length) throw new Error("Rust grounding module returned an invalid prompt string.");
    const value = decoder.decode(packet.subarray(cursor, cursor + length));
    cursor += length;
    return value;
  };
  const turnCount = readNumber();
  if (turnCount > 100_000) throw new Error("Rust grounding module returned an unreasonable turn count.");
  const turns: BuiltPrompt["turns"] = [];
  for (let index = 0; index < turnCount; index++) {
    turns.push({ role: readString() as BuiltPrompt["turns"][number]["role"], content: readString() });
  }
  const citationCount = readNumber();
  if (citationCount > 100_000) throw new Error("Rust grounding module returned an unreasonable citation count.");
  const citations: Citation[] = [];
  for (let index = 0; index < citationCount; index++) {
    citations.push({
      label: readString(),
      sourceId: readString(),
      sourceName: readString(),
      chunkIndex: readNumber(),
      quote: readString(),
    });
  }
  const result: BuiltPrompt = {
    turns,
    citations,
    chunksSent: readNumber(),
    chunksTotal: readNumber(),
    charsSent: readNumber(),
  };
  if (cursor !== packet.length) throw new Error("Rust grounding module returned trailing prompt data.");
  return result;
}

type WasmOperation = (
  wasm: RustCoreExports,
  inputPointer: number,
  inputLength: number,
  outputPointer: number,
  outputCapacity: number,
) => number;

async function invokeRust(packet: Uint8Array, operation: WasmOperation): Promise<Uint8Array> {
  const wasm = await core();
  if (packet.length > 0xffff_ffff) throw new RangeError("Grounding request is too large for the WASM ABI.");
  const inputPointer = wasm.marginalia_alloc(packet.length);
  new Uint8Array(wasm.memory.buffer, inputPointer, packet.length).set(packet);
  let outputPointer = 0;
  let outputCapacity = 0;
  try {
    const required = operation(wasm, inputPointer, packet.length, 0, 0);
    if (required >= 0 || required === -1) throw new Error("Rust grounding module rejected the request.");
    outputCapacity = -required;
    outputPointer = wasm.marginalia_alloc(outputCapacity);
    const written = operation(wasm, inputPointer, packet.length, outputPointer, outputCapacity);
    if (written < 0 || written !== outputCapacity) throw new Error("Rust grounding module failed to write its response.");
    return new Uint8Array(wasm.memory.buffer, outputPointer, written).slice();
  } finally {
    if (outputPointer) wasm.marginalia_free(outputPointer, outputCapacity);
    wasm.marginalia_free(inputPointer, packet.length);
  }
}

/** Assemble an artifact prompt's system and user turns in Rust/WASM. */
export async function buildArtifactPromptRust(
  systemPrefix: string,
  context: string,
  userPrompt: string,
): Promise<BuiltPrompt["turns"]> {
  const packet = new PacketBuilder();
  packet.string(systemPrefix);
  packet.string(context);
  packet.string(userPrompt);
  const response = await invokeRust(
    packet.finish(),
    (wasm, input, length, output, capacity) => wasm.marginalia_build_artifact_prompt(input, length, output, capacity),
  );
  return decodeTurns(response);
}

/** Rewrite citation labels into renderer links in Rust/WASM. */
export async function linkifyCitationsRust(markdown: string): Promise<string> {
  const response = await invokeRust(
    encodeString(markdown),
    (wasm, input, length, output, capacity) => wasm.marginalia_linkify_citations(input, length, output, capacity),
  );
  return decodeString(response);
}

/** Remove citation tokens for text-only output in Rust/WASM. */
export async function stripCitationsRust(markdown: string): Promise<string> {
  const response = await invokeRust(
    encodeString(markdown),
    (wasm, input, length, output, capacity) => wasm.marginalia_strip_citations(input, length, output, capacity),
  );
  return decodeString(response);
}

/** Normalize imported source text in the Rust/WASM core. */
export async function normalizeTextRust(raw: string): Promise<string> {
  const response = await invokeRust(
    encodeString(raw),
    (wasm, input, length, output, capacity) => wasm.marginalia_normalize_text(input, length, output, capacity),
  );
  return decodeString(response);
}

/** Assemble a complete grounded chat prompt in the Rust/WASM core. */
export async function buildChatPromptRust(args: RustPromptRequest): Promise<BuiltPrompt> {
  const response = await invokeRust(
    encodePromptRequest(args),
    (wasm, input, length, output, capacity) => wasm.marginalia_build_chat_prompt(input, length, output, capacity),
  );
  return decodeBuiltPrompt(response);
}

/** Render prompt context and real citation records in the Rust/WASM core. */
export async function renderContextRust(
  chunks: Chunk[],
  sources: Source[],
): Promise<{ context: string; citations: Citation[] }> {
  const response = await invokeRust(
    encodeRenderRequest(chunks, sources),
    (wasm, input, length, output, capacity) => wasm.marginalia_render_context(input, length, output, capacity),
  );
  return decodeRenderedContext(response);
}

/** Build stable source/chunk provenance in Rust/WASM. */
export async function buildChunksRust(sources: Source[], texts: Map<string, string>): Promise<Chunk[]> {
  const response = await invokeRust(
    encodeBuildRequest(sources, texts),
    (wasm, input, length, output, capacity) => wasm.marginalia_build_chunks(input, length, output, capacity),
  );
  return decodeChunks(response);
}

/** Select grounded context in the Rust/WASM core used by the browser app. */
export async function selectChunksRust(chunks: Chunk[], query: string, budget: number): Promise<Chunk[]> {
  const response = await invokeRust(
    encodeRequest(chunks, query, u32(budget, "budget")),
    (wasm, input, length, output, capacity) => wasm.marginalia_select_chunks(input, length, output, capacity),
  );
  return decodeChunks(response);
}
