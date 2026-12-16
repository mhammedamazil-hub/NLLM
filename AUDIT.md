# Marginalia — streaming and optical material audit

## Reproduced defect

The previous `readSse()` searched only for `\n\n`. Gemini's valid CRLF-framed events (`\r\n\r\n`) did not match. At EOF it joined all `data:` lines into one payload, so `JSON.parse` threw `Unexpected non-whitespace character after JSON`. The UI wrapped this as **Received a malformed stream chunk from Gemini**. Changing token budgets or repairing the artifact JSON could not fix this transport bug.

Before changing it, `tests/stream.test.ts` reproduced four failures: CRLF, CR-only, fragmented UTF-8/CRLF, and multiline event data. The abort test also stayed pending. LF events alone passed.

### Actual repairs

- Incremental UTF-8 decoding and line-based SSE framing supporting LF, CRLF and CR, including a CR/LF split across reads, BOM, comments and multiline data.
- Separate handling for Gemini's JSON-array transport, metadata-only events, thought parts and terminal markers.
- Cancellation releases/cancels the reader instead of waiting indefinitely for another chunk. Pending events are bounded to 2 MB.
- Gemini structured artifacts now use the official **generateContent** endpoint with **responseMimeType: application/json** and a finite **responseJsonSchema**. No SSE parsing is involved in mind-map, flashcard, quiz or audio-script generation.
- Incomplete model output is rejected and retried once with a shorter brief. Truncated JSON is no longer silently closed and saved as a successful artifact.
- Connection testing validates actual answer text, not just HTTP 200. Keys remain in local storage and go only to the provider's fixed HTTPS origin.

## Rendering defects found by inspection

The old engine drew every glass surface into one canvas behind the entire application. This meant opaque parent panels and native dialog backdrops hid the material, while material for scrolled elements could paint outside their scroll container. Its grey frost and constant face specular also made the surfaces look like raised plastic.

### Replacement architecture

`src/lib/glass/engine.ts` uses one WebGL2 context and one shared environment texture. It renders an original procedural blue/gold (or amber) light field, then a rounded optical slab per visible surface. Each surface is copied directly into its own DOM-layered **2D** canvas. These are not separate GPU contexts. DOM clipping and dialog stacking now work normally. The visible material is still rendered by GLSL, not by CSS blur.

The material includes circular bevel normals, RGB refractive indices, thickness-based displacement, Fresnel reflection, absorption, localized highlights and restrained dispersion. Text remains crisp HTML above the material. The reference was inspected visually; its paid code/assets were not used in the application.

Performance: one context, DPR capped at 1.25 on phones / 1.5 on desktop, animation capped at 30 fps (20 fps on slow devices), no continuous rendering under reduced motion, background-tab pause and resource disposal. GPU context loss switches to the CSS fallback without changing notebook data. Settings → Appearance exposes the actual renderer state and a high-contrast amber environment for inspecting refraction.

**Scope:** this refracts the app's shared procedural environment, not arbitrary DOM text or photographs. It is an original implementation inspired by the reference, not a pixel-identical copy of its proprietary renderer. On devices without WebGL2 the fallback is intentionally labelled as CSS and does not claim physical refraction.

## Other bugs fixed during the audit

- Duplicate mounted desktop/mobile editors and audio players were removed. There is one active panel across breakpoints.
- Phone search overflow and fixed navigation/composer overlap were replaced with an adaptive header and in-flow controls.
- IndexedDB writes/deletions now return their promises so calling code really waits for persistence.
- Debounced `flush()` previously cancelled pending changes. It now writes them; cancelling search has its own `cancel()`.
- Audio now reports playback failures. No-browser-voices is explicit. Claims that every browser voice is offline were removed: some vendor voices use a cloud service.
- Native dialog title IDs are unique. The chat regenerate control was restored.

## Verification

Reproducible commands:

- `npx tsx --test tests/*.test.ts` — protocol/provider and autosave regression tests.
- `npx playwright install chromium --with-deps` — browser setup.
- `BASE_URL=http://localhost:3000 npx playwright test` — browser suite against the running production application.
- `npx eslint src tests playwright.config.ts scripts`
- `npx next typegen`
- `npm exec tsc -- --noEmit --pretty false`
- `npm run build`

Browser coverage includes successful CRLF chat, cited/interactive mind maps, source-linked audio scripts and voice-control sequencing, genuine malformed output, key rejection, quota errors, cancellation, immediate-navigation autosave, PDF/TXT/Markdown extraction, search, exports without credentials, deletion/import restoration, 320/390/768/1024/1440px layouts, actual material pixel alpha/color, reduced-motion idling, unsupported WebGL and GPU context loss.

Evidence is under `artifacts/audit/`: before/after screenshots, final viewport screenshots, the amber comparison, generated-view screenshots and machine-readable browser results. Provider responses in integration tests are **explicit deterministic fixtures**, not production responses. The real protocol implementation, UI, persistence, rendering and parsers run in Chromium.

### Not verified

No valid user Gemini key is available in this sandbox. Live model generation, a user's quota/model access, audible OS voice quality, and performance on the particular Android handset shown in the report are not claimed as tested. The audio test uses an instrumented speech engine to verify sequencing/cancellation; it does not measure acoustic quality. Real model factual accuracy still requires checking citations against sources.

## Technical references consulted

- WHATWG SSE parsing: https://html.spec.whatwg.org/multipage/server-sent-events.html
- Official Gemini streaming reference: https://aistudio.google.com/api-reference/generate-content/stream-generate-content
- Gemini API: https://ai.google.dev/api/generate-content
- Visual/material reference supplied by the user: https://visionpictures.net/p/agentic-liquid-glass

## Feature round: spaces, skills, mind-map canvas, blackboard, interruptible audio, slides

Identity note: built by Claude (Anthropic). The release date could not be self-verified.

| Request | What was built | Honest substitution |
|---|---|---|
| CLI coding place with sources | **Build spaces** in Studio (create, rename, delete). A terminal-style console where you tell the AI what to build; versioned code, editable, `run`/`undo`/`clear`/`help`; sources mounted as `SOURCES`; runtime `console.*` and errors captured; download. | Code runs in a sandboxed iframe (no same-origin, CSP limited to 3 package CDNs). There is no real shell or filesystem in a browser. |
| Skills in chat | `/name` skills with autocomplete in chat and build spaces, message chips, six built-ins, create/edit/delete in Settings → Skills, persisted. | — |
| Working mind maps | Pannable/zoomable canvas, coloured branches, fold/unfold, fit, outline view, citation chips, ask-in-chat per node. | — |
| bpy 3D explanations | 3D build-space template: live Three.js scene plus a generated **Blender bpy script** (view/download). | bpy cannot execute in a browser; the script is for Blender. |
| Blackboard in my handwriting | Printable a–z / 1–9 template → photo → corner crop → Otsu ink extraction → glyph preview → animated chalk lesson with narration, step controls, raise-hand questions inserted as new steps. | Uppercase uses enlarged lowercase; `0` uses `o`; other characters use a chalk script. Photo should be straight-on (no perspective correction). |
| Two people debating; interrupt & ask | New **Audio debate** + existing overview. Interrupt stops speech immediately; ask by text or voice (SpeechRecognition where supported); grounded host answers are inserted and playback resumes through them. | Browser/OS voices; recognition availability varies by browser. |
| Presentations via DeckCraft headless | Structured deck → in-app viewer (keys, fullscreen, notes, thumbnails) → background **.pptx** export (pptxgenjs, real OOXML) and HTML export. | DeckCraft not used: it needs a server and its API could not be verified. |
| Creative place in Studio | The same build spaces: Web app, Study game, 3D, Python (Pyodide with numpy/matplotlib). | — |

Space economy: Studio is now one compact creation grid plus study pills; preview illustrations were removed and the notebook banner slimmed.

Data: IndexedDB schema v2 adds a `spaces` store via an incremental upgrade, so existing data is preserved. Spaces are included in export/import and in notebook delete. Skills and handwriting are stored in settings and never exported with the API key.

Dependencies: `pptxgenjs` is pinned at 4.0.0 (4.0.1 pulls a newer flagged `image-size` path). `image-size` is still declared but is used only for Node local-file image sizing; the browser bundle does not reference it and decks add no images. Next 16.4.2 has a moderate advisory concerning `unstable_cache`/`use cache`, neither of which this app uses.

Verification added: `tests/browser/features.spec.ts` covers skills (incl. custom), a full build-space round trip with sandbox assertions, slides navigation plus a genuine .pptx zip, blackboard raise-hand, audio interruption with resumed speech, mind-map zoom/fold/outline/ask, and handwriting extraction from a synthesized template photo. Provider responses are deterministic fixtures, and the speech engine is instrumented; live model output and audible voice quality are not claimed.

## Round: mind-map schema error, live audio/blackboard, AI team, GitHub skills, full screen

Model: Claude (Anthropic). The exact version can't be verified from inside the session, so no specific model name is claimed.

**Mind map "too many states for serving" (reproduced, fixed).** The schema nested node objects three levels deep, each with `maxItems` limits. Gemini compiles schemas into a decoding grammar, and that combination exceeded its state limit. Mind maps are now requested as a flat node list (`id`, `parent`, `label`, `cites`) and rebuilt into a tree client-side. Orphans attach to the root, self-loops are ignored, and older nested replies still parse. No schema uses recursion, `maxItems`/`minItems`, or numeric bounds anymore; counts live in the prompt and are enforced by the parsers. As a safety net, if Google rejects a schema with a 400 error, the request is retried once in plain JSON mode. A unit test replays the exact error message.

**Live audio, debate and blackboard.** These now stream as JSON Lines. The artifact opens immediately, and each line is spoken or written the moment it completes, while the player waits for more. Interrupting inserts your question; the hosts' answer streams in right after it and playback resumes there. The first answer line is kept to one sentence so speech starts fast. Optional *Live voice* uses continuous speech recognition: speaking stops the hosts and sends your sentence as a question. Raise-hand questions on the blackboard stream the same way.
Honest scope: this is a streamed script read by browser/OS voices, not a native speech-to-speech model. Echo cancellation depends on the device (headphones recommended), and speech recognition is unavailable in some browsers (e.g. Firefox).

**AI team.** Add any number of named AIs, each with its own provider, key, model and role. Assign one per part: chat, mind maps, audio and debate, presentations, blackboard, build spaces, study formats. Unassigned parts use the default provider. The role is appended to that AI's system prompt only. Keys stay in local settings and are never exported.

**Skills from GitHub.** Paste a repo, folder or `SKILL.md` link. The app finds SKILL.md files via GitHub's CORS-enabled API, parses the YAML front-matter (`name`, `description`) and body, and lets you preview and install them. A same-name skill is replaced. Only instructions are imported; bundled scripts are not executed. Unauthenticated GitHub use is limited to 60 requests/hour, and private repos aren't supported.

**Full screen.** Every artifact view and build space has a full-screen toggle: the native Fullscreen API where available, otherwise a fixed focus overlay (e.g. iPhone Safari). Esc exits. The mind map re-fits on resize until you pan or zoom.

**Durability.** Handwriting is now persisted before it is shown as saved.

Tests: 25 unit + 32 browser, all passing. New tests cover the flat schema and fallback, chunked JSON Lines, a live player that opens and waits before any text arrives, interrupt answers being spoken, AI-team key and role routing, GitHub import, and full screen.
