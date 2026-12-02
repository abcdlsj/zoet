//! Native macOS ImageIO / CoreGraphics image encoding fallback.
//!
//! Used when `libmpv` is built without FFmpeg image encoders (e.g. LGPL MPVKit
//! bundles targeting macOS 13.0+) so both screenshots (`screenshot-raw`) and
//! headless video thumbnails (`vo=libmpv` software render) continue to produce
//! standard PNG/JPEG files with zero extra Rust dependencies.

use std::ffi::{c_char, c_void};
use std::fs;
use std::path::Path;
use std::ptr;

use crate::error::{PlayerError, Result};

type CFTypeRef = *const c_void;
type CFAllocatorRef = *const c_void;
type CFStringRef = *const c_void;
type CFDataRef = *const c_void;
type CFMutableDataRef = *mut c_void;
type CFDictionaryRef = *const c_void;
type CFNumberRef = *const c_void;
type CGColorSpaceRef = *const c_void;
type CGDataProviderRef = *const c_void;
type CGImageRef = *const c_void;
type CGImageDestinationRef = *mut c_void;

const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CF_NUMBER_FLOAT64_TYPE: isize = 6;

// CGBitmapInfo flags from CoreGraphics/CGImage.h
const K_CG_IMAGE_ALPHA_NONE_SKIP_LAST: u32 = 5; // RGBA / RGBX
const K_CG_IMAGE_ALPHA_NONE_SKIP_FIRST: u32 = 6; // with 32Little => BGRX / BGRA
const K_CG_BITMAP_BYTE_ORDER_32_LITTLE: u32 = 2 << 12;
const K_CG_BITMAP_BYTE_ORDER_32_BIG: u32 = 4 << 12;
const K_CG_RENDERING_INTENT_DEFAULT: u32 = 0;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CFTypeRef);
    fn CFDataCreate(allocator: CFAllocatorRef, bytes: *const u8, length: isize) -> CFDataRef;
    fn CFDataCreateMutable(allocator: CFAllocatorRef, capacity: isize) -> CFMutableDataRef;
    fn CFDataGetLength(the_data: CFDataRef) -> isize;
    fn CFDataGetBytePtr(the_data: CFDataRef) -> *const u8;
    fn CFStringCreateWithCString(
        alloc: CFAllocatorRef,
        c_str: *const c_char,
        encoding: u32,
    ) -> CFStringRef;
    fn CFNumberCreate(
        allocator: CFAllocatorRef,
        the_type: isize,
        value_ptr: *const c_void,
    ) -> CFNumberRef;
    fn CFDictionaryCreate(
        allocator: CFAllocatorRef,
        keys: *const *const c_void,
        values: *const *const c_void,
        num_values: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> CFDictionaryRef;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
    fn CGDataProviderCreateWithCFData(data: CFDataRef) -> CGDataProviderRef;
    fn CGImageCreate(
        width: usize,
        height: usize,
        bits_per_component: usize,
        bits_per_pixel: usize,
        bytes_per_row: usize,
        space: CGColorSpaceRef,
        bitmap_info: u32,
        provider: CGDataProviderRef,
        decode: *const f64,
        should_interpolate: bool,
        intent: u32,
    ) -> CGImageRef;
}

#[link(name = "ImageIO", kind = "framework")]
extern "C" {
    static kCGImageDestinationLossyCompressionQuality: CFStringRef;
    fn CGImageDestinationCreateWithData(
        data: CFMutableDataRef,
        type_: CFStringRef,
        count: usize,
        options: CFDictionaryRef,
    ) -> CGImageDestinationRef;
    fn CGImageDestinationAddImage(
        idst: CGImageDestinationRef,
        image: CGImageRef,
        properties: CFDictionaryRef,
    );
    fn CGImageDestinationFinalize(idst: CGImageDestinationRef) -> bool;
}

struct CfGuard(CFTypeRef);
impl Drop for CfGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub enum PixelLayout {
    /// 4-byte `[R, G, B, X]` pixels (e.g. `mpv_render_context` SW `"rgba"`).
    Rgba,
    /// 4-byte `[B, G, R, X]` pixels (e.g. `screenshot-raw` `"bgr0"` / `"bgra"`).
    Bgrx,
}

#[derive(Debug, Clone, Copy)]
pub enum ImageFormat {
    Jpeg { quality: f64 },
    Png,
}

/// Encodes a 32-bit pixel buffer into JPEG or PNG bytes via macOS ImageIO.
pub fn encode_pixels(
    pixels: &[u8],
    width: usize,
    height: usize,
    stride: usize,
    layout: PixelLayout,
    format: ImageFormat,
) -> Result<Vec<u8>> {
    if width == 0 || height == 0 || stride < width.saturating_mul(4) {
        return Err(PlayerError::InvalidArgument(
            "invalid pixel buffer dimensions".into(),
        ));
    }
    let required = stride
        .checked_mul(height)
        .ok_or_else(|| PlayerError::InvalidArgument("pixel buffer size overflow".into()))?;
    if pixels.len() < required {
        return Err(PlayerError::InvalidArgument(
            "pixel buffer shorter than stride * height".into(),
        ));
    }

    let bitmap_info = match layout {
        PixelLayout::Rgba => K_CG_BITMAP_BYTE_ORDER_32_BIG | K_CG_IMAGE_ALPHA_NONE_SKIP_LAST,
        PixelLayout::Bgrx => K_CG_BITMAP_BYTE_ORDER_32_LITTLE | K_CG_IMAGE_ALPHA_NONE_SKIP_FIRST,
    };

    let uti_cstr = match format {
        ImageFormat::Jpeg { .. } => c"public.jpeg",
        ImageFormat::Png => c"public.png",
    };

    unsafe {
        let cf_data = CFDataCreate(ptr::null(), pixels.as_ptr(), required as isize);
        if cf_data.is_null() {
            return Err(PlayerError::InvalidArgument("CFDataCreate failed".into()));
        }
        let _cf_data_guard = CfGuard(cf_data);

        let provider = CGDataProviderCreateWithCFData(cf_data);
        if provider.is_null() {
            return Err(PlayerError::InvalidArgument(
                "CGDataProviderCreateWithCFData failed".into(),
            ));
        }
        let _provider_guard = CfGuard(provider);

        let color_space = CGColorSpaceCreateDeviceRGB();
        if color_space.is_null() {
            return Err(PlayerError::InvalidArgument(
                "CGColorSpaceCreateDeviceRGB failed".into(),
            ));
        }
        let _color_space_guard = CfGuard(color_space);

        let cg_image = CGImageCreate(
            width,
            height,
            8,
            32,
            stride,
            color_space,
            bitmap_info,
            provider,
            ptr::null(),
            false,
            K_CG_RENDERING_INTENT_DEFAULT,
        );
        if cg_image.is_null() {
            return Err(PlayerError::InvalidArgument("CGImageCreate failed".into()));
        }
        let _image_guard = CfGuard(cg_image);

        let out_data = CFDataCreateMutable(ptr::null(), 0);
        if out_data.is_null() {
            return Err(PlayerError::InvalidArgument(
                "CFDataCreateMutable failed".into(),
            ));
        }
        let _out_guard = CfGuard(out_data as CFTypeRef);

        let uti =
            CFStringCreateWithCString(ptr::null(), uti_cstr.as_ptr(), K_CF_STRING_ENCODING_UTF8);
        if uti.is_null() {
            return Err(PlayerError::InvalidArgument(
                "CFStringCreateWithCString failed".into(),
            ));
        }
        let _uti_guard = CfGuard(uti);

        let dest = CGImageDestinationCreateWithData(out_data, uti, 1, ptr::null());
        if dest.is_null() {
            return Err(PlayerError::InvalidArgument(
                "CGImageDestinationCreateWithData failed".into(),
            ));
        }
        let _dest_guard = CfGuard(dest as CFTypeRef);

        let mut _props_guard = CfGuard(ptr::null());
        let mut _num_guard = CfGuard(ptr::null());
        let props = match format {
            ImageFormat::Jpeg { quality } => {
                let clamped = quality.clamp(0.0, 1.0);
                let num = CFNumberCreate(
                    ptr::null(),
                    K_CF_NUMBER_FLOAT64_TYPE,
                    &clamped as *const f64 as *const c_void,
                );
                if !num.is_null() {
                    _num_guard = CfGuard(num);
                    let keys = [kCGImageDestinationLossyCompressionQuality as *const c_void];
                    let vals = [num as *const c_void];
                    let dict = CFDictionaryCreate(
                        ptr::null(),
                        keys.as_ptr(),
                        vals.as_ptr(),
                        1,
                        &kCFTypeDictionaryKeyCallBacks as *const c_void,
                        &kCFTypeDictionaryValueCallBacks as *const c_void,
                    );
                    if !dict.is_null() {
                        _props_guard = CfGuard(dict);
                        dict
                    } else {
                        ptr::null()
                    }
                } else {
                    ptr::null()
                }
            }
            ImageFormat::Png => ptr::null(),
        };

        CGImageDestinationAddImage(dest, cg_image, props);
        if !CGImageDestinationFinalize(dest) {
            return Err(PlayerError::InvalidArgument(
                "CGImageDestinationFinalize failed".into(),
            ));
        }

        let len = CFDataGetLength(out_data as CFDataRef);
        let ptr = CFDataGetBytePtr(out_data as CFDataRef);
        if len <= 0 || ptr.is_null() {
            return Err(PlayerError::InvalidArgument(
                "ImageIO produced empty output".into(),
            ));
        }
        Ok(std::slice::from_raw_parts(ptr, len as usize).to_vec())
    }
}

/// Writes a 32-bit pixel buffer to disk, inferring PNG vs JPEG from the file extension.
pub fn write_pixels_to_path(
    pixels: &[u8],
    width: usize,
    height: usize,
    stride: usize,
    layout: PixelLayout,
    path: &Path,
) -> Result<()> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    let format = match ext.as_deref() {
        Some("jpg" | "jpeg") => ImageFormat::Jpeg { quality: 0.90 },
        _ => ImageFormat::Png,
    };
    let bytes = encode_pixels(pixels, width, height, stride, layout, format)?;
    fs::write(path, bytes)
        .map_err(|e| PlayerError::InvalidArgument(format!("failed to write screenshot: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_rgba_to_valid_jpeg_and_bgrx_to_valid_png() {
        let w = 8;
        let h = 6;
        let stride = w * 4;
        let mut buf = vec![0u8; stride * h];
        for px in buf.chunks_exact_mut(4) {
            px[0] = 0x20;
            px[1] = 0x80;
            px[2] = 0xE0;
            px[3] = 0xFF;
        }

        let jpg = encode_pixels(
            &buf,
            w,
            h,
            stride,
            PixelLayout::Rgba,
            ImageFormat::Jpeg { quality: 0.82 },
        )
        .expect("JPEG encode should succeed");
        assert!(jpg.len() > 32);
        assert_eq!(&jpg[..2], &[0xFF, 0xD8]);

        let png = encode_pixels(&buf, w, h, stride, PixelLayout::Bgrx, ImageFormat::Png)
            .expect("PNG encode should succeed");
        assert!(png.len() > 32);
        assert_eq!(&png[..8], &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
    }
}
