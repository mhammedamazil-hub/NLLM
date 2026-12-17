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

- Add source material by pasting a title and text excerpt; text is normalized and persisted as JSON on the local device.
- Reopen the app and see the saved source list; clear the notebook and persist that change.
- Search saved source chunks by question keywords and show matching excerpts with source/chunk labels. This is local retrieval, **not generated AI**.
- Automated native tests cover save/reopen, cited search, irrelevant questions, and invalid input.

This is a working local notebook MVP, not feature parity with the former browser reference. File picking/PDF import, editing/removal of individual sources, notes, export/import, provider settings and AI streaming are not wired into the native app yet.
