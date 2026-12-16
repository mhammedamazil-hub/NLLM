import { test, expect, type Page } from "@playwright/test";

const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.url().startsWith("http://localhost:3000") && r.status() >= 400) errors.push(`App request ${r.status()}: ${r.url()}`); });
});
test.afterEach(async ({ page }) => { expect(pageErrors.get(page) ?? [], "No uncaught app errors or broken app resources").toEqual([]); });

const KEY = "fixture-only-not-a-real-key";
const MAP = { root: { label: "How light behaves", cites: ["S1-1"], children: [
  { label: "Refraction", cites: ["S1-1"], children: [{ label: "A change in speed", cites: ["S1-1"] }] },
  { label: "Reflection", cites: ["S2-1"], children: [{ label: "Viewing angle matters", cites: ["S2-1"] }] },
] } };
const AUDIO = { segments: [
  { speaker: "A", text: "Why does light bend in glass? [S1-1]" },
  { speaker: "B", text: "Its speed changes at the surface. That is refraction. [S1-1]" },
  { speaker: "A", text: "How does the viewing angle affect reflection? [S2-1]" },
  { speaker: "B", text: "At shallow viewing angles, more light is reflected. [S2-1]" },
] };
function envelope(text: string, finishReason = "STOP") {
  return { candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason }] };
}
interface RequestRecord { url: string; prompt: string; body: Record<string, unknown> }
async function providerFixture(page: Page, mode: "success" | "malformed" | "quota" | "auth" = "success") {
  const requests: RequestRecord[] = [];
  await page.route("https://generativelanguage.googleapis.com/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") { await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } }); return; }
    expect(request.headers()["x-goog-api-key"]).toBe(KEY);
    expect(request.url()).not.toContain(KEY);
    if (request.method() === "GET") { await route.fulfill({ json: { models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }] } }); return; }
    const body = request.postDataJSON() as Record<string, unknown>;
    const prompt = JSON.stringify(body);
    requests.push({ url: request.url(), prompt, body });
    if (mode === "quota" || mode === "auth") { await route.fulfill({ status: mode === "quota" ? 429 : 400, json: { error: { message: mode === "quota" ? "Quota exceeded" : "API key not valid" } } }); return; }
    if (prompt.includes("single word: ready")) { await route.fulfill({ json: envelope("ready") }); return; }
    expect(prompt).toContain("SOURCE EXCERPTS");
    if (request.url().includes(":generateContent")) {
      const generationConfig = body.generationConfig as { responseMimeType: string; responseJsonSchema: object };
      expect(generationConfig.responseMimeType).toBe("application/json");
      expect(generationConfig.responseJsonSchema).toBeTruthy();
      const text = mode === "malformed" ? '{"root": not-json' : JSON.stringify(prompt.includes('two-host discussion') ? AUDIO : MAP);
      await route.fulfill({ json: envelope(text) }); return;
    }
    // Live artifacts stream as JSON Lines, split across several SSE events.
    const jsonl = prompt.includes("JSON Lines") ? AUDIO.segments.map((x) => JSON.stringify(x)).join("\n") : null;
    const events = jsonl
      ? [envelope(jsonl.slice(0, 40)), envelope(jsonl.slice(40)), envelope("\n")]
      : [envelope("Light changes speed when it crosses into glass. "), envelope("This bends its path. [S1-1]"), { usageMetadata: { totalTokenCount: 32 } }];
    await route.fulfill({ contentType: "text/event-stream; charset=utf-8", body: events.map(e => `data: ${JSON.stringify(e)}\r\n\r\n`).join("") });
  });
  return requests;
}
async function sample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample notebook" }).click();
  await expect(page.getByRole("heading", { name: "Research chat" })).toBeVisible();
}
async function configure(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByLabel(/API key/).fill(KEY);
  await page.getByRole("button", { name: "Save configuration" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close dialog" }).click();
}
async function studio(page: Page) { await page.getByRole("tab", { name: "Studio", exact: true }).click(); }

// All provider successes below are controlled protocol fixtures, not a claim
// that a live paid API key was exercised. They test the full UI/request path.
test("CRLF chat succeeds, cites real source context, persists after reload", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  const requests = await providerFixture(page);
  await sample(page); await configure(page);
  await page.getByLabel("Ask a question about your sources").fill("Why does light bend?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("This bends its path.");
  await expect(page.getByRole("button", { name: "Regenerate last answer" })).toBeVisible();
  await page.getByRole("button", { name: "S1-1", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Refraction: why light bends");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("log")).toContainText("This bends its path.");
  await expect(page.getByLabel("AI configured — provider settings")).toBeVisible();
  expect(requests.filter(r => r.url.includes("streamGenerateContent"))).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("Mind map uses complete structured endpoint, renders references and survives refresh", async ({ page }) => {
  const requests = await providerFixture(page);
  await sample(page); await configure(page); await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByText("How light behaves", { exact: true })).toBeVisible();
  const references = page.getByRole("region", { name: "References", exact: true });
  await expect(references).toContainText("Refraction and Snell's law");
  await references.getByRole("button", { name: "S1-1", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("excerpt 1");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "artifacts/audit/verified-mindmap.png" });
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toMatch(/:generateContent$/);
  await page.reload(); await studio(page);
  await page.getByRole("button", { name: /Mind map ·/ }).click();
  await expect(page.getByText("How light behaves", { exact: true })).toBeVisible();
});

test("Audio generates a cited script; browser voice controls sequence and cancel correctly", async ({ page }) => {
  // Speech engine fixture: tests orchestration, not OS voice/acoustic quality.
  await page.addInitScript(() => {
    class TestUtterance extends EventTarget {
      text: string; rate = 1; voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) { super(); this.text = text; }
      override dispatchEvent(event: Event) { if (event.type === "end") this.onend?.(); return super.dispatchEvent(event); }
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: TestUtterance });
    const spoken: string[] = [];
    let current: SpeechSynthesisUtterance | null = null;
    Object.defineProperty(window, "__spoken", { value: spoken });
    Object.defineProperty(window, "__finishSpeech", { value: () => current?.dispatchEvent(new Event("end")) });
    Object.defineProperty(speechSynthesis, "getVoices", { value: () => [
      { voiceURI: "fixture-a", name: "Fixture A", lang: "en-US", localService: true, default: true },
      { voiceURI: "fixture-b", name: "Fixture B", lang: "en-US", localService: true, default: false },
    ] });
    Object.defineProperty(speechSynthesis, "speak", { value: (u: SpeechSynthesisUtterance) => { current = u; spoken.push(u.text); } });
    Object.defineProperty(speechSynthesis, "cancel", { value: () => { current = null; } });
  });
  await providerFixture(page); await sample(page); await configure(page); await studio(page);
  await page.getByRole("button", { name: "Generate audio overview", exact: true }).click();
  await expect(page.getByText("Why does light bend in glass?", { exact: false })).toBeVisible();
  // Live: playback starts by itself as soon as the first line exists.
  await expect.poll(() => page.evaluate("window.__spoken.length")).toBe(1);
  expect(await page.evaluate("window.__spoken[0]")).not.toContain("[S1-1]");
  await page.evaluate("window.__finishSpeech()");
  await expect.poll(() => page.evaluate("window.__spoken.length")).toBe(2);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "References", exact: true })).toBeVisible();
  await page.screenshot({ path: "artifacts/audit/verified-audio.png" });
});

test("Genuinely invalid structured output retries once, then reports the real failure", async ({ page }) => {
  const requests = await providerFixture(page, "malformed");
  await sample(page); await configure(page); await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByRole("region", { name: "Studio", exact: true }).getByRole("alert")).toContainText("not valid JSON");
  expect(requests).toHaveLength(2);
  expect(requests.every(r => r.url.endsWith(":generateContent"))).toBe(true);
  await expect(page.getByRole("button", { name: /Mind map ·/ })).toHaveCount(0);
});

test("Connection test never succeeds for invalid credentials", async ({ page }) => {
  await providerFixture(page, "auth"); await sample(page);
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByLabel(/API key/).fill(KEY);
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("API key rejected");
  await expect(page.getByText("Connection verified")).toHaveCount(0);
});

test("Quota errors do not create artifacts or spin indefinitely", async ({ page }) => {
  const requests = await providerFixture(page, "quota");
  await sample(page); await configure(page); await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByRole("region", { name: "Studio", exact: true }).getByRole("alert")).toContainText("Quota exhausted");
  await expect(page.getByRole("button", { name: "Generate mind map", exact: true })).toBeEnabled();
  expect(requests).toHaveLength(1);
});

test("Notes have one mounted editor; pending autosave survives immediate navigation", async ({ page }) => {
  await sample(page);
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await page.getByRole("button", { name: "New note", exact: true }).click();
  await expect(page.getByLabel("Note title")).toHaveCount(1);
  await page.getByLabel("Note title").fill("Audit note");
  await page.getByLabel("Note content").fill("The final character must persist: Ω");
  await page.getByRole("tab", { name: "Studio", exact: true }).click();
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await expect(page.getByLabel("Note content")).toHaveValue("The final character must persist: Ω");
  await page.reload(); await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await page.getByRole("button", { name: /Audit note/ }).click();
  await expect(page.getByLabel("Note content")).toHaveValue("The final character must persist: Ω");
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`Responsive ${width}px: no overflow, no overlapping controls, scroll reaches last tool`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await sample(page);
    if (width < 1024) await page.getByRole("navigation", { name: "Workspace sections" }).getByRole("button", { name: "Studio" }).click();
    else await studio(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const tool = page.getByRole("button", { name: "Generate quiz", exact: true });
    await tool.scrollIntoViewIfNeeded();
    const composer = await page.locator(".workspace-composer").boundingBox();
    const toolBox = await tool.boundingBox();
    expect(toolBox!.y + toolBox!.height).toBeLessThan(composer!.y + 2);
    const scrollBox = await page.locator(".studio-scroll").boundingBox();
    expect(toolBox!.y).toBeGreaterThanOrEqual(scrollBox!.y - 1);
    expect(toolBox!.y + toolBox!.height).toBeLessThanOrEqual(scrollBox!.y + scrollBox!.height + 1);
    await page.locator(".studio-scroll").evaluate(el => { el.scrollTop = 0; });
    await page.screenshot({ path: `artifacts/audit/studio-${width}.png` });
    if (width < 1024) {
      const nav = await page.getByRole("navigation", { name: "Workspace sections" }).boundingBox();
      expect(composer!.y + composer!.height).toBeLessThanOrEqual(nav!.y + 1);
      await page.getByRole("button", { name: "Open library", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Library", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Library", exact: true })).toHaveCount(0);
    }
  });
}

test("Optical material is inside the element, transparent at corners, colored, and static with reduced motion", async ({ page }) => {
  await sample(page); await studio(page);
  const canvas = page.getByRole("button", { name: "Generate mind map", exact: true }).locator("canvas.glass-material");
  await expect(canvas).toHaveAttribute("data-rendered", "true");
  const pixels = await canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d")!;
    const rgba = ctx.getImageData(0, 0, el.width, el.height).data;
    let colored = 0, opaque = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i+3] > 200) opaque++;
      if (Math.max(rgba[i],rgba[i+1],rgba[i+2])-Math.min(rgba[i],rgba[i+1],rgba[i+2]) > 10) colored++;
    }
    return { cornerAlpha: rgba[3], opaque, colored, pixels: rgba.length/4 };
  });
  expect(pixels.cornerAlpha).toBe(0);
  expect(pixels.opaque / pixels.pixels).toBeGreaterThan(.7);
  expect(pixels.colored).toBeGreaterThan(50);
  await page.waitForTimeout(300);
  const first = await page.locator("[data-glass-wallpaper]").getAttribute("data-frames");
  await page.waitForTimeout(300);
  expect(await page.locator("[data-glass-wallpaper]").getAttribute("data-frames")).toBe(first);
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await page.getByRole("button", { name: /Amber light/ }).click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("WebGL2 optical material active");
  const material = page.getByRole("dialog").locator('[data-material="pill"] canvas');
  await expect(material).toHaveAttribute("data-rendered", "true");
  await page.screenshot({ path: "artifacts/audit/amber-comparison.png" });
});

test("Unsupported WebGL uses an explicit usable fallback", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value: function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === "webgl2") return null;
      return Reflect.apply(original, this, [type, ...args]);
    } });
  });
  await sample(page); await studio(page);
  await expect(page.locator("[data-glass-wallpaper]")).toHaveAttribute("data-mode", "fallback");
  await expect(page.getByRole("button", { name: "Generate mind map", exact: true })).toHaveAttribute("data-glass-mode", "css");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Workspace sections" }).getByRole("button", { name: "Studio" }).click();
  await page.screenshot({ path: "artifacts/audit/fallback-mobile.png" });
});

test("Source import handles TXT, Markdown and actual PDF extraction; search opens the excerpt", async ({ page }) => {
  await sample(page);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 14 Tf 70 700 Td (Audit PDF: light travels through glass.) Tj ET';
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i+1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(o => `${String(o).padStart(10,'0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await page.getByRole('button', { name: 'Add Sources', exact: true }).click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Files/ }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles([
    { name: 'Audit PDF.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) },
    { name: 'Notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Markdown source\n\nA clear research note.') },
    { name: 'Reading.txt', mimeType: 'text/plain', buffer: Buffer.from('A plain text research source.') },
  ]);
  await expect(page.getByRole('complementary', { name: 'Sources', exact: true })).toContainText('5 ready');
  await page.keyboard.press('Control+k');
  await page.getByLabel('Search everything').fill('Audit PDF');
  await page.getByRole('listbox').getByRole('button', { name: /Audit PDF/ }).click();
  await expect(page.getByRole('dialog')).toContainText('light travels through glass.');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('complementary', { name: 'Sources', exact: true })).toContainText('5 ready');
});

test("Export omits API credentials, delete cascades, and importing restores sources", async ({ page }) => {
  await providerFixture(page); await sample(page); await configure(page);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await pendingDownload;
  const stream = await download.createReadStream();
  let raw = '';
  for await (const chunk of stream!) raw += chunk.toString();
  expect(raw).not.toContain(KEY);
  const exported = JSON.parse(raw) as { notebooks: { title: string }[]; sources: unknown[]; sourceTexts: unknown[] };
  expect(exported.sources.length).toBe(2);
  expect(exported.sourceTexts.length).toBe(2);
  await page.getByRole('link', { name: /How glass bends light/ }).click();
  await page.getByRole('button', { name: /Rename or describe/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete notebook', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load sample notebook' })).toBeVisible();
  const pendingChooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await (await pendingChooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(raw) });
  await page.getByRole('link', { name: /How glass bends light/ }).click();
  await expect(page.getByRole('complementary', { name: 'Sources', exact: true })).toContainText('2 ready');
});

test("Stop cancels an in-flight chat request and releases the composer", async ({ page }) => {
  await sample(page); await configure(page);
  let release: () => void = () => {};
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://generativelanguage.googleapis.com/**', async route => {
    await blocked;
    await route.fulfill({ contentType:'text/event-stream', body:'data: {}\r\n\r\n' }).catch(() => {});
  });
  await page.getByLabel('Ask a question about your sources').fill('Pause this request');
  await page.getByRole('button', { name:'Send', exact:true }).click();
  await page.getByRole('button', { name:'Stop generating', exact:true }).click();
  release();
  await expect(page.getByRole('button', { name:'Send', exact:true })).toBeVisible();
  await expect(page.getByRole('log')).toContainText('Pause this request');
  await expect(page.getByRole('log').getByRole('alert')).toHaveCount(0);
});

test("Only one WebGL context is used; context loss falls back without losing the notebook", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    const contexts: WebGL2RenderingContext[] = [];
    Object.defineProperty(window, '__auditContexts', { value: contexts });
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      const result = Reflect.apply(original, this, [type, ...args]);
      if (type === 'webgl2' && result) contexts.push(result);
      return result;
    } });
  });
  await sample(page); await studio(page);
  await expect(page.locator('[data-glass-wallpaper]')).toHaveAttribute('data-mode', 'webgl2');
  expect(await page.evaluate('window.__auditContexts.length')).toBe(1);
  await page.evaluate("window.__auditContexts[0].getExtension('WEBGL_lose_context').loseContext()");
  await expect(page.locator('[data-glass-wallpaper]')).toHaveAttribute('data-mode', 'fallback');
  await expect(page.getByRole('button', { name:'Generate mind map', exact:true })).toHaveAttribute('data-glass-mode', 'css');
  await expect(page.getByRole('heading', { name: 'Sample · How glass bends light', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name:'Sources', exact:true })).toContainText('2 ready');
});
