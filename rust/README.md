# Rust migration

This is the first incremental Rust slice for the imported Marginalia study app.
`marginalia-core` ports its dependency-free source chunking, tokenization, and
budgeted retrieval selection from `src/lib/ai/context.ts`.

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

This is **not yet a Rust-only app** and is not wired into the browser runtime.
The migration starts with the pure grounding core; subsequent slices need a
WASM boundary for browser use and behavior-equivalence tests before replacing
the TypeScript implementation. React/Next UI, IndexedDB, PDF parsing, WebGL,
Web Audio, provider streaming, and export/rendering still remain in TypeScript
and browser APIs. Keep the TypeScript implementation until a tested Rust/WASM
replacement is built and cut over.
