fn main() {
    println!("cargo:rerun-if-env-changed=MPV_LIB_DIR");
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" || target_os == "linux" {
        if let Ok(lib_dir) = std::env::var("MPV_LIB_DIR") {
            if !lib_dir.is_empty() {
                println!("cargo:rustc-link-arg=-Wl,-rpath,{lib_dir}");
            }
        }
    }
    tauri_build::build()
}
