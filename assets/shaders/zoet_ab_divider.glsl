//!DESC Zoet A/B Split - Center Divider Line
//!HOOK OUTPUT
//!BIND HOOKED

vec4 hook() {
    float px = 1.0 / OUTPUT_size.x;
    if (abs(HOOKED_pos.x - 0.5) <= px * 0.75) {
        return mix(HOOKED_tex(HOOKED_pos), vec4(1.0, 1.0, 1.0, 1.0), 0.75);
    }
    return HOOKED_tex(HOOKED_pos);
}
