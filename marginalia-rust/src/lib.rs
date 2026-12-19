mod sample;
mod study;
mod ui;
use std::path::PathBuf;
pub fn launch(mut options: eframe::NativeOptions, path: Option<PathBuf>) -> eframe::Result {
    options.viewport = eframe::egui::ViewportBuilder::default()
        .with_inner_size([1040., 740.])
        .with_min_inner_size([310., 420.]);
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        options.run_and_return = false;
    }
    let dir = path
        .or_else(dirs::data_local_dir)
        .unwrap_or_default()
        .join("Marginalia");
    eframe::run_native(
        "Marginalia",
        options,
        Box::new(move |cc| Ok(Box::new(ui::Desk::new(cc, dir)))),
    )
}
#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(app: winit::platform::android::activity::AndroidApp) {
    let path = app.internal_data_path();
    let options = eframe::NativeOptions {
        android_app: Some(app),
        ..Default::default()
    };
    launch(options, path).expect("Marginalia startup failed");
}
