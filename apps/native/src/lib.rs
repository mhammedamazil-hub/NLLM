slint::include_modules!();

fn main_window() -> Result<MainWindow, slint::PlatformError> {
    let window = MainWindow::new()?;
    let weak_window = window.as_weak();

    window.on_submit_question(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let question = marginalia_core::normalize_text(&window.get_question());
        if question.is_empty() {
            window.set_status("Type a question first.".into());
            return;
        }
        window.set_question(slint::SharedString::default());
        window.set_status(
            "Native shell ready. Local storage and provider streaming are next to migrate.".into(),
        );
    });

    Ok(window)
}

#[cfg(feature = "desktop")]
pub fn run() -> Result<(), slint::PlatformError> {
    main_window()?.run()
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub fn android_main(app: slint::android::AndroidApp) {
    slint::android::init(app).expect("failed to initialize Slint's Android backend");
    main_window()
        .expect("failed to create Marginalia's Android window")
        .run()
        .expect("failed to run Marginalia on Android");
}
