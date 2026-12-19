# Marginalia — Rust Edition 0.1.0

An experimental, partial native rewrite of Marginalia from mhammedamazil-hub/Things (fablenotebook.zip). All application and UI logic is Rust, using eframe/egui rather than a WebView. No Next.js, TypeScript, Node server or website required. Cargo downloads dependencies at build time. This archive contains source, not installers.

## Build

Install current stable Rust with rustup. Desktop: `cargo test --locked` then `cargo run --locked --release`. Linux needs a working X11 or Wayland session with OpenGL, libxkbcommon and X11 client libraries. Windows: install Visual Studio C++ Build Tools. For GitHub Actions:

1. Extract the ZIP into the root of a new repository. Commit the files including `.github/workflows/build.yml` (hidden). Do not commit just the ZIP. Confirm Cargo.toml sits at the root.
2. Push, or open Actions → Native builds → Run workflow on the default branch. Enable Actions if needed. The workflow uses separate jobs so a platform failure does not block other artifacts.
3. Open the completed run and download its artifacts. Extract GitHub's outer ZIP before using them.

- Linux: x86-64 Debian package (Ubuntu 22.04 runner). Install with `sudo apt install ./marginalia.deb`.
- Windows: x86-64 MSVC executable, unsigned.
- Android: ARM64, API 26+, OpenGL ES 3, debug-signed APK. Each run creates a new signing identity, so keep backups and use your own persistent secure signing key before distributing upgrades. NativeActivity loads libmarginalia.so; AndroidManifest.xml must match its name. Android uses `cargo rustc --locked --release --lib --crate-type cdylib --target aarch64-linux-android` with the NDK environment in the workflow.
- iOS: ARM64 device build for iOS 15+, Metal. The macOS job assembles an **unsigned** IPA. It is not directly installable. Configure a unique bundle identifier in Info.plist and sign with an appropriate Apple development/distribution certificate and matching provisioning profile. For store releases add app icons, launch assets, privacy declarations and use Xcode distribution tools. Replace package IDs, desktop maintainer and version metadata before publishing.

## Study and transfer

Start with the sample optics notebook or create one. In Sources paste text, load an accessible local text/Markdown/PDF path, or fetch an HTTPS page. Only enabled sources are used for AI and local search. Local file paths must be readable by the app; mobile sandboxes limit this. No OCR. Use Notes to save ideas, or Studio → Create flashcards offline to make a deck from `term: definition` lines. Review saved materials offline.

In the original app export a workspace JSON file. Keep the original unchanged and backed up. In native Settings paste its contents and merge. This imports Marginalia v1 notebooks, sources, source texts, notes, messages and artifacts by ID, replacing matching IDs; spaces are retained as data, not executed. Settings are not migrated. Prepare export puts JSON into a text field and requests a clipboard copy where supported. Check that you have the full file. Notebook data is plaintext in workspace.json in the app data directory shown in Settings; keep backups and use device encryption. No cloud sync.

AI is optional. Choose Gemini, OpenAI, Groq or OpenRouter in Settings and provide a valid key and supported model ID. Model names change. Test connection makes a live request. Keys and custom instructions are session-only; keys are excluded from workspace storage and exports. Ask AI sends the prompt, enabled source excerpts, instructions and recent turns to the selected provider. Studio sends the task, instructions and source excerpts. Requests may incur costs. Dismissing a pending job discards its result but cannot guarantee cancellation. Do not submit sensitive text. Treat generated answers as untrusted. Excerpts list the actual context supplied, not independent verification of claims.

## What differs from the original

This is not full feature parity. Chat uses complete responses through OpenAI-compatible endpoints, not SSE. Study tools include text outputs, quizzes, flip cards, tree maps, slides, lessons and dialogue scripts. No audio playback, interactive graph layout, Markdown rendering, shader glass, custom handwriting, runnable Spaces, AI team routing, GitHub skill import, local Ollama adapter or native system file picker. Mobile text entry, clipboard, safe areas, non-Latin fonts and device-specific behavior need real-device testing. Large notebooks may be slow. The original optics sample is adapted from the supplied project.

## Verification scope

Rust Anything 6.1.0 `analyze` was used on the extracted original to plan the migration; it did not automatically convert the UI. No full replay or equivalence gate was passed. Four Rust unit tests cover paragraph splitting, source selection, merge and invalid quiz rejection. Linux debug build and virtual display startup checked. Windows GNU x64 executable and Android ARM64 shared library cross-compiled in debug mode. No Windows or mobile device runs, iOS build, release packaging, GitHub-hosted runs or live AI credentials tested. Check all of these before distribution. Review workflow logs rather than assuming artifacts are release-ready.
