# Marginalia

Marginalia's product target is a **Rust-native app**, not a website: one Rust codebase and native UI for Linux, Windows, Android, and iOS. The new native app is under `apps/native`; reusable, platform-independent behavior lives in `rust/marginalia-core`.

## Current migration status

The native shell is the first porting slice. It provides a native window and notebook-oriented layout, and calls the Rust core for text normalization. It does **not** yet include the full existing feature set, persistence, provider requests, or mobile packaging. Those are the next migration milestones; the existing Next.js source is transitional reference material, not the product direction.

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

The old browser app and its tests are retained temporarily as a behavior reference while features are ported. They are not required to run the native shell. `npm run web:dev` is only for inspecting that legacy reference; the default `npm run dev` command launches the native app.
