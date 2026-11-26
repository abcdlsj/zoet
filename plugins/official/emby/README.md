# Emby Plugin (`media.emby`)

Official general-purpose Emby client plugin for Zoet (compatible with standard Emby servers and Jellyfin where the MediaBrowser REST API overlaps). See [docs/plugins/EMBY.md](../../../docs/plugins/EMBY.md) for the full design and API contract.

## Development

```bash
pnpm --filter @zoet/plugin-emby typecheck
pnpm --filter @zoet/plugin-emby test
pnpm --filter @zoet/plugin-emby build
```

The compiled output in `dist/` (`app.js`, `app.css`) is committed because Zoet's `PluginCatalog` serves `plugins/emby` directly from disk at runtime (`docs/DECISIONS.md` ADR-013).
