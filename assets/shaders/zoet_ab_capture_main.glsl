//!DESC Zoet A/B Split - Capture Pre-Upscale Main Frame
//!HOOK MAIN
//!BIND HOOKED
//!SAVE ZOET_ORIG_MAIN

vec4 hook() {
    return HOOKED_tex(HOOKED_pos);
}
