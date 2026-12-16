import test from "node:test";
import assert from "node:assert/strict";
import { AIError, readSse } from "../src/lib/ai/types";

function response(text: string, size = 100000) {
  const bytes = new TextEncoder().encode(text);
  let position = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (position >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(position, position + size));
      position += size;
    },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}
async function payloads(res: Response, signal?: AbortSignal) {
  const data: string[] = [];
  for await (const value of readSse(res, signal)) data.push(value);
  return data;
}
for (const ending of ["\n", "\r\n", "\r"]) {
  test(`SSE separates Gemini events with ${JSON.stringify(ending)}`, async () => {
    const wire = ['data: {"text":"first"}', '', 'data: {"text":"second"}', '', ''].join(ending);
    const actual = await payloads(response(wire));
    assert.deepEqual(actual.map(s => JSON.parse(s)), [{ text: "first" }, { text: "second" }]);
  });
}
test("One-byte network fragments, split CRLF, BOM and multi-byte UTF-8", async () => {
  const wire = '\uFEFF: keepalive\r\nid: 1\r\nevent: message\r\ndata: {"text":"光 — café 📚"}\r\n\r\ndata: [DONE]\r\n\r\n';
  assert.deepEqual(await payloads(response(wire, 1)), ['{"text":"光 — café 📚"}', '[DONE]']);
});
test("Multiple data lines in one event are joined without joining events", async () => {
  assert.deepEqual(await payloads(response('data: {\r\ndata: "ok": true\r\ndata: }\r\n\r\n', 3)), ['{\n"ok": true\n}']);
});
test("A genuine malformed JSON payload remains visible to the caller", async () => {
  const actual = await payloads(response('data: {not json}\n\n'));
  assert.throws(() => JSON.parse(actual[0]));
});
test("Abort is classified and the stream is cancelled", async () => {
  const abort = new AbortController();
  let cancelled = false;
  const res = new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } }));
  const pending = payloads(res, abort.signal);
  setTimeout(() => abort.abort(), 15);
  await assert.rejects(pending, (e: unknown) => e instanceof AIError && e.kind === "aborted");
  assert.ok(cancelled);
});
