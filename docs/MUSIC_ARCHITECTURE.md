# Music

```mermaid
flowchart LR
  Input[Search or catalog link] --> Catalog[Deezer / iTunes metadata]
  Input --> Mornye[Mornye sidecar: Qobuz -> Tidal -> Deezer]
  Mornye --> Downloads[/var/lib/awosanmo/music-downloads]
  Downloads --> Sync[sync.ts: full FLAC decode check]
  Sync --> Files[Files -> Music]
  Files --> Library[Music Library + player]
```

## Layout

- `apps/api/src/modules/music/catalog.ts`: public catalog search (Deezer, iTunes fallback).
- `mornye.ts`: authenticated proxy to the internal Mornye sidecar; link allow-list.
- `registry.ts`: reads Mornye extension registries for the Settings view.
- `routes.ts`: download queue (titles, status, stall timeout, retry, dismiss), library, covers, FLAC import.
- `sync.ts`: every 20 s, moves verified FLACs from Mornye's download folder into Files -> Music.
- `flac.ts`: STREAMINFO parser, `flac --test` verification, tagging, safe path templates.
- `services/mornye/`: sidecar image and queue-control patch.
- `apps/web/src/pages/MusicPage.tsx`: Discover, Library, Downloads and Settings views with the in-browser player.

## Behaviour notes

- Mornye runs one download at a time. A single-track job running longer than 10 minutes is cancelled and offered as a CD-quality retry.
- Provider FLACs sometimes ship without a STREAMINFO MD5. Sync accepts them when a full decode passes (every frame CRC is still checked). User imports still require the MD5.
- Failed or stopped jobs are hidden once the same link is queued again. Completed jobs already in the Library leave the queue after 24 hours.
