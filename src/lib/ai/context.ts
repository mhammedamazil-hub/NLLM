/**
 * Source grounding: chunking, lexical retrieval, prompt assembly and citation
 * parsing. Citations are *real*: every `[S2-4]` token the model emits is
 * resolved against the exact chunk that was sent in the prompt. Tokens that
 * don't match a sent chunk are shown as unverified instead of invented.
 */
import type { Citation, Message, Source } from "../types";
import type { ChatTurn } from "./types";

export interface Chunk {
  sourceId: string;
  sourceName: string;
  sourceIndex: number; // 1-based, stable for this request
  chunkIndex: number; // 1-based
  text: string;
  label: string; // "S1-3"
}

export const CHUNK_SIZE = 1400;

/** Split text into paragraph-aligned chunks of ~CHUNK_SIZE characters. */
export function chunkText(text: string, size = CHUNK_SIZE): string[] {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = "";
  };
  for (const p of paras) {
    if (p.length > size) {
      push();
      // Split long paragraphs by sentence boundaries.
      const sentences = p.split(/(?<=[.!?])\s+/);
      for (const s of sentences) {
        if ((cur + " " + s).length > size) push();
        cur += (cur ? " " : "") + s;
      }
      push();
      continue;
    }
    if ((cur + "\n\n" + p).length > size) push();
    cur += (cur ? "\n\n" : "") + p;
  }
  push();
  return out;
}

export function buildChunks(sources: Source[], texts: Map<string, string>): Chunk[] {
  const chunks: Chunk[] = [];
  sources.forEach((s, si) => {
    const text = texts.get(s.id);
    if (!text) return;
    chunkText(text).forEach((t, ci) => {
      chunks.push({
        sourceId: s.id,
        sourceName: s.name,
        sourceIndex: si + 1,
        chunkIndex: ci + 1,
        text: t,
        label: `S${si + 1}-${ci + 1}`,
      });
    });
  });
  return chunks;
}

const STOP = new Set(
  "a an the and or but if of to in on at by for with from as is are was were be been being this that these those it its into about over under than then so such not no do does did have has had will would can could should may might you your we our they their he she his her them what which who whom when where why how all any each more most other some very just also".split(
    " ",
  ),
);

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/**
 * Select chunks for the prompt. If everything fits within `budget` chars we
 * send all of it (best grounding). Otherwise rank by a TF-IDF-style score
 * against the query and keep the best chunks in document order.
 */
export function selectChunks(chunks: Chunk[], query: string, budget: number): Chunk[] {
  const total = chunks.reduce((n, c) => n + c.text.length, 0);
  if (total <= budget) return chunks;

  const qTerms = Array.from(new Set(tokenize(query)));
  const docFreq = new Map<string, number>();
  const chunkTerms = chunks.map((c) => {
    const terms = tokenize(c.text);
    const uniq = new Set(terms);
    uniq.forEach((t) => docFreq.set(t, (docFreq.get(t) ?? 0) + 1));
    return terms;
  });
  const N = chunks.length;
  const scored = chunks.map((c, i) => {
    const terms = chunkTerms[i];
    const tf = new Map<string, number>();
    terms.forEach((t) => tf.set(t, (tf.get(t) ?? 0) + 1));
    let score = 0;
    for (const q of qTerms) {
      const f = tf.get(q);
      if (!f) continue;
      const idf = Math.log(1 + N / (docFreq.get(q) ?? 1));
      score += (f / Math.sqrt(terms.length + 1)) * idf;
    }
    // Light prior for the opening of each source (titles/abstracts).
    if (c.chunkIndex === 1) score += 0.05;
    return { c, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const picked: Chunk[] = [];
  let used = 0;
  for (const { c } of scored) {
    if (used + c.text.length > budget) continue;
    picked.push(c);
    used += c.text.length;
    if (used > budget * 0.98) break;
  }
  return picked.sort((a, b) => a.sourceIndex - b.sourceIndex || a.chunkIndex - b.chunkIndex);
}

export function chunksToCitations(chunks: Chunk[]): Citation[] {
  return chunks.map((c) => ({
    label: c.label,
    sourceId: c.sourceId,
    sourceName: c.sourceName,
    chunkIndex: c.chunkIndex,
    quote: c.text.slice(0, 240),
  }));
}

export function formatContext(chunks: Chunk[], sources: Source[]): string {
  const index = sources
    .map((s, i) => `[S${i + 1}] ${s.name} (${s.type.toUpperCase()}${s.meta.pages ? `, ${s.meta.pages} pages` : ""})`)
    .join("\n");
  const body = chunks.map((c) => `<<${c.label} | ${c.sourceName}>>\n${c.text}`).join("\n\n");
  return `SOURCE INDEX\n${index}\n\nSOURCE EXCERPTS\n${body}`;
}

export const CHAT_SYSTEM_PROMPT = `You are Marginalia, a careful research assistant working inside a user's private notebook.
You answer using ONLY the provided source excerpts whenever the question concerns them.

Rules:
- Ground every factual claim in the excerpts and cite the excerpt label in square brackets, e.g. [S1-3]. Place citations right after the sentence they support. Cite multiple labels as [S1-3][S2-1].
- Only cite labels that actually appear in SOURCE EXCERPTS. Never invent labels.
- If the sources do not contain the answer, say so plainly, then (if useful) offer general knowledge clearly marked as "Outside the sources:".
- Prefer precise, structured answers: short paragraphs, lists, tables when comparing. Use Markdown.
- Quote short phrases verbatim when wording matters.
- If no sources are provided, act as a knowledgeable research assistant and say that no sources are attached.`;

export interface BuiltPrompt {
  turns: ChatTurn[];
  citations: Citation[];
  chunksSent: number;
  chunksTotal: number;
  charsSent: number;
}

/** Assemble the full prompt for a chat question. */
export function buildChatPrompt(args: {
  question: string;
  history: Message[];
  sources: Source[];
  texts: Map<string, string>;
  budget: number;
  notebookTitle: string;
  notebookDescription?: string;
  maxHistory?: number;
}): BuiltPrompt {
  const { question, history, sources, texts, budget, notebookTitle, notebookDescription } = args;
  const chunks = buildChunks(sources, texts);
  const recent = history.slice(-(args.maxHistory ?? 8)).filter((m) => !m.error && m.content.trim());
  const queryText = [question, ...recent.slice(-2).map((m) => m.content)].join("\n");
  const selected = selectChunks(chunks, queryText, budget);
  const context = sources.length ? formatContext(selected, sources) : "";

  const system = [
    CHAT_SYSTEM_PROMPT,
    `Notebook: "${notebookTitle}"${notebookDescription ? ` — ${notebookDescription}` : ""}.`,
    context
      ? `${selected.length < chunks.length ? `Note: ${selected.length} of ${chunks.length} excerpts were selected for relevance; some material may be missing.\n\n` : ""}${context}`
      : "No sources are attached to this notebook yet.",
  ].join("\n\n");

  const turns: ChatTurn[] = [{ role: "system", content: system }];
  for (const m of recent) turns.push({ role: m.role, content: m.content });
  turns.push({ role: "user", content: question });

  return {
    turns,
    citations: chunksToCitations(selected),
    chunksSent: selected.length,
    chunksTotal: chunks.length,
    charsSent: selected.reduce((n, c) => n + c.text.length, 0),
  };
}

export const CITATION_RE = /\[(S\d+(?:-\d+)?)\]/g;

/**
 * Rewrite `[S1-3]` tokens into markdown links (`[S1-3](#cite:S1-3)`) so the
 * Markdown renderer can turn them into interactive chips.
 */
export function linkifyCitations(markdown: string): string {
  return markdown.replace(/\[(S\d+(?:-\d+)?)\](?!\()/g, (_m, label: string) => `[${label}](#cite:${label})`);
}

export function stripCitations(markdown: string): string {
  return markdown.replace(CITATION_RE, "").replace(/ {2,}/g, " ");
}
