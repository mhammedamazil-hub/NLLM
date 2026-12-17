import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CHAT_SYSTEM_PROMPT, buildChatPrompt, buildChunks, chunksToCitations, formatContext, selectChunks, type Chunk } from "../src/lib/ai/context.ts";
import { buildArtifactPromptRust, buildChunksRust, linkifyCitationsRust, normalizeTextRust, renderContextRust, selectChunksRust, stripCitationsRust } from "../src/lib/ai/rust-core.ts";
import { normalizeText } from "../src/lib/utils.ts";
import type { Source } from "../src/lib/types.ts";

test("browser Rust/WASM normalization, prompt assembly, citations, chunking, and selection match TypeScript", async () => {
  const wasm = await readFile("public/marginalia_core.wasm");
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches++;
    return new Response(wasm, { headers: { "content-type": "application/wasm" } });
  };
  try {
    const rawText = "\uFEFF  Alpha\t\u00a0 beta  \r\n\r\n\r\n  Gamma  ";
    assert.equal(await normalizeTextRust(rawText), normalizeText(rawText));
    const markdown = "Claim [S1-2] and [S2](https://example.test) [S3]";
    assert.equal(await linkifyCitationsRust(markdown), "Claim [S1-2](#cite:S1-2) and [S2](https://example.test) [S3](#cite:S3)");
    assert.equal(await stripCitationsRust("Claim [S1-2]  and [S3](#link)"), "Claim and (#link)");
    assert.deepEqual(await buildArtifactPromptRust("Artifact system", "source excerpts", "Create a summary"), [
      { role: "system", content: "Artifact system\n\nsource excerpts" },
      { role: "user", content: "Create a summary" },
    ]);
    const sources: Source[] = [
      { id: "missing", notebookId: "nb1", name: "Missing", type: "pdf", status: "ready", charCount: 0, meta: {}, enabled: true, createdAt: 1 },
      { id: "bio", notebookId: "nb1", name: "Biology", type: "txt", status: "ready", charCount: 0, meta: { pages: 2 }, enabled: true, createdAt: 2 },
    ];
    const texts = new Map([["bio", "Photosynthesis uses light energy."]]);
    const builtByRust = await buildChunksRust(sources, texts);
    assert.deepEqual(builtByRust, buildChunks(sources, texts));
    assert.equal(builtByRust[0].label, "S2-1", "missing source text must not renumber provenance");
    const rendered = await renderContextRust(builtByRust, sources);
    assert.equal(rendered.context, formatContext(builtByRust, sources));
    assert.deepEqual(rendered.citations, chunksToCitations(builtByRust));
    const prompt = await buildChatPrompt({
      question: "Explain photosynthesis",
      history: [],
      sources,
      texts,
      budget: 1_000,
      notebookTitle: "Plant notebook",
      notebookDescription: "botany",
    });
    const chunksFromTypeScript = buildChunks(sources, texts);
    const selectedFromTypeScript = selectChunks(chunksFromTypeScript, "Explain photosynthesis", 1_000);
    const expectedSystem = [
      CHAT_SYSTEM_PROMPT,
      'Notebook: "Plant notebook" — botany.',
      formatContext(selectedFromTypeScript, sources),
    ].join("\n\n");
    assert.deepEqual(prompt, {
      turns: [
        { role: "system", content: expectedSystem },
        { role: "user", content: "Explain photosynthesis" },
      ],
      citations: chunksToCitations(selectedFromTypeScript),
      chunksSent: selectedFromTypeScript.length,
      chunksTotal: chunksFromTypeScript.length,
      charsSent: selectedFromTypeScript.reduce((count, chunk) => count + chunk.text.length, 0),
    });

    const history = [
      { id: "m1", notebookId: "nb1", role: "user" as const, content: "old question", citations: [], createdAt: 1 },
      { id: "m2", notebookId: "nb1", role: "assistant" as const, content: "Plants convert light to chemical energy.", citations: [], createdAt: 2 },
      { id: "m3", notebookId: "nb1", role: "user" as const, content: "hidden error message", citations: [], error: "provider failed", createdAt: 3 },
    ];
    const withHistory = await buildChatPrompt({
      question: "How does light help?",
      history,
      sources,
      texts,
      budget: 1_000,
      notebookTitle: "Plant notebook",
      maxHistory: 2,
    });
    const historicalQuery = "How does light help?\nhidden error message";
    const historySelected = selectChunks(chunksFromTypeScript, historicalQuery, 1_000);
    assert.deepEqual(withHistory.turns.slice(1), [
      { role: "assistant", content: "Plants convert light to chemical energy." },
      { role: "user", content: "How does light help?" },
    ]);
    assert.equal(withHistory.turns[0].content, [
      CHAT_SYSTEM_PROMPT,
      'Notebook: "Plant notebook".',
      formatContext(historySelected, sources),
    ].join("\n\n"));
    assert.deepEqual(withHistory.citations, chunksToCitations(historySelected));

    const chunks: Chunk[] = [
      { sourceId: "s1", sourceName: "Bio", sourceIndex: 1, chunkIndex: 2, text: "Photosynthesis uses light energy.", label: "S1-2" },
      { sourceId: "s2", sourceName: "Chem", sourceIndex: 2, chunkIndex: 1, text: "Light and photosynthesis work.", label: "S2-1" },
      { sourceId: "s1", sourceName: "Bio", sourceIndex: 1, chunkIndex: 1, text: "An opening overview of plant life.", label: "S1-1" },
    ];
    const first = await selectChunksRust(chunks, "photosynthesis light", 70);
    const second = await selectChunksRust(chunks, "photosynthesis light", 70);
    assert.deepEqual(first, [chunks[0], chunks[1]]);
    assert.deepEqual(second, first);
    assert.equal(fetches, 1, "the WebAssembly module should be initialized once");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
