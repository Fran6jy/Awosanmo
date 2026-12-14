# Awosanmo

**A self-hosted private cloud, torrent client, media player and music library.**
Paste a magnet link, upload a `.torrent`, or upload any file — Awosanmo downloads
it onto your VPS and lets you **stream or download it from anywhere**, with
sequential downloading so video starts playing before the download finishes.

It looks and works like a small operating system: a **macOS-style desktop** on
computers (menu bar, dock, windows you can drag, resize, minimise and keep open
together) and an **iOS-style app layout** on phones (home screen and tab bar).

A lightweight, self-hosted alternative to Seedr, tuned to run on a 1 vCPU / 1 GB
RAM box (the Oracle Cloud Free Tier in particular).

> **Live & deployed.** Running on an Oracle Ubuntu VM behind nginx + a Cloudflare
> tunnel. For operating the running instance, see **[docs/HANDOFF.md](docs/HANDOFF.md)**.
> Music is documented in **[docs/MUSIC_ARCHITECTURE.md](docs/MUSIC_ARCHITECTURE.md)**.

---

## Highlights

- **Multi-user & secure** — fully siloed accounts with sign-up locked by default,
  HttpOnly-cookie refresh sessions (1h access / 30d refresh, rotating + revocable),
  password change, server-side logout, and optional **TOTP two-factor** (Google
  Authenticator / Authy) enrolled via QR.
- **Torrent engine** — magnet links & `.torrent` uploads, live peers/seeds/ETA/
  speeds, sticky pause/resume/reannounce, sequential download for streaming,
  session persistence + restore after restart, crash-safe error handling, and
  Seedr-style auto-stop when downloads complete.
- **Selective torrent downloads** — metadata-first file picker with search,
  select-all, per-file sizes, and a selected-total summary. Only chosen files
  download, appear in the library, and count against the user's storage quota.
- **Desktop multitasking** — Files, Music, Settings and file previews open as
  separate windows that stay open together. Drag, resize, zoom, minimise to the
  dock, ⌘W / ⌘M; music keeps playing while you switch. Windows remember their
  size and position and always stay clear of the menu bar and dock.
- **Music** — search or paste a Spotify/Tidal/Qobuz/Deezer link, download
  verified FLAC through the Mornye sidecar (Qobuz → Tidal → Deezer), and play it
  from the Library. See `docs/MUSIC_ARCHITECTURE.md`.
- **Streaming + previews** — HTTP range requests / 206 partial content, fast seek,
  no full buffering, token-authenticated per file, video resume position, audio
  playback, browser-compatible MKV/HEVC transcode fallback, image/PDF/text
  previews, and an in-browser EPUB reader.
- **Finder-style Files window** — Favourites sidebar (drop files on it to move
  them), sortable Name / Date Added / Size / Kind columns, list or icon view,
  click / ⌘-click / Shift-click selection, double-click to open, a status bar,
  and compact toolbar menus (filter, new folder, upload files or a folder).
  Account-synced custom wallpapers and representative video thumbnails.
- **Finder operations** — hierarchical folder navigation and moves, movable folders,
  recursive folder cut/copy/paste, desktop right-click and mobile long-press menus,
  with destructive actions kept out of the persistent file list,
  cut/copy/paste, drag-and-drop uploads, type filters, and multi-file actions.
- **Reader and player controls** — PDF/EPUB zoom, previews that open as their
  own desktop window, true fullscreen viewing, and an explicit **Open with** chooser
  for VLC, the device share sheet, or copying a signed HTTPS stream URL for any
  network player.
- **Files** — upload individual files or whole folders (streamed to disk with
  nested directory structure preserved), search, rename, delete,
  download, **multi-select + bulk delete**, **ZIP download**, **folders** (create/
  rename/delete/move with breadcrumbs), **right-click context menus**,
  **drag-and-drop into folders**, add-by-URL, thumbnails, resilient
  completed-torrent downloads, and a **delete confirmation** on every path.
- **WebDAV access** — opt-in Documents by Readdle and desktop file-client access
  to the same user-isolated library, with a separate revocable app password,
  HTTP range streaming, uploads, folders, moves, copies, and quota enforcement.
- **Seedr-style workflow** — click the magnet box to auto-fill a clipboard magnet
  link over HTTPS, header storage quota bar, dense file-manager list view, drag a
  file onto a folder to move it (with clear drop-zone highlighting and a move
  cursor, never the not-allowed icon), and completed uploads kept out of active
  torrent controls.
- **Low-cost fast mode** — magnets appear in the dashboard immediately, duplicate
  same-user magnets/info-hashes reuse the existing torrent row, and metadata
  continues resolving in the background without storing a giant shared cache.
- **Completion cleanup** — when a torrent reaches 100%, Awosanmo marks it
  completed, stops the seeding session, and leaves the files available in Files.
- **Stale-storage prevention** — completion removes skipped torrent payloads;
  startup removes completed torrents with no selected files and download
  directories that have had no database owner for at least 24 hours. The
  `scripts/cleanup-storage.py` utility provides dry-run and explicit apply modes.
- **Verified completion** — active transfers never round up to 100%; completion
  requires WebTorrent's piece verification, and full-file downloads remain
  blocked until that succeeds. After a server/container restart, existing data
  is hash-checked from disk before it is treated as complete.
- **Sticky transfer controls** — pause reflects on the first click, zeroes speeds,
  and stays paused until an explicit resume; background torrent events cannot
  auto-resume it.
- **Real-time UI** — Socket.IO pushes torrent progress live; toast + desktop
  notifications on completion.
- **Media metadata** — `ffprobe` extracts resolution, codec, duration, bitrate,
  frame rate, and track counts.
- **Awosanmo Cloud OS** — a macOS-inspired desktop (menu bar, dock, working
  traffic-light buttons, a lock-screen sign-in, a System Settings-style Settings
  window with a Light / Dark picker) and its own Awosanmo icon set. Light and
  dark mode cover every window, menu and widget. Ctrl-K search and the error
  boundary remain built in.
- **iOS-style phone layout** — below 1024px wide the same app becomes a home
  screen with a bottom tab bar (Home, Files, Music, Settings), inset grouped
  lists, a Select mode in Files, and drill-in Settings.
- **Documented & tested** — interactive Swagger UI at `/api/docs` (OpenAPI 3.0)
  and a Vitest suite covering auth, token scopes, SSRF guards, quota races,
  selective torrent storage, byte ranges, 2FA, and user isolation.
- **Low-memory by design** — Node streams end-to-end, per-user storage quotas,
  `--max-old-space-size=384`, WAL SQLite with a small page cache, capped torrent
  connections, and one protected ffmpeg transcode slot.
- **Background resilience** — production runs as a detached Docker Compose
  service with `restart: unless-stopped`, so crashes/OOM exits are restarted by
  Docker without an SSH login.

---

## Tech stack

**Backend:** Node.js 22 · Express 5 · TypeScript · WebTorrent · Socket.IO ·
better-sqlite3 · Multer · archiver · ffprobe/ffmpeg · pino · Zod · JWT · bcrypt ·
otplib + qrcode (2FA) · swagger-ui-express · Vitest

**Frontend:** React 19 · TypeScript · Vite · Tailwind CSS · Framer Motion ·
TanStack Query · React Router · Video.js · epub.js · Lucide icons ·
socket.io-client

**Infra:** Docker · Docker Compose · nginx · systemd · Cloudflare Tunnel · Oracle
Cloud (Ubuntu)

---

## Monorepo layout

```
apps/
  api/       Express + TypeScript API, WebTorrent engine, streaming, SQLite
  web/       React + TypeScript + Vite single-page app
services/
  mornye/    Music download sidecar image (Qobuz / Tidal / Deezer)
deploy/      nginx, systemd units, Oracle setup + backup scripts
docs/        DEPLOYMENT.md, HANDOFF.md, MUSIC_ARCHITECTURE.md
scripts/     cleanup-storage.py (storage audit / cleanup)
Dockerfile · docker-compose.yml · docker-compose.prod.yml
```

The API also serves the built SPA (`apps/web/dist`) in production, so the whole
app runs from **one container** on one origin.

Production also runs the **Mornye** music sidecar next to the app container
(`docker-compose.prod.yml`); it is only reachable from the API.

---

## Target environment

- Ubuntu 24.04 / 20.04 LTS · 1 vCPU · 1 GB RAM · 100 GB SSD · 2 GB swap
- Everything is optimized for low memory: streams everywhere, no full-file
  buffering, capped connections, small caches.

---

## Local development

Requires Node 22+ and `ffmpeg`/`ffprobe` on PATH (for media metadata).

```bash
git clone https://github.com/Fran6jy/Awosanmo.git
cd Awosanmo
npm install
cp .env.example apps/api/.env    # then edit secrets

# run API (:4000) and web (:5173) together
npm run dev
```

- Web dev server proxies to the API via `VITE_API_URL` (defaults to
  `http://localhost:4000` in dev).
- Build everything: `npm run build`. Type-check the API: `npm run lint`.
- Run tests: `npm test` (Vitest, uses an isolated throwaway SQLite DB).
- Explore the API: browse Swagger UI at `<server>/api/docs`.

---

## Configuration

Configuration is environment-driven. See **[.env.example](.env.example)** and the
full table in **[docs/HANDOFF.md §6](docs/HANDOFF.md)**. Key values:

| Key | Purpose |
| --- | --- |
| `JWT_SECRET` | Token signing secret (production requires 32+ characters) |
| `AUTH_TOKEN_TTL` | Login token lifetime (default `30d`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeded admin; required in production (password 12+ characters) |
| `ALLOW_REGISTRATION` | Enable public self sign-up (`false` by default) |
| `DEFAULT_QUOTA_BYTES` | New-user quota (default 20 GB, `0` unlimited) |
| `MAX_REMOTE_BYTES` | Max add-by-URL file size |
| `DATA_DIR` / `DB_PATH` | Data + SQLite location |
| `CORS_ORIGIN` | Allowed browser origin |
| `MAX_UPLOAD_RATE` / `MAX_DOWNLOAD_RATE` | Bandwidth throttles (bytes/s) |
| `TORRENT_PORT` / `TORRENT_MAX_CONNS` | Swarm port + peer cap |

---

## Deployment

The backend is a **stateful, long-running process** (live peer connections,
on-disk SQLite, background downloads, range streaming). It must run on a VPS —
**not** a serverless platform. See **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** for
the full walk-through and **[docs/HANDOFF.md](docs/HANDOFF.md)** for the live setup.

### Quick deploy on Ubuntu (Docker)

```bash
sudo git clone https://github.com/Fran6jy/Awosanmo.git /opt/awosanmo
cd /opt/awosanmo
sudo bash deploy/oracle-ubuntu-setup.sh      # Docker, nginx, swap, firewall
sudo cp .env.example .env && sudo nano .env  # JWT_SECRET, ADMIN_PASSWORD, CORS_ORIGIN
sudo docker compose -f docker-compose.prod.yml up -d --build
curl -fsS http://127.0.0.1:4000/health       # -> {"ok":true}
```

Then put nginx in front (`deploy/nginx.conf`) and add HTTPS. Without a domain, a
**Cloudflare Tunnel** gives you HTTPS with no open 443:

```bash
cloudflared tunnel --url http://localhost:80   # ephemeral https URL
```

For a permanent URL, add a domain to Cloudflare and use a *named* tunnel, or run
`certbot` for TLS on your domain.

### About Vercel

Vercel is serverless and **cannot host the backend** (no persistent process, no
long-lived peer connections, ephemeral filesystem, short timeouts). The live site
serves the frontend from the API container, so no Vercel config is kept. The VPS
is not optional.

---

## Scaling, monitoring & maintenance

- **Monitoring:** `GET /health`, `GET /api/stats` (memory/uptime/torrent count),
  `GET /api/storage` (used/available). Container has a Docker healthcheck.
- **Runtime supervision:** production uses Docker Compose, not PM2. The
  `restart: unless-stopped` policy restarts the container after a crash or OOM
  exit; healthcheck failures are visible but do not by themselves restart Docker.
- **Logs:** structured JSON via pino (`docker logs`), plus nginx access/error logs.
- **Backups:** `deploy/backup.sh` + `awosanmo-backup.timer` snapshot the SQLite DB.
  Downloaded media is re-downloadable and not backed up by default.
- **Redeploy:** `git pull` + `docker compose -f docker-compose.prod.yml up -d --build` (or
  `deploy/deploy-oracle.sh`). See the runbook in **[docs/HANDOFF.md §7](docs/HANDOFF.md)**.
- **Scaling up:** raise `TORRENT_MAX_CONNS`, `MAX_*_RATE`, and Node heap on a
  bigger VM. The architecture (repository-style modules, token-authed media,
  same-origin SPA) is ready for multi-user isolation and object storage later.

---

## Roadmap

Implemented: multi-user isolation + gated sign-up, refresh tokens, password
change, TOTP 2FA, macOS-style multitasking desktop, iOS-style phone layout,
music downloads + library, torrent engine (magnet + `.torrent`), Seedr-style clipboard auto-paste,
streaming, uploads, add-by-URL, thumbnails, file manager (search/rename/delete/
bulk/ZIP/folders/context-menus/drag-to-folder/delete-confirm), video/audio/image/
PDF/text/EPUB viewing, themed file previews, header storage quota, low-cost fast
magnet mode, premium dark/light redesign, automatic completion cleanup, live
per-user updates, media probing, OpenAPI docs, automated tests, deploy tooling.

Fast mode is deliberately cheap: it improves perceived speed with optimistic UI,
immediate socket publication, and same-user duplicate reuse. It does **not** keep
a large shared Seedr-style cache of other users' torrents.

Not yet built: **OAuth** (blocked on a domain for a stable redirect URL), FTP/SFTP
fetch, cloud integrations, share links, RSS automation, plugin architecture. See
**[docs/HANDOFF.md §10](docs/HANDOFF.md)** for detail.

---

## License

Private. All rights reserved.
