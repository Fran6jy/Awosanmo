import { searchArchive, downloadArchive } from "./archive.js";
import { availableProviders, verificationPause } from "./providers.js";
import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { config } from "../../config.js";
import { db } from "../../db/schema.js";
import { safeMusicPath, tagVerifiedFlac, readStreamInfo, readFlacPicture, readLossyInfo } from "./flac.js";
import { getOwnedFile, getDiskPath, deleteFile } from "../files/fileService.js";
import { searchCatalog } from "./catalog.js";
import { DEFAULT_REGISTRY, readRegistry } from "./registry.js";
import { allowedMusicUrl, mornyeConfigured, mornyeRequest } from "./mornye.js";

export const musicRoutes = Router();
const STALLED_TRACK_SECONDS = 600;
async function stopStalledMornyeTracks() {
  if (!mornyeConfigured()) return;
  const data = await mornyeRequest("/api/v1/downloads") as { jobs?: { id: string; status: string; started_at?: number | null; payload?: { items_detail?: unknown[] } }[] };
  const stale = (data.jobs ?? []).filter(job => job.status === "running" && job.started_at && job.payload?.items_detail?.length === 1 && Date.now() / 1000 - job.started_at > STALLED_TRACK_SECONDS);
  await Promise.allSettled(stale.map(job => mornyeRequest(`/api/v1/downloads/${encodeURIComponent(job.id)}/cancel`, "POST")));
}
if (mornyeConfigured()) setInterval(() => { void stopStalledMornyeTracks().catch(() => undefined); }, 60_000).unref();
const incoming = path.resolve(config.dataDir, "music-incoming");
fs.mkdirSync(incoming, { recursive: true });
const upload = multer({ dest: incoming, limits: { fileSize: config.maxUploadBytes, files: 1 } });
const metadataSchema = z.object({ title: z.string().trim().min(1).max(300), artists: z.array(z.string().trim().min(1)).min(1), album: z.string().trim().min(1), albumArtist: z.string().trim().min(1), releaseDate: z.string().optional(), trackNumber: z.number().int().positive().optional(), discNumber: z.number().int().positive().optional(), isrc: z.string().optional() });
const libraryRoot = path.resolve(config.dataDir, "music-library");
const defaultTemplate = "{AlbumArtist}/{Album} ({Year})/{TrackNumber:02d} - {Title}.flac";
let activeImports = 0;
async function drainImports() {
  while (activeImports < 2) {
    const job = db.prepare("SELECT * FROM music_imports WHERE status = 'queued' ORDER BY created_at, id LIMIT 1").get() as any;
    if (!job) return;
    db.prepare("UPDATE music_imports SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(job.id);
    activeImports++;
    void (async () => {
      try {
        const metadata = metadataSchema.parse(JSON.parse(job.metadata_json));
        const info = await readStreamInfo(job.source_path);
        const destination = safeMusicPath(path.join(libraryRoot, job.user_id), defaultTemplate, metadata);
        if (fs.existsSync(destination)) throw new Error("Destination already exists");
        await tagVerifiedFlac(job.source_path, destination, metadata, { bitDepth: info.bitDepth, sampleRate: info.sampleRate });
        db.prepare("UPDATE music_imports SET status = 'complete', destination_path = ?, bit_depth = ?, sample_rate = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(destination, info.bitDepth, info.sampleRate, job.id);
        fs.rmSync(job.source_path, { force: true });
      } catch (error) {
        db.prepare("UPDATE music_imports SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(error instanceof Error ? error.message.slice(0, 500) : "Import failed", job.id);
      } finally { activeImports--; void drainImports(); }
    })();
  }
}
export function startMusicImports() {
  db.prepare("UPDATE music_imports SET status = 'queued' WHERE status = 'processing'").run();
  void drainImports();
}
musicRoutes.get("/imports", (req: any, res) => res.json(db.prepare("SELECT id, metadata_json, status, error, bit_depth, sample_rate, created_at, updated_at FROM music_imports WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(req.user.id)));
musicRoutes.get("/imports/:id/file", (req: any, res) => {
  const job = db.prepare("SELECT destination_path, status FROM music_imports WHERE id = ? AND user_id = ?").get(req.params.id, req.user.id) as { destination_path: string | null; status: string } | undefined;
  if (!job || job.status !== "complete" || !job.destination_path) return res.sendStatus(404);
  const allowed = path.resolve(libraryRoot, req.user.id) + path.sep;
  if (!path.resolve(job.destination_path).startsWith(allowed)) return res.sendStatus(404);
  res.download(job.destination_path);
});
musicRoutes.post("/imports", upload.single("file"), async (req: any, res) => {
  const file = req.file as { path: string } | undefined;
  let metadata: unknown = null;
  try { metadata = JSON.parse(typeof req.body.metadata === "string" ? req.body.metadata : "null"); } catch { /* Invalid metadata is handled below. */ }
  const parsed = metadataSchema.safeParse(metadata);
  if (!file || !parsed.success) { if (file) fs.rmSync(file.path, { force: true }); return res.status(400).json({ error: "FLAC file and valid metadata required" }); }
  try {
    await readStreamInfo(file.path);
    const id = randomUUID();
    db.prepare("INSERT INTO music_imports (id, user_id, metadata_json, source_path) VALUES (?, ?, ?, ?)").run(id, req.user.id, JSON.stringify(parsed.data), file.path);
    void drainImports();
    res.status(202).json({ id, status: "queued" });
  } catch { fs.rmSync(file.path, { force: true }); res.status(400).json({ error: "Invalid FLAC file" }); }
});
musicRoutes.post("/imports/:id/retry", (req: any, res) => {
  const result = db.prepare("UPDATE music_imports SET status = 'queued', error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status = 'failed'").run(req.params.id, req.user.id) as { changes: number };
  if (!result.changes) return res.sendStatus(409);
  void drainImports(); res.json({ status: "queued" });
});
musicRoutes.post("/imports/:id/pause", (req: any, res) => {
  const result = db.prepare("UPDATE music_imports SET status = 'paused', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status = 'queued'").run(req.params.id, req.user.id) as { changes: number };
  res.status(result.changes ? 200 : 409).json({ status: result.changes ? "paused" : "unchanged" });
});
musicRoutes.post("/imports/:id/resume", (req: any, res) => {
  const result = db.prepare("UPDATE music_imports SET status = 'queued', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status = 'paused'").run(req.params.id, req.user.id) as { changes: number };
  if (result.changes) void drainImports();
  res.status(result.changes ? 200 : 409).json({ status: result.changes ? "queued" : "unchanged" });
});
musicRoutes.get("/registry", async (req, res) => {
  try { res.json(await readRegistry(typeof req.query.url === "string" ? req.query.url : DEFAULT_REGISTRY)); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Invalid registry" }); }
});
musicRoutes.post("/registry/install", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const url = typeof req.body?.url === "string" ? req.body.url : "";
  try {
    await readRegistry(url);
    const result = await mornyeRequest("/api/add_registry", "POST", [url], 120000) as { result?: { ok?: boolean; error?: string } };
    if (!result.result?.ok) return res.status(502).json({ error: result.result?.error ?? "Mornye could not install registry" });
    res.json({ installed: true });
  } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Registry installation failed" }); }
});
musicRoutes.get("/mornye/status", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  if (!mornyeConfigured()) return res.json({ connected: false, providers: [] });
  try { const data = await mornyeRequest("/api/v1/extensions") as { providers?: unknown[] }; res.json({ connected: true, providers: data.providers ?? [] }); }
  catch (error) { res.status(502).json({ connected: false, error: error instanceof Error ? error.message : "Mornye unavailable" }); }
});
musicRoutes.post("/archive/downloads", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const url = z.string().max(2000).safeParse(req.body?.url);
  if (!url.success) return res.sendStatus(400);
  try { res.json(await downloadArchive(url.data)); }
  catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Archive download failed" }); }
});
musicRoutes.post("/mornye/downloads", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const parsed = z.object({ url: z.string().max(2000), quality: z.enum(["LOSSLESS", "HI_RES_LOSSLESS"]).default("LOSSLESS"), allowLossy: z.boolean().default(false) }).safeParse(req.body);
  if (!parsed.success || !allowedMusicUrl(parsed.data.url)) return res.status(400).json({ error: "Use a supported music track, album, or playlist HTTPS URL" });
  const youtube = new URL(parsed.data.url).hostname === "music.youtube.com";
  if (youtube && !parsed.data.allowLossy) return res.status(400).json({ error: "Enable lossy audio to download from YouTube Music." });
  try {
    const data = await mornyeRequest("/api/v1/downloads") as { jobs?: MornyeJob[] };
    const same = (data.jobs ?? []).filter(job => job.payload?.url === parsed.data.url);
    if (same.some(job => ["queued", "running", "paused"].includes(job.status))) return res.status(409).json({ error: "This link is already in the download queue." });
    const services = availableProviders(youtube, parsed.data.allowLossy, same);
    if (!services.length) return res.status(429).json({ error: "Provider verification is paused. Try again in 15 minutes." });
    res.status(202).json(await mornyeRequest("/api/v1/downloads", "POST", { url: parsed.data.url, quality: youtube ? "LOSSLESS" : parsed.data.quality, services }));
  }
  catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Mornye unavailable" }); }
});
type MornyeItem = { source?: string; status?: string; provider?: string | null; error?: string | null; result?: string | null };
type MornyeJob = { id: string; status: string; error?: string | null; created_at?: number; started_at?: number | null; finished_at?: number | null; payload?: { url?: string; items?: number; completed_items?: number; items_detail?: MornyeItem[] } };
const DONE_RETENTION_SECONDS = 24 * 3600;
const trackInfoCache = new Map<string, { title: string; artist: string; cover?: string } | null>();
async function trackInfo(url: string) {
  if (trackInfoCache.has(url)) return trackInfoCache.get(url) ?? null;
  const deezer = /^https:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?(track|album)\/(\d+)/i.exec(url);
  let info: { title: string; artist: string; cover?: string } | null = null;
  if (deezer) {
    try {
      const response = await fetch(`https://api.deezer.com/${deezer[1].toLowerCase()}/${deezer[2]}`, { signal: AbortSignal.timeout(5000) });
      const data = await response.json() as { title?: string; artist?: { name?: string }; album?: { cover_medium?: string }; cover_medium?: string; error?: unknown };
      if (data.title && !data.error) info = { title: data.title, artist: data.artist?.name ?? "", cover: data.album?.cover_medium ?? data.cover_medium };
    } catch { return null; } // Network hiccup: do not cache, try again next poll.
  }
  trackInfoCache.set(url, info);
  return info;
}
function syncedFileFor(result?: string | null) {
  if (!result) return null;
  const relative = result.replace(/^\/app\/(?:D|d)ownloads\//, "");
  if (relative === result) return null;
  const row = db.prepare("SELECT file_id FROM music_synced_files WHERE source_path = ?").get(path.join(path.resolve(config.dataDir, "music-downloads"), ...relative.split("/"))) as { file_id: string } | undefined;
  return row?.file_id ?? null;
}
function friendlyError(job: MornyeJob) {
  const raw = job.error ?? job.payload?.items_detail?.find(item => item.error)?.error ?? "";
  if (verificationPause.test(raw)) return "Provider verification paused. Retry to try other available sources.";
  if (/HTTP 403/i.test(raw)) return "The provider refused access to this track (HTTP 403).";
  if (/503|unavailable/i.test(raw)) return "The provider is temporarily unavailable.";
  if (/not found|no (?:hi-?res )?source|no match/i.test(raw)) return "No provider had this track at the requested quality.";
  if (/utilities/i.test(raw)) return "A required Mornye extension was missing when this ran.";
  return raw ? raw.slice(0, 160) : null;
}
musicRoutes.get("/mornye/downloads", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  try {
    const data = await mornyeRequest("/api/v1/downloads") as { jobs?: MornyeJob[] };
    const all = data.jobs ?? [];
    const now = Date.now() / 1000;
    const stale = all.filter(job => job.status === "running" && job.started_at && job.payload?.items_detail?.length === 1 && now - job.started_at > STALLED_TRACK_SECONDS);
    await Promise.allSettled(stale.map(job => mornyeRequest(`/api/v1/downloads/${encodeURIComponent(job.id)}/cancel`, "POST")));
    const hidden = new Set((db.prepare("SELECT job_id FROM music_hidden_downloads WHERE user_id = ?").all(req.user.id) as { job_id: string }[]).map(row => row.job_id));
    // A failed or stopped job is superseded once the same link was queued again later.
    const superseded = (job: MornyeJob) => ["failed", "cancelled"].includes(job.status) && all.some(other => other.id !== job.id && other.payload?.url === job.payload?.url && (other.created_at ?? 0) > (job.created_at ?? 0));
    const visible = all.filter(job => !hidden.has(job.id) && !superseded(job));
    const jobs = await Promise.all(visible.map(async job => {
      const items = job.payload?.items_detail ?? [];
      const fileIds = items.map(item => syncedFileFor(item.result)).filter((id): id is string => Boolean(id));
      const info = job.payload?.url ? await trackInfo(job.payload.url) : null;
      const fallbackTitle = items[0]?.result ? path.basename(items[0].result, path.extname(items[0].result)) : null;
      return {
        id: job.id, status: stale.some(item => item.id === job.id) ? "stopping" : job.status,
        url: job.payload?.url ?? items[0]?.source ?? null,
        title: info?.title ?? fallbackTitle, artist: info?.artist ?? null, cover: info?.cover ?? null,
        provider: items.find(item => item.provider)?.provider ?? null,
        items: job.payload?.items ?? items.length ?? 1, completed: job.payload?.completed_items ?? 0,
        createdAt: job.created_at ?? null, startedAt: job.started_at ?? null, finishedAt: job.finished_at ?? null,
        error: job.status === "failed" ? friendlyError(job) : null,
        fileIds, inLibrary: job.status === "done" && fileIds.length > 0,
      };
    }));
    // Completed downloads already in the Library leave the queue on their own after a day.
    res.json({ jobs: jobs.filter(job => !(job.inLibrary && job.finishedAt && now - job.finishedAt > DONE_RETENTION_SECONDS)).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)) });
  }
  catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Mornye unavailable" }); }
});
musicRoutes.post("/mornye/downloads/:id/cancel", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const data = await mornyeRequest("/api/v1/downloads") as { jobs?: { id: string; status: string }[] };
  if (!(data.jobs ?? []).some(job => job.id === req.params.id && ["queued", "running", "paused"].includes(job.status))) return res.sendStatus(409);
  try { res.json(await mornyeRequest(`/api/v1/downloads/${encodeURIComponent(req.params.id)}/cancel`, "POST")); }
  catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Could not stop download" }); }
});
musicRoutes.delete("/mornye/downloads/finished", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  try {
    const data = await mornyeRequest("/api/v1/downloads") as { jobs?: { id: string; status: string }[] };
    const ids = Array.isArray(req.body?.ids) ? new Set((req.body.ids as unknown[]).filter((id): id is string => typeof id === "string")) : null;
    const finished = (data.jobs ?? []).filter(job => ["done", "failed", "cancelled"].includes(job.status) && (!ids || ids.has(job.id)));
    const insert = db.prepare("INSERT OR IGNORE INTO music_hidden_downloads (user_id, job_id) VALUES (?, ?)");
    const save = db.transaction(() => {
      for (const job of finished) insert.run(req.user.id, job.id);
      const visible = new Set((data.jobs ?? []).map(job => job.id));
      for (const row of db.prepare("SELECT job_id FROM music_hidden_downloads WHERE user_id = ?").all(req.user.id) as { job_id: string }[]) {
        if (!visible.has(row.job_id)) db.prepare("DELETE FROM music_hidden_downloads WHERE user_id = ? AND job_id = ?").run(req.user.id, row.job_id);
      }
    });
    save();
    res.json({ cleared: finished.length });
  } catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Mornye unavailable" }); }
});
musicRoutes.get("/library", async (req: any, res) => {
  const rows = db.prepare(`SELECT f.*, s.source_path FROM files f JOIN folders d ON d.id = f.folder_id
    LEFT JOIN music_synced_files s ON s.file_id = f.id
    WHERE f.user_id = ? AND f.selected = 1 AND d.user_id = ? AND d.name = 'Music' AND d.parent_id IS NULL AND (lower(f.name) LIKE '%.flac' OR lower(f.name) LIKE '%.m4a' OR lower(f.name) LIKE '%.mp3' OR lower(f.name) LIKE '%.opus')
    ORDER BY f.created_at DESC LIMIT 200`).all(req.user.id, req.user.id) as any[];
  const result = await Promise.all(rows.map(async row => {
    const lossless = /\.flac$/i.test(row.name);
    const info = lossless ? await readStreamInfo(getDiskPath(row)).catch(() => null) : null;
    const lossy = lossless ? null : await readLossyInfo(getDiskPath(row)).catch(() => null);
    const parts = row.source_path ? path.relative(path.resolve(config.dataDir, "music-downloads"), row.source_path).split(path.sep) : [];
    const artist = parts.length >= 2 ? parts[0] : row.name.replace(/\.(flac|m4a|mp3|opus)$/i, "").split(" - ").at(-1) ?? "Unknown artist";
    const album = parts.length >= 2 ? parts[1] : "Music";
    const stem = row.name.replace(/\.(flac|m4a|mp3|opus)$/i, "");
    const title = stem.endsWith(` - ${artist}`) ? stem.slice(0, -artist.length - 3) : stem;
    return { id: row.id, folderId: row.folder_id, name: row.name, title, artist, album, size: row.size, duration: info?.sampleRate ? info.totalSamples / info.sampleRate : lossy?.duration ?? row.duration, bitDepth: info?.bitDepth ?? null, sampleRate: info?.sampleRate ?? lossy?.sampleRate ?? null, codec: lossless ? "flac" : lossy?.codec ?? path.extname(row.name).slice(1), bitRate: lossy?.bitRate ?? null };
  }));
  res.json(result);
});
musicRoutes.get("/library/:id/cover", async (req: any, res) => {
  const row = db.prepare(`SELECT f.id FROM files f JOIN folders d ON d.id = f.folder_id WHERE f.id = ? AND f.user_id = ? AND d.user_id = ? AND d.name = 'Music' AND d.parent_id IS NULL`).get(req.params.id, req.user.id, req.user.id);
  if (!row) return res.sendStatus(404);
  const file = getOwnedFile(req.params.id, req.user.id);
  if (!file) return res.sendStatus(404);
  const picture = await readFlacPicture(getDiskPath(file)).catch(() => null);
  if (!picture) return res.sendStatus(404);
  res.setHeader("Content-Type", picture.mime);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.send(picture.data);
});
musicRoutes.delete("/library/:id", async (req: any, res) => {
  const row = db.prepare(`SELECT s.source_path FROM files f JOIN folders d ON d.id = f.folder_id LEFT JOIN music_synced_files s ON s.file_id = f.id
    WHERE f.id = ? AND f.user_id = ? AND d.user_id = ? AND d.name = 'Music' AND d.parent_id IS NULL`).get(req.params.id, req.user.id, req.user.id) as { source_path: string | null } | undefined;
  if (!row) return res.sendStatus(404);
  if (row.source_path) {
    const root = path.resolve(config.dataDir, "music-downloads");
    const source = path.resolve(row.source_path);
    if (source.startsWith(root + path.sep)) await fs.promises.rm(source, { force: true });
  }
  if (!deleteFile(req.params.id, req.user.id)) return res.sendStatus(404);
  res.sendStatus(204);
});
const mornyeLibrary = path.resolve(config.dataDir, "music-downloads");
const audioSuffix = /\.(flac|mp3|m4a|alac|wav|aiff|ogg|opus)$/i;
musicRoutes.get("/mornye/files", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const files: { path: string; size: number; modified: number }[] = [];
  async function walk(folder: string, depth: number) {
    if (depth > 5 || files.length >= 200) return;
    const entries = await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= 200) break;
      const absolute = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(absolute, depth + 1);
      else if (entry.isFile() && audioSuffix.test(entry.name)) {
        const stat = await fs.promises.stat(absolute);
        files.push({ path: path.relative(mornyeLibrary, absolute).replace(/\\/g, "/"), size: stat.size, modified: stat.mtimeMs });
      }
    }
  }
  await walk(mornyeLibrary, 0);
  res.json(files.sort((a, b) => b.modified - a.modified));
});
musicRoutes.get("/mornye/files/download", async (req: any, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  if (typeof req.query.path !== "string" || !audioSuffix.test(req.query.path)) return res.sendStatus(400);
  const target = path.resolve(mornyeLibrary, req.query.path);
  if (!target.startsWith(mornyeLibrary + path.sep)) return res.sendStatus(404);
  const actual = await fs.promises.realpath(target).catch(() => "");
  if (!actual.startsWith(mornyeLibrary + path.sep)) return res.sendStatus(404);
  res.download(actual);
});
musicRoutes.get("/search", async (req, res) => {
  const query = z.string().trim().min(1).max(300).safeParse(req.query.q);
  if (!query.success) return res.status(400).json({ error: "Invalid query" });
  const source = z.enum(["all", "deezer", "spotify", "tidal", "youtube", "archive"]).safeParse(req.query.source ?? "all");
  if (!source.success) return res.status(400).json({ error: "Invalid search source" });
  if (source.data === "archive") {
    try { res.json(await searchArchive(query.data)); }
    catch { res.status(502).json({ error: "Archive search unavailable" }); }
    return;
  }
  if (source.data === "all") return res.json(await searchCatalog(query.data));
  if (source.data === "deezer") return res.json(await searchCatalog(query.data, "deezer"));
  const ids = { spotify: "spotify", tidal: "tidal-web", youtube: "ytmusic-spotiflac" } as const;
  try {
    const data = await mornyeRequest("/api/search_provider", "POST", [query.data, 40, ids[source.data]], 30000) as { result?: { tracks?: { title?: string; name?: string; artists?: string | string[]; artist?: string; album?: string; album_name?: string; duration_ms?: number; isrc?: string; cover?: string; images?: string; external_url?: string; external_urls?: string }[] } };
    res.json((data.result?.tracks ?? []).filter(track => track.title || track.name).map(track => ({
      title: track.title ?? track.name, artists: Array.isArray(track.artists) ? track.artists : [track.artist || track.artists || "Unknown artist"],
      album: track.album_name ?? track.album ?? "Unknown album", albumArtist: track.artist || (Array.isArray(track.artists) ? track.artists[0] : track.artists) || "Unknown artist",
      durationMs: track.duration_ms, isrc: track.isrc, coverArtUrl: track.cover ?? track.images,
      sourceUrl: track.external_url ?? track.external_urls,
    })));
  } catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Search source unavailable" }); }
});
