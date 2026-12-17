# Rust core

`marginalia-core` contains dependency-free text normalization, chunking, tokenization, budgeted retrieval, citation construction and prompt helpers shared by the Rust-native app. It is built into the native application; the former browser app is only a temporary behavior reference, not the shipped product.

The `apps/native` crate owns local source persistence and the Slint user interface. Current working features and the remaining migration work are documented in the root README and `apps/native/README.md`.

## Verify

```sh
cargo fmt --manifest-path rust/marginalia-core/Cargo.toml -- --check
cargo test --manifest-path rust/marginalia-core/Cargo.toml --all-targets
cargo clippy --manifest-path rust/marginalia-core/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path apps/native/Cargo.toml --lib
cargo build --manifest-path apps/native/Cargo.toml --release
```

GitHub Actions builds the Linux and Windows desktop binaries and checks Android/iOS Rust target compilation. Those target checks do not produce signed/installable mobile packages; Android Gradle packaging and iOS Xcode/signing remain to be implemented.
