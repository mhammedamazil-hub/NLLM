import test from "node:test";
import assert from "node:assert/strict";
import { geminiProvider } from "../src/lib/ai/gemini";
import { getSpec } from "../src/lib/ai/artifacts";
import { AIError, type StreamEvent } from "../src/lib/ai/types";
import { debounce } from "../src/lib/utils";

// These are deterministic protocol fixtures, NOT live provider generations.
const config = { providerId: "gemini", apiKey: "fixture-only-not-a-real-key", model: "gemini-2.5-flash", savedAt: 0 };
const turns = [{ role: "user" as const, content: "Explain refraction." }];
const envelope = (text: string, finishReason = "STOP") => ({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });
const fixture = { root: { label: "Light", cites: ["S1-1"], children: [{ label: "Refraction", cites: ["S1-1"] }] } };
async function mocked<T>(body: Response | (() => Response), run: (calls: Array<{ url: string; init?: RequestInit }>) => Promise<T>) {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return typeof body === "function" ? body() : body;
  };
  try { return await run(calls); } finally { globalThis.fetch = original; }
}
async function stream() {
  const events: StreamEvent[] = [];
  for await (const ev of geminiProvider.streamEvents!(config, turns)) events.push(ev);
  return events;
}
for (const ending of ["\n", "\r\n", "\r"]) {
  test(`Gemini decodes separate JSON events using ${JSON.stringify(ending)}`, async () => {
    const wire = [envelope("Light "), envelope("bends. [S1-1]")].map(e => `data: ${JSON.stringify(e)}${ending}${ending}`).join("");
    await mocked(new Response(wire, { headers: { "content-type": "text/event-stream" } }), async calls => {
      const events = await stream();
      assert.deepEqual(events, [{ type: "text", text: "Light " }, { type: "text", text: "bends. [S1-1]" }, { type: "done", reason: "STOP" }]);
      assert.match(calls[0].url, /:streamGenerateContent\?alt=sse$/);
      assert.equal(new Headers(calls[0].init?.headers).get("x-goog-api-key"), config.apiKey);
      assert.ok(!calls[0].url.includes(config.apiKey));
    });
  });
}
test("Gemini supports the documented JSON-array transport", async () => {
  await mocked(Response.json([envelope("a"), envelope("b")]), async () => {
    assert.equal((await stream()).filter(e => e.type === "text").map(e => e.text).join(""), "ab");
  });
});
test("Gemini ignores thoughts, metadata and DONE without losing answer", async () => {
  const chunks = [{ candidates: [{ content: { parts: [{ text: "private", thought: true }] } }] }, envelope("Answer"), { usageMetadata: { totalTokenCount: 30 } }];
  const wire = chunks.map(c => `data: ${JSON.stringify(c)}\r\n\r\n`).join("") + 'data: [DONE]\r\n\r\n';
  await mocked(new Response(wire, { headers: { "content-type": "text/event-stream" } }), async () => {
    assert.equal((await stream()).filter(e => e.type === "text").map(e => e.text).join(""), "Answer");
  });
});
test("Structured mind maps use generateContent and a real JSON schema", async () => {
  await mocked(Response.json(envelope(JSON.stringify(fixture))), async calls => {
    const spec = getSpec("mindmap");
    const raw = await geminiProvider.generate!(config, turns, { json: true, jsonSchema: spec.schema });
    const parsed = spec.parse(raw);
    assert.equal(parsed.kind, "mindmap");
    assert.match(calls[0].url, /:generateContent$/);
    const request = JSON.parse(String(calls[0].init?.body));
    assert.equal(request.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(request.generationConfig.responseJsonSchema.required, ["nodes"]);
  });
});
test("Audio script parses with source references retained", () => {
  const data = getSpec("audio_overview").parse(JSON.stringify({ segments: [
    { speaker: "A", text: "Why does light bend? [S1-1]" },
    { speaker: "B", text: "Its speed changes. [S1-1]" },
    { speaker: "A", text: "What remains unclear?" },
  ] }));
  assert.equal(data.kind, "audio");
  if (data.kind === "audio") assert.match(data.segments[1].text, /\[S1-1\]/);
});
test("Truncated artifacts are rejected, not silently repaired", async () => {
  assert.throws(() => getSpec("mindmap").parse('{"root":{"label":"Incomplete'));
  await mocked(Response.json(envelope('{"root":', "MAX_TOKENS")), async () => {
    await assert.rejects(geminiProvider.generate!(config, turns, { json: true }), (e: unknown) => e instanceof AIError && e.kind === "truncated");
  });
});
test("A malformed SSE payload is reported without exposing credentials", async () => {
  await mocked(new Response('data: {broken}\r\n\r\n', { headers: { "content-type": "text/event-stream" } }), async () => {
    await assert.rejects(stream(), (e: unknown) => e instanceof AIError && e.kind === "malformed" && !e.message.includes(config.apiKey));
  });
});
test("Gemini prompt rejection is not mistaken for a parser failure", async () => {
  await mocked(new Response('data: {"promptFeedback":{"blockReason":"SAFETY"}}\r\n\r\n', { headers: { "content-type": "text/event-stream" } }), async () => {
    await assert.rejects(stream(), (e: unknown) => e instanceof AIError && e.kind === "blocked");
  });
});
test("Connection test rejects empty 200 responses", async () => {
  await mocked(Response.json({}), async () => {
    await assert.rejects(geminiProvider.testConnection(config), (e: unknown) => e instanceof AIError && e.kind === "malformed");
  });
});
test("Connection test only succeeds with actual provider text", async () => {
  await mocked(Response.json(envelope("ready")), async () => assert.equal((await geminiProvider.testConnection(config)).ok, true));
});
test("HTTP authentication and quota failures remain actionable", async () => {
  for (const [status, message, kind] of [[400, "API key not valid", "auth"], [429, "Quota exceeded", "quota"]] as const) {
    await mocked(Response.json({ error: { message } }, { status }), async () => {
      await assert.rejects(stream(), (e: unknown) => e instanceof AIError && e.kind === kind);
    });
  }
});
test("Pending note autosave really flushes before unmount", () => {
  let value = "";
  const save = debounce((text: string) => { value = text; }, 1000);
  save("last typed character"); save.flush();
  assert.equal(value, "last typed character");
});

import { jsonLines, schemas, treeFromFlat } from "../src/lib/ai/artifacts";

test("All schemas are free of recursion, length limits and numeric bounds", () => {
  const text = JSON.stringify(schemas);
  assert.doesNotMatch(text, /maxItems|minItems|"minimum"|"maximum"|"format"/);
  // Depth guard: the deepest schema should stay shallow (no nested trees).
  const depth = (v: unknown): number => (v && typeof v === "object" ? 1 + Math.max(0, ...Object.values(v as object).map(depth)) : 0);
  for (const [kind, sch] of Object.entries(schemas)) assert.ok(depth(sch) <= 8, `${kind} schema too deep`);
});

test("Flat mind-map nodes rebuild into a tree; orphans attach to root; cycles are safe", () => {
  const root = treeFromFlat([
    { id: "1", parent: "", label: "Light", cites: ["S1-1"] },
    { id: "2", parent: "1", label: "Refraction", cites: [] },
    { id: "3", parent: "2", label: "Speed change", cites: ["s1-1"] },
    { id: "4", parent: "99", label: "Orphan", cites: [] },
    { id: "5", parent: "5", label: "Self loop", cites: [] },
  ])!;
  assert.equal(root.label, "Light");
  assert.equal(root.children![0].label, "Refraction");
  assert.equal(root.children![0].children![0].cites![0], "S1-1");
  assert.ok(root.children!.some((c) => c.label === "Orphan"));
  const legacy = getSpec("mindmap").parse(JSON.stringify(fixture));
  assert.equal(legacy.kind, "mindmap");
});

test("Gemini retries without responseJsonSchema when Google rejects the schema", async () => {
  let calls = 0;
  const bodies: Array<{ generationConfig: Record<string, unknown> }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_u, init) => {
    calls++;
    bodies.push(JSON.parse(String(init?.body)));
    if (calls === 1) return Response.json({ error: { message: "The specified schema produces a constraint that has too many states for serving." } }, { status: 400 });
    return Response.json(envelope(JSON.stringify({ nodes: [{ id: "1", parent: "", label: "Root", cites: [] }] })));
  };
  try {
    const raw = await geminiProvider.generate!(config, turns, { json: true, jsonSchema: schemas.mindmap });
    assert.equal(getSpec("mindmap").parse(raw).kind, "mindmap");
    assert.equal(calls, 2);
    assert.ok(bodies[0].generationConfig.responseJsonSchema);
    assert.equal(bodies[1].generationConfig.responseJsonSchema, undefined);
    assert.equal(bodies[1].generationConfig.responseMimeType, "application/json");
  } finally {
    globalThis.fetch = original;
  }
});

test("JSON Lines parser emits items as soon as each line completes, across arbitrary chunks", () => {
  const got: unknown[] = [];
  const p = jsonLines((o) => got.push(o));
  p.push('```jsonl\n{"speaker":"A","te');
  assert.equal(got.length, 0);
  p.push('xt":"one"}\n{"speaker":"B",');
  assert.equal(got.length, 1);
  p.push('"text":"two"},\r\nnot json\n- {"speaker":"A","text":"three"}');
  assert.equal(got.length, 2);
  assert.equal(p.end(), 3);
});
