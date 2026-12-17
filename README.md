# Marginalia

Marginalia's product target is a **Rust-native app**, not a website: one Rust codebase and native UI for Linux, Windows, Android, and iOS. The new native app is under `apps/native`; reusable, platform-independent behavior lives in `rust/marginalia-core`.

## Current migration status

The native app now has a working local notebook MVP: paste and save source excerpts, reopen persisted sources, search them by question keywords, and view matched excerpts with source/chunk labels. Search runs locally and does not pretend to generate an AI answer. The existing Rust core powers text normalization, chunking, and retrieval. This is not yet full feature parity: file/PDF import, individual-source editing, notes, export/import, AI provider settings/streaming, and installable Android/iOS packages remain to migrate. The existing web source is transitional reference material, not the product direction.

## Run the native app

Install Rust and the platform's native build prerequisites, then run:

```sh
cargo run --manifest-path apps/native/Cargo.toml
```

Or build a release binary:

```sh
cargo build --manifest-path apps/native/Cargo.toml --release
```

The native interface is written in Slint (`apps/native/ui/main.slint`) and the application logic is Rust. CI compiles the Rust targets for Linux, Windows, Android, and iOS. Android/iOS installable packaging, SDK/signing integration, and device/simulator verification are still unfinished.

## Workspace and verification

```sh
cargo fmt --manifest-path rust/marginalia-core/Cargo.toml -- --check
cargo test --manifest-path rust/marginalia-core/Cargo.toml --all-targets
cargo clippy --manifest-path rust/marginalia-core/Cargo.toml --all-targets -- -D warnings
```

The former browser source remains in the repository only as a temporary behavior reference while features are ported. The project no longer deploys it as a website; it is not required to build or run the native app.
