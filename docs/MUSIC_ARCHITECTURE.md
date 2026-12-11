# Music resolver scaffold

```mermaid
flowchart LR
  Input[Search or catalog link] --> Metadata[Canonical TrackMetadata]
  Metadata --> ISRC[ISRC match]
  ISRC --> Fuzzy[Title, artist, duration fallback]
  Fuzzy --> Priority[Ordered provider adapters]
  Priority --> Waterfall[Per-provider quality waterfall]
  Waterfall --> Queue[Acquisition queue]
  Queue --> Verify[STREAMINFO and decoded MD5]
  Verify --> Tag[Vorbis tags and cover]
  Tag --> Library[Sanitized library path]
```

## Layout

- `apps/api/src/modules/music/types.ts`: provider contract, metadata model, quality tiers.
- `waterfall.ts`: deterministic provider and quality fallback.
- `flac.ts`: STREAMINFO parser, full-stream MD5 verification, tagging helper, safe path template.
- `mockProvider.ts`, `routes.ts`: self-contained demonstration catalog, authenticated API, and local FLAC import queue.
- `registry.schema.json`: proposed external registry format.
- `apps/web/src/pages/MusicPage.tsx`: responsive search, resolution result, priority and quality controls.

## Current boundary

Public catalog search uses Deezer with an iTunes fallback. The Mornye extension registry is parsed for display, and an administrator can install a reviewed registry into the separate Mornye Python runtime. Awosanmo proxies Mornye's authenticated download queue and lists completed audio files from a shared server folder. Provider availability and quality vary by extension and track. Users can also upload a local FLAC for selected metadata; the server verifies and tags it. Native desktop/mobile wrappers, a complete in-app player, and independent provider execution inside Awosanmo are not included.

An installed provider must implement `AudioProvider` and obtain streams only through authorized APIs or user supplied files. A registry entry is metadata, not executable trust: installation needs signature or hash verification, isolated process execution, explicit host permissions, and credential storage before arbitrary third-party providers can be enabled. The self-hosted server cannot use an end user's OS keyring directly; credentials need a deployment appropriate secret store.

`tagVerifiedFlac` is a server-side building block for a future acquisition worker. It requires `flac` and `metaflac` on PATH. It checks the declared sample rate and bit depth, rejects an absent STREAMINFO MD5, decodes the entire audio stream with libFLAC's `--test`, writes tags to a temporary copy, verifies again, then atomically renames. Cover input must be a local validated image supplied by the caller. Path templates are resolved beneath a configured root; a production worker should additionally pin the root and prevent symlink traversal.
