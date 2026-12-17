# Native Marginalia shell

This is the replacement product UI: Rust app logic plus Slint's native UI toolkit. It is deliberately not a WebView wrapper and contains no JavaScript frontend. The UI adapts by hiding the notebook sidebar at narrow window widths.

## Desktop development

```sh
cargo run --manifest-path apps/native/Cargo.toml
```

`marginalia-native` depends on the existing dependency-free `marginalia-core` crate. Linux GUI development requires the system libraries needed by Winit/Slint; Windows uses the native Windows toolchain.

## Mobile status

The app now has a Slint Android activity entry point and explicit Android/iOS Cargo backend features; the UI is designed to reflow for narrow screens. CI checks the Linux and Windows desktop builds plus Android and iOS Rust target compilation. Android Gradle/APK packaging, iOS Xcode project/signing, file pickers, lifecycle polish, and distribution are still not implemented. Target compilation is not proof that installable mobile apps are complete.

## Current feature boundary

The shell currently supports question entry and exercises the shared Rust text normalization function. It is not yet wired to persistence, source import, provider credentials/streaming, or the complete notebook experience. Those are migration work, not features that the placeholder UI claims to implement.
