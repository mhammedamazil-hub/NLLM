# Native Marginalia shell

This is the replacement product UI: Rust app logic plus Slint's native UI toolkit. It is deliberately not a WebView wrapper and contains no JavaScript frontend. The UI adapts by hiding the notebook sidebar at narrow window widths.

## Desktop development

```sh
cargo run --manifest-path apps/native/Cargo.toml
```

`marginalia-native` depends on the existing dependency-free `marginalia-core` crate. Linux GUI development requires the system libraries needed by Winit/Slint; Windows uses the native Windows toolchain.

## Mobile status

The interface is designed to reflow for narrow screens, but Android/iOS build, signing, lifecycle, file-picker, and distribution configuration is not implemented yet. Do not treat a successful desktop build as proof that mobile packaging is complete. Add and verify platform-specific targets and packaging in dedicated CI jobs as those ports are implemented.

## Current feature boundary

The shell currently supports question entry and exercises the shared Rust text normalization function. It is not yet wired to persistence, source import, provider credentials/streaming, or the complete notebook experience. Those are migration work, not features that the placeholder UI claims to implement.
