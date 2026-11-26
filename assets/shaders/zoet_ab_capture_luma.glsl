//!DESC Zoet A/B Split - Capture Pre-Upscale Luma
//!HOOK LUMA
//!BIND HOOKED
//!SAVE ZOET_ORIG_LUMA

vec4 hook() {
    return HOOKED_tex(HOOKED_pos);
}
