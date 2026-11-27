use std::env;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=MPV_LIB_DIR");
    println!("cargo:rerun-if-env-changed=PKG_CONFIG_PATH");

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    // iOS uses a native AVPlayer backend rather than linking desktop libmpv.
    if target_os == "ios" {
        return;
    }

    // Explicit override works on every platform (especially Windows CI/local builds).
    if let Ok(lib_dir) = env::var("MPV_LIB_DIR") {
        let dir = PathBuf::from(&lib_dir);
        println!("cargo:rustc-link-search=native={}", dir.display());
        println!("cargo:rustc-link-lib=mpv");
        if target_os == "macos" || target_os == "linux" {
            println!("cargo:rustc-link-arg=-Wl,-rpath,{}", dir.display());
        }
        return;
    }

    if target_os == "windows" {
        // Expect mpv.lib / libmpv.dll.a on LIB path when MPV_LIB_DIR is unset.
        println!("cargo:rustc-link-lib=mpv");
        return;
    }

    if let Ok(library) = pkg_config::Config::new().probe("mpv") {
        if target_os == "macos" {
            for path in &library.link_paths {
                println!("cargo:rustc-link-arg=-Wl,-rpath,{}", path.display());
            }
        }
        return;
    }

    if target_os == "macos" {
        for candidate in ["/opt/homebrew/lib", "/usr/local/lib"] {
            let dir = PathBuf::from(candidate);
            if dir.join("libmpv.dylib").exists() {
                println!("cargo:rustc-link-search=native={}", dir.display());
                println!("cargo:rustc-link-lib=mpv");
                println!("cargo:rustc-link-arg=-Wl,-rpath,{}", dir.display());
                return;
            }
        }
    }

    // Final fallback so the linker emits a clear missing-library diagnostic.
    println!("cargo:rustc-link-lib=mpv");
}
