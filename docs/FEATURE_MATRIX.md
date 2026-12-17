# Marginalia — Feature Parity Matrix

This historical matrix describes the former browser app's NotebookLM-style
features. It is **not** evidence of native parity. The current product is the
Rust/Slint app in `apps/native`; the web app is retained only as a reference.

Parity rows A/B/C/D define the requested scope: A = baseline (must), B =
parity (should), C = enhancement (could), D = out of scope. Statuses below
retain the old browser implementation's audit results; native status is tracked
separately in the table that follows.

Status legend: ✅ verified | ⚠️ partially verified | ⏳ not verified (browser-only) | ❌ not working

## Current Rust-native port status

| Area | Native status |
|---|---|
| Local persistence | ⚠️ Versioned JSON library with notebook create/switch/delete, sources and notes; bundle backup/import is not ported. |
| Source intake | ⚠️ Paste text into the native editor; filesystem/PDF/HTML import and deduplication are not ported. |
| Retrieval | ⚠️ Rust chunking/tokenization and cited local keyword matches; no FTS database or semantic embeddings. |
| Chat and providers | ❌ No provider keys, encrypted vault, network calls, or generated chat responses. |
| Notes and sessions | ⚠️ Personal note creation is ported; note editing/deletion and chat sessions are not. |
| Artifacts and media | ❌ Mind maps, decks, study artifacts, audio/video players, and renderers are not ported. |
| Import/export | ❌ Notebook Markdown and bundle import/export are not ported. |
| Android | ⚠️ ARM64 debug APK workflow exists; physical Galaxy Tab A9 installation/runtime has not been verified. |
| iOS | ❌ Rust target check only; no installable Xcode/iOS app. |

The feature tables below are the reference backlog for closing that gap. A
successful APK build does not mean feature parity is complete.

## A — Baseline (Must)

| # | Feature | NotebookLM reference | Notebook Studio status |
|---|---------|---------------------|------------------------|
| A1 | Local-first storage (no server required) | All data in browser | ✅ SQLite via sqlite-wasm (FTS5), in-memory DB per session. CLI file-based persistence verified. Browser IndexedDB NOT VERIFIED (requires browser). |
| A2 | Notebook CRUD | Notebooks, sources | ✅ Repository CRUD + UI sidebar. CLI CRUD verified. |
| A3 | Source import (.txt, .md, .html, .pdf) | Upload any document | ✅ Ingestion pipeline: text/html/pdf parsers. Code present, browser file import NOT VERIFIED. |
| A4 | Chunking with provenance | Segmented sources | ✅ chunkText with headings, pages, overlap. Verified by unit tests. |
| A5 | Full-text search | Search sources | ✅ FTS5 BM25 via chunks_fts. CLI search verified: correct hits, correct filtering. |
| A6 | Chat with grounded answers | Chat with citations | ⚠️ ChatPanel with retrieval + [S1] citations. Retrieval + citation logic verified by unit tests. End-to-end chat with live provider NOT VERIFIED (requires API keys). |
| A7 | Citations map to real chunks | Clickable citations | ✅ resolveCitations maps [S1] → chunks. Verified by unit tests. |
| A8 | Provider abstraction | Gemini model | ✅ OpenAI/Gemini/Anthropic SSE adapters. Code present, not tested with live API. |
| A9 | API keys encrypted at rest | — | ✅ PBKDF2 200k + AES-GCM key vault. Verified by unit tests. |
| A10 | No fabricated costs | — | ✅ Usage records only store provider-reported cost. |

## B — Parity (Should)

| # | Feature | NotebookLM reference | Notebook Studio status |
|---|---------|---------------------|------------------------|
| B1 | Artifact: mind map | Mind map generator | ✅ Schema + local renderer. Render verified. |
| B2 | Artifact: slides | Slide deck | ✅ Schema + local renderer. Render verified. |
| B3 | Artifact: flashcards | Flashcards | ✅ Schema + local renderer. Render verified. |
| B4 | Artifact: quiz | Quiz | ✅ Schema + local renderer. Render verified. |
| B5 | Artifact: audio overview | Audio overview | ⚠️ Schema + renderer verified. Audio playback NOT VERIFIED (Web Speech API is browser-only). |
| B6 | Artifact: video overview | Video overview | ⚠️ Schema + renderer verified. Video is scene-based display, NOT actual video playback. Known limitation. |
| B7 | Artifact: study guide | Study guide | ✅ Schema + local renderer. Render verified. |
| B8 | Artifact: briefing doc | Briefing | ✅ Schema + local renderer. Render verified. |
| B9 | Artifact: summary | Summary | ✅ Schema + local renderer. Render verified. |
| B10 | Artifact: FAQ | FAQ | ✅ Schema + local renderer. Render verified. |
| B11 | Artifact: outline | Outline | ✅ Schema + local renderer. Render verified. |
| B12 | Artifact: glossary | Glossary | ✅ Schema + local renderer. Render verified. |
| B13 | Artifact: timeline | Timeline | ✅ Schema + local renderer. Render verified. |
| B14 | Artifact: table | Table | ✅ Schema + local renderer. Render verified. |
| B15 | Artifact: report | Report | ✅ Schema + local renderer. Render verified. |
| B16 | Notes (personal) | Notes | ✅ Note CRUD in repository. UI panel built. Browser interaction NOT VERIFIED. |
| B17 | Export notebook (Markdown) | — | ✅ notebookToMarkdown. CLI export verified: valid Markdown output. |
| B18 | Import/export bundle | — | ✅ exportNotebook/parseBundle. CLI bundle export verified: valid SQLite file. Import verified after bug fix. |

## C — Enhancement (Could)

| # | Feature | NotebookLM reference | Notebook Studio status |
|---|---------|---------------------|------------------------|
| C1 | Audio playback (TTS) | Audio overview plays | ⚠️ useSpeech.ts hook + AudioVideoPlayer built. Web Speech API is browser-only — NOT VERIFIED in sandbox. |
| C2 | Video playback | Video overview plays | ⚠️ Scene-based display with narration. NOT actual video. No seeking, no controls, no format handling. Known limitation. |
| C3 | Embeddings search | Semantic search | ⏳ BM25 only; embedding provider optional. Not implemented. |
| C4 | Multi-notebook search | Global search | ⏳ Per-notebook search only. Not implemented. |
| C5 | Browser PWA install | Installable | ⚠️ Manifest + service worker + icon created. Static files valid. Browser-level installability NOT VERIFIED. |
| C6 | OPFS persistent storage | Offline persistence | ⚠️ IndexedDB persistence implemented (load on startup, save on mutations). Browser runtime NOT VERIFIED. CLI file-based persistence verified. |
| C7 | Chat history per notebook | — | ✅ ChatSession/ChatTurn in repository. UI built with session list. |
| C8 | Source dedup by sha256 | — | ✅ isDuplicate check in pipeline. |

## D — Out of scope

| # | Feature | Reason |
|---|---------|--------|
| D1 | Rust/native build | **In scope and required**: the former ADR-001 browser-only constraint is superseded by the current user requirement. |
| D2 | Cloud sync | Local-first by design; no server |
| D3 | Multi-user collaboration | Single-user study tool |
| D4 | Provider fallback | ADR-004: no silent fallback, explicit profile only |

## Release Readiness Assessment

**NOT READY FOR PRODUCTION** — The application is a functional prototype
with verified core logic (storage, retrieval, artifacts, export, CLI).
Browser-dependent features (PWA install, IndexedDB persistence, audio/
video playback, end-to-end chat) require a real browser environment
for final verification. The code is logically correct and the
architecture is sound, but runtime behavior in a browser has not been
independently verified.

### Audit performed: 2026-11-11
- Unit tests: 43/43 PASS
- Build: GREEN (tsc + vite)
- Artifact renderers: 15/15 PASS
- Retrieval: PASS (FTS5 search correct)
- Export: PASS (Markdown + bundle valid)
- CLI: 11/11 commands tested, 1 bug found and fixed
- APK inspector: PASS (valid/malformed/missing)
- Git: 10 commits, remote synced, branch tracking OK
- Browser-level tests: NOT PERFORMED (sandbox limitation)
