/// LeaseOS desktop shell. The window loads the Vite client; this crate adds no
/// filesystem, shell, or HTTP permissions of its own.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running LeaseOS");
}
