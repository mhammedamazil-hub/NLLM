# Rust migration

Marginalia is being migrated toward a Rust-native Android, iOS, Linux, and
Windows app—not a website. `apps/native` is the Slint/Rust native UI shell;
`marginalia-core` ports extracted-text normalization, source chunking,
tokenization, budgeted retrieval, source/citation construction, chat and
artifact prompt assembly, and citation Markdown transforms into Rust/WASM for
the transitional browser reference.
An integration test invokes the original TypeScript module under Node's built-in
type stripping and compares shared golden vectors against Rust.

## Verify

```sh
cargo fmt --manifest-path rust/marginalia-core/Cargo.toml -- --check
cargo test --manifest-path rust/marginalia-core/Cargo.toml --all-targets
cargo clippy --manifest-path rust/marginalia-core/Cargo.toml --all-targets -- -D warnings
```

The `Rust migration checks` GitHub Actions workflow runs those commands and
regression-checks both web packages. Rust 1.99.0 components were fetched into a
temporary directory for local compile/test/lint in this run; no toolchain
binaries are committed or installed system-wide.

## Status and boundary

The WASM boundary is live: source normalization, chunk construction,
relevance selection, chat and artifact prompt assembly, and citation-link
rendering execute in Rust. Chat, artifact, build-space, audio, and lesson
context selection also uses Rust. The module is built into
`public/marginalia_core.wasm` by `npm run dev` and `npm run build`; those
commands require Rust plus the `wasm32-unknown-unknown` target. The TypeScript
implementations remain as parity references where they are still needed by
existing tests, while Rust/TypeScript golden tests and a real WASM runtime test
protect the cutover.

This migration is **not complete yet**. The native Slint shell does not yet
replace the full React/Next experience, and its local persistence, source
import, AI provider streaming, generated artifacts, and native packaging are
not implemented. The browser reference still contains those behaviors in
TypeScript and browser APIs. Port and verify each feature in the native app;
do not describe the shell as a finished multiplatform replacement.
