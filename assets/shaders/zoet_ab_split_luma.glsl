//!DESC Zoet A/B Split - Composite Original vs Upscaled Luma
//!HOOK LUMA
//!BIND HOOKED
//!BIND ZOET_ORIG_LUMA

vec4 hook() {
    if (HOOKED_pos.x < 0.5) {
        return ZOET_ORIG_LUMA_tex(HOOKED_pos);
    }
    return HOOKED_tex(HOOKED_pos);
}
