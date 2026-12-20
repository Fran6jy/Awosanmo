import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../../config.js";
import { db } from "../../db/schema.js";
import { logger } from "../../logger.js";
import { ensureFolderPath } from "../folders/folderService.js";
import { torrentService, uploadsDirFor } from "../torrents/torrentService.js";
import { verifyFlac, verifyLossyAudio } from "./flac.js";

const sourceRoot = path.resolve(config.dataDir, "music-downloads");
let scanning = false;
// Remember files that failed verification so a bad file is not fully decoded again every scan.
const rejected = new Map<string, number>();

function safeName(name: string) {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").slice(0, 180) || "music.flac";
}

async function scanFolder(folder: string, userId: string, depth = 0): Promise<void> {
  if (depth > 6) return;
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const source = path.join(folder, entry.name);
    if (entry.isDirectory()) { await scanFolder(source, userId, depth + 1); continue; }
    if (!entry.isFile() || !/\.(flac|m4a|mp3|opus)$/i.test(entry.name)) continue;
    const actual = await fs.realpath(source).catch(() => "");
    if (!actual.startsWith(sourceRoot + path.sep)) continue;
    const stat = await fs.stat(actual);
    if (!stat.size || Date.now() - stat.mtimeMs < 10_000) continue;
    const prior = db.prepare("SELECT file_id FROM music_synced_files WHERE source_path = ?").get(source) as { file_id: string } | undefined;
    if (prior) continue;
    if (rejected.get(source) === stat.mtimeMs) continue;
    try { if (/\.flac$/i.test(entry.name)) await verifyFlac(actual, undefined, { allowMissingMd5: true }); else await verifyLossyAudio(actual); }
    catch (error) { rejected.set(source, stat.mtimeMs); logger.warn({ error: error instanceof Error ? error.message : String(error), source }, "Skipping unverified Mornye audio"); continue; }
    const uploadDir = uploadsDirFor(userId);
    await fs.mkdir(uploadDir, { recursive: true });
    const basename = safeName(entry.name);
    const extension = path.extname(basename);
    const stem = path.basename(basename, extension);
    let target = path.join(uploadDir, basename);
    for (let n = 1; await fs.stat(target).then(() => true, () => false); n++) target = path.join(uploadDir, `${stem} (${n})${extension}`);
    try { await fs.link(actual, target); }
    catch (error: any) { if (error?.code !== "EXDEV") throw error; await fs.copyFile(actual, target); }
    try {
      db.transaction(() => {
        const folder = ensureFolderPath(["Music"], null, userId);
        const record = torrentService.registerUpload({ relativeName: path.basename(target), displayName: basename, size: stat.size, folderId: folder?.id }, userId);
        db.prepare("INSERT INTO music_synced_files (source_path, source_size, source_mtime, file_id) VALUES (?, ?, ?, ?)").run(source, stat.size, stat.mtimeMs, record.id);
      })();
      logger.info({ source, target }, "Mornye audio added to Files/Music");
    } catch (error) { await fs.rm(target, { force: true }); throw error; }
  }
}

export async function syncMornyeFiles() {
  if (scanning) return;
  scanning = true;
  try {
    const admin = db.prepare("SELECT id FROM users WHERE email = ? AND role = 'admin'").get(config.adminEmail) as { id: string } | undefined;
    if (admin) await scanFolder(sourceRoot, admin.id);
  } catch (error) { logger.error({ error }, "Mornye file sync failed"); }
  finally { scanning = false; }
}

export function startMusicFileSync() {
  void syncMornyeFiles();
  const timer = setInterval(() => { void syncMornyeFiles(); }, 20_000);
  timer.unref();
}
