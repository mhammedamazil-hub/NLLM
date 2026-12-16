import { test, expect, type Page } from "@playwright/test";

// Deterministic provider FIXTURES (no live key exists in this sandbox).
// They exercise the real request path, parsers, persistence and UI.
const KEY = "fixture-only-not-a-real-key";
const env = (text: string) => ({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }] });
const SLIDES = { slides: [
  { kind: "title", title: "How Glass Bends Light", bullets: ["Refraction, reflection and colour"], notes: "Opening.", cites: [] },
  { kind: "content", title: "Refraction", bullets: ["Light slows in glass", "Snell's law relates angles"], notes: "Speed change bends light.", cites: ["S1-1"] },
  { kind: "quote", title: "Fresnel", bullets: ["At grazing angles almost all light is reflected", "Fresnel source"], notes: "Angle matters.", cites: ["S2-1"] },
] };
const LESSON = { title: "Refraction", steps: [
  { board: ["light slows in glass", "n = c / v"], say: "Light travels slower inside glass." },
  { board: ["snell: n1 sin a = n2 sin b"], say: "Snell's law links the angles." },
] };
const MAP = { root: { label: "How light behaves", cites: ["S1-1"], children: [
  { label: "Refraction", cites: ["S1-1"], children: [{ label: "A change in speed", cites: ["S1-1"] }] },
  { label: "Reflection", cites: ["S2-1"], children: [{ label: "Viewing angle matters", cites: ["S2-1"] }] },
] } };
const AUDIO = { segments: [
  { speaker: "A", text: "Why does light bend in glass? [S1-1]" },
  { speaker: "B", text: "Its speed changes at the surface. [S1-1]" },
  { speaker: "A", text: "And reflection? [S2-1]" },
  { speaker: "B", text: "Shallow angles reflect more. [S2-1]" },
] };
const ANSWER = { segments: [
  { speaker: "B", text: "Great interruption: diamond bends light more because its index is 2.42. [S1-1]" },
  { speaker: "A", text: "Back to reflection then." },
] };
const TEACHER = { title: "Answer", steps: [{ board: ["diamond n = 2.42"], say: "Diamond has a higher refractive index." }] };
const LAB = "I built a small page that reads your sources.\n```html\n<!doctype html><html><head><title>Lab</title></head><body><h1 id=\"t\">Hello lab</h1><p id=\"n\"></p><script>document.getElementById('n').textContent='Sources: '+SOURCES.length;console.log('lab ready', SOURCES.length)</script></body></html>\n```";

interface Req { url: string; prompt: string }
async function fixture(page: Page) {
  const reqs: Req[] = [];
  await page.route("https://generativelanguage.googleapis.com/**", async (route) => {
    const r = route.request();
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    if (r.method() === "GET") return route.fulfill({ json: { models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }] } });
    expect(r.headers()["x-goog-api-key"]).toBe(KEY);
    const body = r.postDataJSON() as { generationConfig?: { responseJsonSchema?: { required?: string[] } } };
    const prompt = JSON.stringify(body);
    reqs.push({ url: r.url(), prompt });
    if (r.url().includes(":generateContent")) {
      const req = body.generationConfig?.responseJsonSchema?.required ?? [];
      let out: unknown = MAP;
      if (req.includes("slides")) out = SLIDES;
      else if (req.includes("steps")) out = prompt.includes("raises their hand") ? TEACHER : LESSON;
      else if (req.includes("segments")) out = prompt.includes("listener just interrupted") ? ANSWER : AUDIO;
      return route.fulfill({ json: env(JSON.stringify(out)) });
    }
    if (prompt.includes("JSON Lines")) {
      const lines = prompt.includes("listener just interrupted") ? ANSWER.segments
        : prompt.includes("raises their hand") ? TEACHER.steps
        : prompt.includes("blackboard lesson") ? [{ title: LESSON.title }, ...LESSON.steps]
        : AUDIO.segments;
      const body = lines.map((l) => JSON.stringify(l)).join("\n");
      const half = Math.ceil(body.length / 2);
      return route.fulfill({ contentType: "text/event-stream", body: [body.slice(0, half), body.slice(half)].map((t) => `data: ${JSON.stringify(env(t))}\r\n\r\n`).join("") });
    }
    const text = prompt.includes("MARGINALIA LAB") ? LAB : "Here is a guided question for you. [S1-1]";
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(env(text))}\r\n\r\n` });
  });
  return reqs;
}
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  errors.set(page, list);
  page.on("pageerror", (e) => list.push(e.message));
});
test.afterEach(async ({ page }) => expect(errors.get(page) ?? []).toEqual([]));

async function setup(page: Page) {
  const reqs = await fixture(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample notebook" }).click();
  await expect(page.getByRole("heading", { name: "Research chat" })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByLabel(/API key/).fill(KEY);
  await page.getByRole("button", { name: "Save configuration" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close dialog" }).click();
  return reqs;
}
const studio = (page: Page) => page.getByRole("tab", { name: "Studio", exact: true }).click();

test("Skills: / autocomplete applies the skill to the prompt and labels the message; custom skills work", async ({ page }) => {
  const reqs = await setup(page);
  const ask = page.getByLabel("Ask a question about your sources");
  await ask.fill("/soc");
  await page.getByRole("option", { name: /\/socratic/ }).click();
  await expect(ask).toHaveValue("/socratic ");
  await ask.pressSequentially("why does light bend?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("guided question");
  await expect(page.getByRole("log").locator(".skill-chip")).toHaveText("/socratic");
  expect(reqs.at(-1)!.prompt).toContain('ACTIVE SKILL \\"/socratic\\"');
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByRole("tab", { name: "Skills", exact: true }).click();
  await page.getByRole("button", { name: "New skill" }).click();
  await page.getByLabel(/Name \(used as/).fill("Pirate Tutor");
  await page.getByLabel("Instructions for the AI").fill("Explain like a pirate.");
  await page.getByRole("button", { name: "Save skill" }).click();
  await expect(page.getByRole("dialog")).toContainText("/pirate-tutor");
  await page.getByRole("dialog").getByRole("button", { name: "Close dialog" }).click();
  await page.reload();
  await page.getByLabel("Ask a question about your sources").fill("/pir");
  await expect(page.getByRole("option", { name: /\/pirate-tutor/ })).toBeVisible();
});

test("Build space: AI code runs sandboxed with SOURCES, console captures logs, rename persists", async ({ page }) => {
  const reqs = await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "New space" }).click();
  await page.getByLabel("Space name").fill("Optics lab");
  await page.getByRole("radio", { name: /Web app/ }).click();
  await page.getByRole("button", { name: "Create space" }).click();
  const cli = page.getByLabel("Tell the AI what to build");
  await cli.fill("Build a hello page that counts my sources");
  await cli.press("Enter");
  const frame = page.frameLocator('iframe[title="Optics lab preview"]');
  await expect(frame.locator("#t")).toHaveText("Hello lab");
  await expect(frame.locator("#n")).toHaveText("Sources: 2");
  await expect(page.getByRole("log", { name: "Space console" })).toContainText("lab ready 2");
  await expect(page.getByRole("log", { name: "Space console" })).toContainText("Built v1");
  expect(reqs.at(-1)!.prompt).toContain("MARGINALIA LAB");
  expect(await page.locator('iframe[title="Optics lab preview"]').getAttribute("sandbox")).not.toContain("allow-same-origin");
  await page.getByRole("tab", { name: "Code" }).click();
  await expect(page.getByLabel("Program source")).toHaveValue(/Hello lab/);
  await page.getByRole("button", { name: "Rename Optics lab" }).click();
  await page.getByLabel("Space name").fill("Light lab");
  await page.getByLabel("Space name").press("Enter");
  await expect(page.getByRole("button", { name: "Rename Light lab" })).toBeVisible();
  await page.waitForTimeout(300); // let the IndexedDB transaction commit before reload
  await page.reload();
  await studio(page);
  await page.getByRole("button", { name: "Open space Light lab" }).click();
  await expect(page.frameLocator('iframe[title="Light lab preview"]').locator("#t")).toHaveText("Hello lab");
});

test("Slides: deck renders, navigates, and exports a real .pptx", async ({ page }) => {
  await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate slides", exact: true }).click();
  const stage = page.locator(".slide-stage");
  await expect(stage).toHaveAttribute("aria-label", /Slide 1 of 3: How Glass Bends Light/);
  await page.getByRole("button", { name: "Next slide" }).click();
  await expect(stage).toHaveAttribute("aria-label", /Slide 2 of 3: Refraction/);
  await page.getByRole("button", { name: "Notes" }).click();
  await expect(page.getByText("Speed change bends light.")).toBeVisible();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export .pptx" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.pptx$/);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream!) chunks.push(c as Buffer);
  const buf = Buffer.concat(chunks);
  expect(buf.subarray(0, 2).toString()).toBe("PK"); // a real OOXML zip
  expect(buf.length).toBeGreaterThan(10_000);
  await page.screenshot({ path: "artifacts/audit/feature-slides.png" });
});

test("Blackboard: lesson renders on the board and raise-hand inserts the teacher's answer", async ({ page }) => {
  await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate blackboard lesson", exact: true }).click();
  const board = page.getByRole("img", { name: /Blackboard:/ });
  await expect(board).toHaveAttribute("aria-label", /light slows in glass/);
  // The chalk must actually be painted, not just announced.
  await expect.poll(() => board.evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] > 180) n++;
    return n;
  })).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(board).toHaveAttribute("aria-label", /snell/);
  await page.getByRole("button", { name: "Previous step" }).click();
  await page.getByRole("button", { name: "Raise hand" }).click();
  await page.getByLabel("Question for the teacher").fill("What about diamond?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(board).toHaveAttribute("aria-label", /Q: What about diamond/);
  await page.getByRole("button", { name: "Pause lesson" }).click();
  await expect(page.getByText("Answering your question live")).toHaveCount(0);
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(board).toHaveAttribute("aria-label", /diamond n = 2.42/);
  await page.screenshot({ path: "artifacts/audit/feature-blackboard.png" });
});

test("Audio: interrupt mid-discussion, ask, hosts answer and playback resumes with the answer", async ({ page }) => {
  await page.addInitScript(() => {
    class U extends EventTarget { text: string; rate = 1; voice: unknown = null; onend: (() => void) | null = null; onerror: (() => void) | null = null; constructor(t: string) { super(); this.text = t; } }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: U });
    const spoken: string[] = [];
    let cur: U | null = null;
    Object.defineProperty(window, "__spoken", { value: spoken });
    Object.defineProperty(window, "__end", { value: () => cur?.onend?.() });
    Object.defineProperty(speechSynthesis, "getVoices", { value: () => [{ voiceURI: "a", name: "A", lang: "en-US", localService: true }, { voiceURI: "b", name: "B", lang: "en-US", localService: true }] });
    Object.defineProperty(speechSynthesis, "speak", { value: (u: U) => { cur = u; spoken.push(u.text); } });
    Object.defineProperty(speechSynthesis, "cancel", { value: () => { cur = null; } });
  });
  const reqs = await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate audio debate", exact: true }).click();
  await expect.poll(() => page.evaluate("window.__spoken.length")).toBe(1);
  await page.getByRole("button", { name: /Interrupt & ask the hosts/ }).click();
  await page.getByLabel("Question for the hosts").fill("What about diamond?");
  await page.getByRole("button", { name: "Ask hosts" }).click();
  await expect(page.getByText("YOU ASKED")).toBeVisible();
  await expect(page.getByText(/diamond bends light more/)).toBeVisible();
  await expect.poll(() => page.evaluate("window.__spoken.at(-1)")).toContain("diamond bends light more");
  expect(await page.evaluate("window.__spoken.at(-1)")).not.toContain("[S1-1]");
  expect(reqs.at(-1)!.prompt).toContain("keeping their debate position");
});

test("Mind map canvas: zoom, fold branches, outline view and ask-in-chat", async ({ page }) => {
  const reqs = await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByText("A change in speed", { exact: true })).toBeVisible();
  const pct = page.locator(".mindmap-toolbar .font-mono");
  const before = await pct.textContent();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(pct).not.toHaveText(before!);
  await page.getByRole("button", { name: "Refraction", exact: true }).click();
  await expect(page.getByText("A change in speed", { exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Outline" }).click();
  await expect(page.getByText("Viewing angle matters")).toBeVisible();
  await page.getByRole("tab", { name: "Map" }).click();
  await page.getByRole("button", { name: "Ask about Reflection" }).click();
  await expect(page.getByRole("log")).toContainText("guided question");
  expect(reqs.at(-1)!.prompt).toContain('Explain \\"Reflection\\"');
  await page.screenshot({ path: "artifacts/audit/feature-mindmap.png" });
});

test("Handwriting: glyphs are extracted from a photo of the filled template", async ({ page }) => {
  await setup(page);
  // Synthesize a "photo" of a filled-in template (same geometry as the printable one).
  const png = await page.evaluate(() => {
    const chars = "abcdefghijklmnopqrstuvwxyz123456789".split("");
    const c = document.createElement("canvas");
    c.width = 1440; c.height = 1040;
    const g = c.getContext("2d")!;
    g.fillStyle = "#f7f5ef"; g.fillRect(0, 0, c.width, c.height);
    g.translate(20, 20);
    g.strokeStyle = "#000"; g.lineWidth = 8; g.strokeRect(-4, -4, 1408, 1008);
    chars.forEach((ch, i) => {
      const x = (i % 7) * 200, y = Math.floor(i / 7) * 200;
      g.strokeStyle = "#c9c9c9"; g.lineWidth = 2; g.strokeRect(x, y, 200, 200);
      g.fillStyle = "#b0b0b0"; g.font = "22px sans-serif"; g.fillText(ch, x + 10, y + 27);
      g.fillStyle = "#1a1a1a"; g.font = "italic 92px serif"; g.fillText(ch, x + 72, y + 152);
    });
    return c.toDataURL("image/png").split(",")[1];
  });
  await studio(page);
  await page.getByRole("button", { name: "Generate blackboard lesson", exact: true }).click();
  await page.getByRole("button", { name: "Use my handwriting" }).click();
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: "sheet.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("button", { name: "Extract letters" }).click();
  await expect(page.getByAltText("Your a")).toBeVisible();
  await expect(page.getByAltText("Your 9")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("All 35 characters found.");
  await page.screenshot({ path: "artifacts/audit/feature-handwriting.png" });
  await page.getByRole("button", { name: "Use this handwriting" }).click();
  await expect(page.getByRole("button", { name: /Your handwriting · 35\/35/ })).toBeVisible();
  await page.reload();
  await studio(page);
  await page.getByRole("button", { name: /Blackboard lesson ·/ }).click();
  await expect(page.getByRole("button", { name: /Your handwriting · 35\/35/ })).toBeVisible();
});


test("Mind map request uses a flat, bound-free schema Gemini can compile", async ({ page }) => {
  const reqs = await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByText("A change in speed", { exact: true })).toBeVisible();
  const body = reqs.find((r) => r.url.includes(":generateContent"))!.prompt;
  expect(body).toContain('"nodes"');
  expect(body).not.toMatch(/maxItems|minItems|"minimum"|"maximum"/);
});

test("Live audio opens instantly and waits for the stream, then speaks line one", async ({ page }) => {
  await page.addInitScript(() => {
    class U extends EventTarget { text: string; rate = 1; voice: unknown = null; onend: (() => void) | null = null; onerror: (() => void) | null = null; constructor(t: string) { super(); this.text = t; } }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: U });
    const spoken: string[] = [];
    Object.defineProperty(window, "__spoken", { value: spoken });
    Object.defineProperty(speechSynthesis, "getVoices", { value: () => [] });
    Object.defineProperty(speechSynthesis, "speak", { value: (u: U) => { spoken.push(u.text); } });
    Object.defineProperty(speechSynthesis, "cancel", { value: () => {} });
  });
  await setup(page);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route("https://generativelanguage.googleapis.com/**", async (route) => {
    await gate;
    const body = AUDIO.segments.map((l) => JSON.stringify(l)).join("\n");
    await route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(env(body))}\r\n\r\n` });
  });
  await studio(page);
  await page.getByRole("button", { name: "Generate audio overview", exact: true }).click();
  // The player is already open and live before any text has arrived.
  await expect(page.locator(".live-badge")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "speaking live" })).toBeVisible();
  expect(await page.evaluate("window.__spoken.length")).toBe(0);
  release();
  await expect.poll(() => page.evaluate("window.__spoken[0]")).toContain("Why does light bend in glass?");
  await expect(page.locator(".live-badge")).toHaveCount(0);
});

test("AI team: a named AI with a role handles mind maps; chat keeps the default", async ({ page }) => {
  const keys: Array<{ url: string; key: string; prompt: string }> = [];
  await page.route("https://generativelanguage.googleapis.com/**", async (route) => {
    const r = route.request();
    if (r.method() === "GET") return route.fulfill({ json: { models: [] } });
    keys.push({ url: r.url(), key: r.headers()["x-goog-api-key"], prompt: r.postData() ?? "" });
    if (r.url().includes(":generateContent")) return route.fulfill({ json: env(JSON.stringify(MAP)) });
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(env("Default answer. [S1-1]"))}\r\n\r\n` });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample notebook" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByLabel(/API key/).fill(KEY);
  await page.getByRole("button", { name: "Save configuration" }).click();
  await page.getByRole("tab", { name: "AI team", exact: true }).click();
  await page.getByRole("button", { name: "Add AI" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Mapper");
  await page.getByLabel("API key for Mapper").fill("mapper-key");
  await page.getByLabel(/^Role/).fill("Visual thinker: short labels.");
  await page.getByRole("button", { name: "Save AI" }).click();
  await page.getByLabel("AI for Mind maps").selectOption({ label: "Mapper · gemini-2.5-flash" });
  await page.getByRole("dialog").getByRole("button", { name: "Close dialog" }).click();
  await page.reload();
  await page.getByLabel("Ask a question about your sources").fill("hello");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("Default answer.");
  await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByText("A change in speed", { exact: true })).toBeVisible();
  await expect(page.getByText(/MIND MAP · MAPPER · GEMINI-2.5-FLASH/i)).toBeVisible();
  const chat = keys.find((k) => k.url.includes("streamGenerateContent"))!;
  const map = keys.find((k) => k.url.includes(":generateContent"))!;
  expect(chat.key).toBe(KEY);
  expect(map.key).toBe("mapper-key");
  expect(map.prompt).toContain("Visual thinker: short labels.");
  expect(chat.prompt).not.toContain("Visual thinker");
});

test("Skills import from GitHub: SKILL.md front-matter becomes a /skill", async ({ page }) => {
  await page.route("https://api.github.com/repos/acme/study-skills", (r) => r.fulfill({ json: { default_branch: "main" } }));
  await page.route("https://api.github.com/repos/acme/study-skills/git/trees/main?recursive=1", (r) =>
    r.fulfill({ json: { tree: [{ path: "feynman/SKILL.md", type: "blob" }, { path: "README.md", type: "blob" }] } }));
  await page.route("https://raw.githubusercontent.com/acme/study-skills/main/feynman/SKILL.md", (r) =>
    r.fulfill({ body: "---\nname: feynman\ndescription: Explain simply, then find the gaps.\n---\n# Feynman\nExplain the idea to a beginner, then list what you could not explain." }));
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample notebook" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.getByRole("tab", { name: "Skills", exact: true }).click();
  await page.getByLabel("GitHub skill URL").fill("https://github.com/acme/study-skills");
  await page.getByRole("button", { name: "Find skills" }).click();
  await expect(page.getByText("Explain simply, then find the gaps.")).toBeVisible();
  await page.getByRole("button", { name: "Install 1" }).click();
  await expect(page.getByLabel("GitHub skill URL")).toHaveValue("");
  await expect(page.getByRole("dialog").getByText("/feynman", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("link", { name: "acme/study-skills/blob/main/feynman/SKILL.md" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close dialog" }).click();
  await page.getByLabel("Ask a question about your sources").fill("/fey");
  await expect(page.getByRole("option", { name: /\/feynman/ })).toBeVisible();
});

test("Full screen: artifact and build space expand to the whole viewport and exit", async ({ page }) => {
  await setup(page);
  await studio(page);
  await page.getByRole("button", { name: "Generate mind map", exact: true }).click();
  await expect(page.getByText("A change in speed", { exact: true })).toBeVisible();
  const pct = page.locator(".mindmap-toolbar .font-mono");
  const before = await pct.textContent();
  await page.getByRole("button", { name: "Full screen", exact: true }).click();
  // The map re-fits itself to the larger stage.
  await expect(pct).not.toHaveText(before!);
  const panel = page.locator(".panel[data-fullscreen]");
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(vp.width - 2);
  expect(box.height).toBeGreaterThanOrEqual(vp.height - 2);
  await page.screenshot({ path: "artifacts/audit/fullscreen-mindmap.png" });
  await page.getByRole("button", { name: "Exit full screen" }).click();
  await expect(page.locator(".panel[data-fullscreen]")).toHaveCount(0);
});
