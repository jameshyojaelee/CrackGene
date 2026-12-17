// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn configure_linux_webview_env() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some() {
        return;
    }

    let has_nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists();
    let has_dri_render_node = std::fs::read_dir("/dev/dri")
        .ok()
        .map(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name();
                let s = name.to_string_lossy();
                s.starts_with("renderD") || s.starts_with("card")
            })
        })
        .unwrap_or(false);

    if has_nvidia || !has_dri_render_node {
        // Avoid WebKitGTK DMA-BUF blank screens on Wayland+NVIDIA and GBM crashes in headless/containerized environments.
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_webview_env();
    pstash_desktop_lib::run();
}
