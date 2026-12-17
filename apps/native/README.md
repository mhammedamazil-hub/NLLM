# Native Marginalia shell

This is the replacement product UI: Rust app logic plus Slint's native UI toolkit. It is deliberately not a WebView wrapper and contains no JavaScript frontend. The UI adapts by hiding the notebook sidebar at narrow window widths.

## Desktop development

```sh
cargo run --manifest-path apps/native/Cargo.toml
```

`marginalia-native` depends on the existing dependency-free `marginalia-core` crate. Linux GUI development requires the system libraries needed by Winit/Slint; Windows uses the native Windows toolchain.

## Mobile status

The app now has a Slint Android activity entry point and explicit Android/iOS Cargo backend features; the UI is designed to reflow for narrow screens. CI checks the Linux and Windows desktop builds plus Android and iOS Rust target compilation. Android Gradle/APK packaging, iOS Xcode project/signing, file pickers, lifecycle polish, and distribution are still not implemented. Target compilation is not proof that installable mobile apps are complete.

## Working features in this slice

- Add source material by pasting a title and text excerpt; text is normalized and persisted as JSON on the local device.
- Reopen the app and see the saved source list; clear the notebook and persist that change.
- Search saved source chunks by question keywords and show matching excerpts with source/chunk labels. This is local retrieval, **not generated AI**.
- Automated native tests cover save/reopen, cited search, irrelevant questions, and invalid input.

This is a working local notebook MVP, not feature parity with the former browser reference. File picking/PDF import, editing/removal of individual sources, notes, export/import, provider settings and AI streaming are not wired into the native app yet.
