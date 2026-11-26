# Built-in GLSL Shader Presets

Real-time GPU upscaling and A/B split-screen comparison shaders loaded directly into `libmpv`'s `vo=gpu-next` (`libplacebo`) `glsl-shaders` pipeline.

## Bundled Shaders & Licenses

| File | Preset | Author / Upstream | License |
| :--- | :--- | :--- | :--- |
| `ArtCNN_C4F16.glsl` | Clear Lines (`animeClean`) | Joao Chrisostomo, Kacper Michajłow ([Artoriuz/ArtCNN](https://github.com/Artoriuz/ArtCNN)) | MIT |
| `Anime4K_Clamp_Highlights.glsl` | Denoise & Restore (`animeDenoise`) | bloc97 ([bloc97/Anime4K](https://github.com/bloc97/Anime4K)) | MIT |
| `Anime4K_Restore_CNN_M.glsl` | Denoise & Restore (`animeDenoise`) | bloc97 ([bloc97/Anime4K](https://github.com/bloc97/Anime4K)) | MIT |
| `Anime4K_Upscale_CNN_x2_M.glsl` | Optional Anime4K Mode A | bloc97 ([bloc97/Anime4K](https://github.com/bloc97/Anime4K)) | MIT |
| `Anime4K_Upscale_Denoise_CNN_x2_M.glsl` | Denoise & Restore (`animeDenoise`) | bloc97 ([bloc97/Anime4K](https://github.com/bloc97/Anime4K)) | MIT |
| `FSRCNNX_x2_8-0-4-1.glsl` | Cinema Sharpness (`cinemaSharp`) | igv ([igv/FSRCNN-TensorFlow](https://github.com/igv/FSRCNN-TensorFlow)) | LGPL-3.0-or-later |
| `KrigBilateral.glsl` | Cinema Sharpness (`cinemaSharp`) | Shiandow / igv | LGPL-3.0-or-later |
| `zoet_ab_capture_luma.glsl` | A/B Split Compare | Zoet Contributors | MIT |
| `zoet_ab_split_luma.glsl` | A/B Split Compare | Zoet Contributors | MIT |
| `zoet_ab_capture_main.glsl` | A/B Split Compare | Zoet Contributors | MIT |
| `zoet_ab_split_main.glsl` | A/B Split Compare | Zoet Contributors | MIT |
| `zoet_ab_divider.glsl` | A/B Split Compare | Zoet Contributors | MIT |

All shaders remain separate plaintext `.glsl` data files loaded dynamically by `libmpv` at runtime (preserving LGPL-3.0 dynamic-replacement compatibility for `FSRCNNX` and `KrigBilateral`; see `docs/DECISIONS.md` ADR-007).
