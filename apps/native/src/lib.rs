mod notebook;

use notebook::Notebook;
use std::{cell::RefCell, path::PathBuf, rc::Rc};

slint::include_modules!();

fn update_library_view(window: &MainWindow, notebook: &Notebook) {
    window.set_active_notebook(notebook.active_notebook().name.clone().into());
    window.set_notebook_list(notebook.notebook_names().into());
    window.set_source_list(source_summary(notebook).into());
    window.set_note_list(note_summary(notebook).into());
}

fn source_summary(notebook: &Notebook) -> String {
    if notebook.sources().is_empty() {
        return "No sources in this notebook yet. Paste an excerpt below to get started.".into();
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

fn note_summary(notebook: &Notebook) -> String {
    if notebook.notes().is_empty() {
        return "No notes saved in this notebook.".into();
    }
    notebook
        .notes()
        .iter()
        .enumerate()
        .map(|(index, note)| format!("{}. {}", index + 1, note.title))
        .collect::<Vec<_>>()
        .join("\n")
}

fn main_window() -> Result<MainWindow, slint::PlatformError> {
    main_window_at(None)
}

fn main_window_at(data_file: Option<PathBuf>) -> Result<MainWindow, slint::PlatformError> {
    let notebook = match data_file {
        Some(path) => Notebook::open_at(path),
        None => Notebook::open_default(),
    }
    .expect("could not open local notebook storage");
    let notebook = Rc::new(RefCell::new(notebook));
    let window = MainWindow::new()?;
    update_library_view(&window, &notebook.borrow());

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
                update_library_view(&window, &add_notebook.borrow());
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
    let remove_source = Rc::clone(&notebook);
    window.on_remove_last_source(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let source_id = remove_source
            .borrow()
            .sources()
            .last()
            .map(|source| source.id.clone());
        let Some(source_id) = source_id else {
            window.set_status("There are no sources to remove.".into());
            return;
        };
        let result = remove_source.borrow_mut().remove_source(&source_id);
        match result {
            Ok(()) => {
                update_library_view(&window, &remove_source.borrow());
                window.set_status("Most recently added source removed.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let clear_notebook = Rc::clone(&notebook);
    window.on_clear_sources(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = clear_notebook.borrow_mut().clear_sources();
        match result {
            Ok(()) => {
                update_library_view(&window, &clear_notebook.borrow());
                window.set_answer("".into());
                window.set_status("Sources cleared from this notebook.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let create_notebook = Rc::clone(&notebook);
    window.on_create_notebook(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = create_notebook
            .borrow_mut()
            .create_notebook(&window.get_new_notebook_name());
        match result {
            Ok(()) => {
                window.set_new_notebook_name("".into());
                update_library_view(&window, &create_notebook.borrow());
                window.set_answer("".into());
                window.set_status("Notebook created and selected.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let next_notebook = Rc::clone(&notebook);
    window.on_next_notebook(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = next_notebook.borrow_mut().next_notebook();
        match result {
            Ok(()) => {
                update_library_view(&window, &next_notebook.borrow());
                window.set_answer("".into());
                window.set_status("Switched notebooks.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let delete_notebook = Rc::clone(&notebook);
    window.on_delete_notebook(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = delete_notebook.borrow_mut().delete_active_notebook();
        match result {
            Ok(()) => {
                update_library_view(&window, &delete_notebook.borrow());
                window.set_answer("".into());
                window.set_status("Notebook deleted.".into());
            }
            Err(error) => window.set_status(error.into()),
        }
    });

    let weak_window = window.as_weak();
    let add_note = Rc::clone(&notebook);
    window.on_add_note(move || {
        let Some(window) = weak_window.upgrade() else {
            return;
        };
        let result = {
            add_note
                .borrow_mut()
                .add_note(&window.get_note_title(), &window.get_note_text())
        };
        match result {
            Ok(()) => {
                window.set_note_title("".into());
                window.set_note_text("".into());
                update_library_view(&window, &add_note.borrow());
                window.set_status("Note saved.".into());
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
