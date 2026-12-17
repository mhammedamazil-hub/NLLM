# Native Marginalia shell

This is the replacement product UI: Rust app logic plus Slint's native UI toolkit. It is deliberately not a WebView wrapper and contains no JavaScript frontend. The UI adapts by hiding the notebook sidebar at narrow window widths.

## Desktop development

```sh
cargo run --manifest-path apps/native/Cargo.toml
```

`marginalia-native` depends on the existing dependency-free `marginalia-core` crate. Linux GUI development requires the system libraries needed by Winit/Slint; Windows uses the native Windows toolchain.

## Android APK for Galaxy Tab A9

The `galaxy-tab-a9-apk` CI job builds a debug-signed, `arm64-v8a` APK (`minSdk 26`) and uploads it as the `marginalia-galaxy-tab-a9-apk` workflow artifact for 30 days. Download `app-debug.apk` from the successful workflow run, allow installation from that source on the tablet, then open the APK to install. The debug certificate is for testing/sideloading, not Play Store release. The app stores its notebook in Android's private internal app directory.

The UI and Rust activity have Android packaging configuration; iOS target compilation is checked separately. iOS Xcode project/signing and device verification remain unfinished.

## Working features in this slice

- Create, switch between, and delete notebooks; data persists in a versioned local JSON file.
- Paste source material, normalize it, remove the most recent source, or clear current-notebook sources.
- Add personal notes to the active notebook.
- Search current-notebook source chunks by question keywords and view matching excerpts with source/chunk labels. This is local retrieval, **not generated AI**.
- Automated native tests cover save/reopen, notebook isolation, notes, cited search, irrelevant questions, and invalid input.

This is a working local notebook MVP, not feature parity with the former browser reference. File picking/PDF import, individual source editing, note editing/deletion, full-text database search, chat sessions, provider settings and AI streaming, study artifacts, and notebook import/export are not yet wired into the native app.
