mod notebook;

use notebook::Notebook;
use std::{cell::RefCell, rc::Rc};

slint::include_modules!();

fn source_summary(notebook: &Notebook) -> String {
    if notebook.sources().is_empty() {
        return "No sources saved yet. Add a short excerpt below to get started.".into();
    }
    notebook
        .sources()
        .iter()
        .enumerate()
        .map(|(index, source)| {
            format!(
                "{}. {} · {} characters",
                index + 1,
                source.name,
                source.text.chars().count()
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn main_window() -> Result<MainWindow, slint::PlatformError> {
    main_window_at(None)
}

fn main_window_at(
    data_file: Option<std::path::PathBuf>,
) -> Result<MainWindow, slint::PlatformError> {
    let notebook = match data_file {
        Some(path) => Notebook::open_at(path),
        None => Notebook::open_default(),
    }
    .expect("could not open local notebook storage");
    let notebook = Rc::new(RefCell::new(notebook));
    let window = MainWindow::new()?;
    window.set_source_list(source_summary(&notebook.borrow()).into());

    let weak_window = window.as_weak();
    let add_notebook = Rc::clone(&notebook);
    window.on_add_source(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = {
            add_notebook
                .borrow_mut()
                .add_source(&window.get_source_name(), &window.get_source_text())
        };
        match result {
            Ok(()) => {
                window.set_source_name("".into());
                window.set_source_text("".into());
                window.set_source_list(source_summary(&add_notebook.borrow()).into());
                window.set_status("Source saved on this device.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let ask_notebook = Rc::clone(&notebook);
    window.on_ask_question(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        match ask_notebook
            .borrow()
            .answer_from_sources(&window.get_question())
        {
            Ok(answer) => {
                window.set_answer(answer.into());
                window.set_status(
                    "Local source search complete. No network request was made.".into(),
                );
            }
            Err(error) => {
                window.set_answer("".into());
                window.set_status(error.into());
            }
        }
    });

    let weak_window = window.as_weak();
    let clear_notebook = Rc::clone(&notebook);
    window.on_clear_notebook(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = clear_notebook.borrow_mut().clear();
        match result {
            Ok(()) => {
                window.set_source_list(source_summary(&clear_notebook.borrow()).into());
                window.set_answer("".into());
                window.set_status("Notebook cleared.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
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
    let data_file = app
        .internal_data_path()
        .expect("Android did not provide the app's private data directory")
        .join("marginalia")
        .join("notebook.json");
    slint::android::init(app).expect("failed to initialize Slint's Android backend");
    main_window_at(Some(data_file))
        .expect("failed to create Marginalia's Android window")
        .run()
        .expect("failed to run Marginalia on Android");
}
