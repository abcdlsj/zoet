//! Registers and inspects Zoet as the OS default handler for common local video formats.

use serde::Serialize;

/// File extensions covered when registering Zoet as the default video player.
#[cfg_attr(not(desktop), allow(dead_code))]
pub const VIDEO_FILE_EXTENSIONS: &[&str] = &[
    "mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "m2ts", "flv", "wmv", "ogv", "mpg", "mpeg",
];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultMediaHandlerStatus {
    /// True when the current platform/build supports setting Zoet as default directly.
    pub supported: bool,
    /// True when Zoet is currently the default handler for primary video types.
    pub is_default: bool,
    /// True when clicking the button opens OS settings instead of writing directly (Windows).
    pub opens_system_settings: bool,
    /// Optional reason when unsupported (e.g. running an unbundled dev binary on macOS).
    pub reason: Option<String>,
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_void, CStr};

    use super::{DefaultMediaHandlerStatus, VIDEO_FILE_EXTENSIONS};

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFBundleRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFStringEncoding = u32;
    type LSRolesMask = u32;
    type OSStatus = i32;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;
    const K_LS_ROLES_VIEWER: LSRolesMask = 0x0000_0002;

    /// Core movie UTIs registered alongside extension-derived UTIs.
    const CORE_VIDEO_UTIS: &[&str] = &[
        "public.movie",
        "public.mpeg-4",
        "com.apple.quicktime-movie",
        "com.apple.m4v-video",
        "public.avi",
        "public.mpeg",
        "public.mpeg-2-video",
        "public.mpeg-2-transport-stream",
        "org.matroska.mkv",
        "org.webmproject.webm",
    ];

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFBundleGetMainBundle() -> CFBundleRef;
        fn CFBundleGetIdentifier(bundle: CFBundleRef) -> CFStringRef;
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: isize,
            encoding: CFStringEncoding,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: CFStringEncoding,
        ) -> u8;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "CoreServices", kind = "framework")]
    extern "C" {
        static kUTTagClassFilenameExtension: CFStringRef;
        static kUTTypeAudiovisualContent: CFStringRef;
        fn UTTypeCreatePreferredIdentifierForTag(
            in_tag_class: CFStringRef,
            in_tag: CFStringRef,
            in_conforming_to_uti: CFStringRef,
        ) -> CFStringRef;
        fn LSCopyDefaultRoleHandlerForContentType(
            in_content_type: CFStringRef,
            in_role: LSRolesMask,
        ) -> CFStringRef;
        fn LSSetDefaultRoleHandlerForContentType(
            in_content_type: CFStringRef,
            in_role: LSRolesMask,
            in_handler_bundle_id: CFStringRef,
        ) -> OSStatus;
    }

    struct OwnedCfString(CFStringRef);

    impl OwnedCfString {
        fn from_str(s: &str) -> Option<Self> {
            // SAFETY: Valid UTF-8 byte slice with matching byte length.
            let ptr = unsafe {
                CFStringCreateWithBytes(
                    std::ptr::null(),
                    s.as_ptr(),
                    s.len() as isize,
                    K_CF_STRING_ENCODING_UTF8,
                    0,
                )
            };
            if ptr.is_null() {
                None
            } else {
                Some(Self(ptr))
            }
        }

        fn as_ptr(&self) -> CFStringRef {
            self.0
        }
    }

    impl Drop for OwnedCfString {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: `self.0` is an owned CoreFoundation object created/copied by us.
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn cf_string_to_rust(cf: CFStringRef) -> Option<String> {
        if cf.is_null() {
            return None;
        }
        let mut buf = [0i8; 512];
        // SAFETY: `buf` is valid writable memory of `buf.len()` bytes.
        let ok = unsafe {
            CFStringGetCString(
                cf,
                buf.as_mut_ptr(),
                buf.len() as isize,
                K_CF_STRING_ENCODING_UTF8,
            )
        };
        if ok == 0 {
            return None;
        }
        // SAFETY: `CFStringGetCString` writes a NUL-terminated UTF-8 C string on success.
        let cstr = unsafe { CStr::from_ptr(buf.as_ptr()) };
        Some(cstr.to_string_lossy().into_owned())
    }

    fn current_bundle_id() -> Option<String> {
        // SAFETY: CoreFoundation bundle getters are thread-safe read-only queries.
        let bundle = unsafe { CFBundleGetMainBundle() };
        if bundle.is_null() {
            return None;
        }
        let cf_id = unsafe { CFBundleGetIdentifier(bundle) };
        cf_string_to_rust(cf_id).filter(|s| !s.trim().is_empty())
    }

    fn collect_target_utis() -> Vec<String> {
        let mut utis: Vec<String> = CORE_VIDEO_UTIS.iter().map(|s| (*s).to_string()).collect();
        for ext in VIDEO_FILE_EXTENSIONS {
            let Some(ext_cf) = OwnedCfString::from_str(ext) else {
                continue;
            };
            // SAFETY: Valid CFString pointers; returned CFString is owned and released via OwnedCfString.
            let uti_ptr = unsafe {
                UTTypeCreatePreferredIdentifierForTag(
                    kUTTagClassFilenameExtension,
                    ext_cf.as_ptr(),
                    kUTTypeAudiovisualContent,
                )
            };
            if uti_ptr.is_null() {
                continue;
            }
            let owned = OwnedCfString(uti_ptr);
            if let Some(uti) = cf_string_to_rust(owned.as_ptr()) {
                if !utis.iter().any(|existing| existing.eq_ignore_ascii_case(&uti)) {
                    utis.push(uti);
                }
            }
        }
        utis
    }

    fn default_handler_for_uti(uti: &str) -> Option<String> {
        let uti_cf = OwnedCfString::from_str(uti)?;
        // SAFETY: Returns a retained CFStringRef or null.
        let handler_ptr =
            unsafe { LSCopyDefaultRoleHandlerForContentType(uti_cf.as_ptr(), K_LS_ROLES_VIEWER) };
        if handler_ptr.is_null() {
            return None;
        }
        let owned = OwnedCfString(handler_ptr);
        cf_string_to_rust(owned.as_ptr())
    }

    pub fn get_status() -> DefaultMediaHandlerStatus {
        let Some(bundle_id) = current_bundle_id() else {
            return DefaultMediaHandlerStatus {
                supported: false,
                is_default: false,
                opens_system_settings: false,
                reason: Some("Available in installed Zoet.app builds.".to_string()),
            };
        };

        let mp4_is_default = default_handler_for_uti("public.mpeg-4")
            .is_some_and(|id| id.eq_ignore_ascii_case(&bundle_id));
        let movie_is_default = default_handler_for_uti("public.movie")
            .is_some_and(|id| id.eq_ignore_ascii_case(&bundle_id));

        DefaultMediaHandlerStatus {
            supported: true,
            is_default: mp4_is_default && movie_is_default,
            opens_system_settings: false,
            reason: None,
        }
    }

    pub fn set_default() -> Result<DefaultMediaHandlerStatus, String> {
        let Some(bundle_id) = current_bundle_id() else {
            return Err("Install Zoet.app to register it as the default media player.".to_string());
        };
        let bundle_cf = OwnedCfString::from_str(&bundle_id)
            .ok_or_else(|| "Failed to encode bundle identifier".to_string())?;

        let utis = collect_target_utis();
        let mut applied = 0usize;
        let mut last_err: Option<OSStatus> = None;

        for uti in &utis {
            let Some(uti_cf) = OwnedCfString::from_str(uti) else {
                continue;
            };
            // SAFETY: Valid CFStringRefs passed to LaunchServices role registration API.
            let status = unsafe {
                LSSetDefaultRoleHandlerForContentType(
                    uti_cf.as_ptr(),
                    K_LS_ROLES_VIEWER,
                    bundle_cf.as_ptr(),
                )
            };
            if status == 0 {
                applied += 1;
            } else {
                last_err = Some(status);
            }
        }

        if applied == 0 {
            return Err(format!(
                "macOS LaunchServices rejected registration (status {}).",
                last_err.unwrap_or(-1)
            ));
        }

        Ok(get_status())
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::process::Command;

    use super::DefaultMediaHandlerStatus;

    pub fn get_status() -> DefaultMediaHandlerStatus {
        DefaultMediaHandlerStatus {
            supported: true,
            is_default: false,
            opens_system_settings: true,
            reason: None,
        }
    }

    pub fn set_default() -> Result<DefaultMediaHandlerStatus, String> {
        Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:defaultapps"])
            .spawn()
            .map_err(|e| format!("Failed to open Windows Default Apps: {e}"))?;
        Ok(get_status())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::process::Command;

    use super::DefaultMediaHandlerStatus;

    const VIDEO_MIMES: &[&str] = &[
        "video/mp4",
        "video/x-matroska",
        "video/quicktime",
        "video/webm",
        "video/x-msvideo",
        "video/mpeg",
        "video/mp2t",
    ];

    pub fn get_status() -> DefaultMediaHandlerStatus {
        let is_default = Command::new("xdg-mime")
            .args(["query", "default", "video/mp4"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_ascii_lowercase())
            .is_some_and(|out| out.contains("zoet"));

        DefaultMediaHandlerStatus {
            supported: true,
            is_default,
            opens_system_settings: false,
            reason: None,
        }
    }

    pub fn set_default() -> Result<DefaultMediaHandlerStatus, String> {
        let mut cmd = Command::new("xdg-mime");
        cmd.arg("default").arg("zoet.desktop");
        for mime in VIDEO_MIMES {
            cmd.arg(mime);
        }
        let status = cmd
            .status()
            .map_err(|e| format!("Failed to invoke xdg-mime: {e}"))?;
        if !status.success() {
            return Err("xdg-mime exited with a non-zero status.".to_string());
        }
        Ok(get_status())
    }
}

#[cfg(target_os = "ios")]
mod platform {
    use super::DefaultMediaHandlerStatus;

    pub fn get_status() -> DefaultMediaHandlerStatus {
        DefaultMediaHandlerStatus {
            supported: false,
            is_default: false,
            opens_system_settings: false,
            reason: None,
        }
    }

    pub fn set_default() -> Result<DefaultMediaHandlerStatus, String> {
        Err("Not supported on iOS.".to_string())
    }
}

pub fn get_default_media_handler_status() -> DefaultMediaHandlerStatus {
    platform::get_status()
}

pub fn set_as_default_media_player() -> Result<DefaultMediaHandlerStatus, String> {
    platform::set_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn covers_primary_video_extensions() {
        assert!(VIDEO_FILE_EXTENSIONS.contains(&"mp4"));
        assert!(VIDEO_FILE_EXTENSIONS.contains(&"mkv"));
        assert!(VIDEO_FILE_EXTENSIONS.contains(&"mov"));
        assert!(VIDEO_FILE_EXTENSIONS.contains(&"webm"));
    }

    #[test]
    fn status_query_is_safe_outside_app_bundle() {
        let status = get_default_media_handler_status();
        // Unit test binary is never a signed .app bundle on macOS; must not panic.
        #[cfg(target_os = "macos")]
        assert!(!status.is_default);
        let _ = status.supported;
    }
}
