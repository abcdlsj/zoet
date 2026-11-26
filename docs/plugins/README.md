# Official Zoet Plugins

This directory contains the official plugin collection maintained in the Zoet repository (`plugins/official/`).

Zoet's core player stays 100% media-source agnostic (`docs/DESIGN.md` Chapter 5). Official plugins live in their own isolated packages, run inside sandboxed `<iframe>` views served over `plugin://<id>/`, and communicate with Zoet exclusively through `@zoet/plugin-sdk`.

## Directory Layout

```
plugins/official/
├── registry.json          # Index of official plugins shipped with Zoet
└── <slug>/                # One folder per official plugin (e.g. emby/)
    ├── manifest.json      # Plugin metadata, entry file, icon, and permission allowlist
    ├── icon.svg           # Monochrome SVG icon (1.5px–1.75px stroke, currentColor)
    ├── index.html         # Static entry HTML loaded by plugin://<id>/index.html
    ├── package.json       # Workspace package (@zoet/plugin-<slug>)
    ├── tsconfig.json
    ├── vite.config.ts     # Deterministic build outputting dist/app.js & dist/app.css
    ├── dist/              # Compiled runtime bundle (committed — see ADR-013)
    │   ├── app.js
    │   └── app.css
    └── src/               # TypeScript source and unit tests
```

## Official vs. Local Plugins

Zoet discovers plugins from two sources:
- **Official (`official`)**: loaded from `<resource_dir>/plugins/official` in packaged builds, or `plugins/official` in local development.
- **Local (`local`)**: user-installed plugins placed in `<app_data_dir>/plugins/<folder>/` or custom paths supplied via `ZOET_PLUGINS_DIR`.

Users open and manage all installed plugins from Zoet's dedicated **Plugins** area (separate from Zoet's local browse view). Each plugin can be enabled/disabled (persisted in SQLite) or have its isolated data cleared.

## Adding a New Official Plugin

1. **Create the plugin folder**: add `plugins/official/<slug>/` with `manifest.json`, `icon.svg`, `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, and `src/`.
2. **Declare `manifest.json`**:
   ```json
   {
     "id": "media.example",
     "name": "Example",
     "version": "0.1.0",
     "description": "Concise one-line summary shown in Zoet's Plugins manager.",
     "minHostVersion": "0.1.0",
     "entry": "index.html",
     "sidebar": {
       "label": "Example",
       "icon": "icon.svg"
     },
     "permissions": {
       "network": ["*"],
       "allowSelfSignedTls": false,
       "storage": true,
       "player": true,
       "overlay": false
     }
   }
   ```
3. **Register in `plugins/official/registry.json`**: append an entry with `id`, `path`, `name`, `version`, and `description`.
4. **Bundle deterministically**: configure Vite to emit hash-free `dist/app.js` and `dist/app.css` loaded by `index.html`, and commit `dist/` so `PluginCatalog` can serve the plugin directly from disk without a runtime bundler (`docs/DECISIONS.md` ADR-013).
5. **Add bundle resources**: list the plugin's runtime assets (`manifest.json`, `index.html`, `icon.svg`, `dist/`) in `apps/desktop/src-tauri/tauri.conf.json` under `bundle.resources` so packaged builds include it without shipping `src/` or `node_modules/`.
6. **Design & verify**:
   - Write a design doc under `docs/plugins/<NAME>.md`.
   - Use `@zoet/plugin-sdk` (`createZoetHost`) for RPC and listen to `theme:update` if you want to inherit Zoet's light/dark palette (inside the Plugins surface, a plugin may also apply its own custom styling without affecting Zoet's core UI).
   - Add unit tests in `src/` and verify `pnpm install`, `pnpm typecheck`, `pnpm test`, and `cargo test --workspace` all pass.
