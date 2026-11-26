//!DESC Zoet A/B Split - Composite Original vs Upscaled Main Frame
//!HOOK OUTPUT
//!BIND HOOKED
//!BIND ZOET_ORIG_MAIN

vec4 hook() {
    float px = 1.0 / OUTPUT_size.x;
    if (abs(HOOKED_pos.x - 0.5) <= px * 0.75) {
        return mix(HOOKED_tex(HOOKED_pos), vec4(1.0, 1.0, 1.0, 1.0), 0.75);
    }
    if (HOOKED_pos.x < 0.5) {
        return ZOET_ORIG_MAIN_tex(HOOKED_pos);
    }
    return HOOKED_tex(HOOKED_pos);
}
