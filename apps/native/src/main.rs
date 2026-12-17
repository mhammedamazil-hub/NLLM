slint::include_modules!();

fn main() -> Result<(), slint::PlatformError> {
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

    window.run()
}
