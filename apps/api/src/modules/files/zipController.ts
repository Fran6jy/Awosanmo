import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import path from "node:path";
import { db } from "../../db/schema.js";
import { getFolder, listFolders, type Folder } from "../folders/folderService.js";
import { createRequire } from "node:module";
import type { Request, Response } from "express";
import { getOwnedFile, resolveDiskPath } from "./fileService.js";

// archiver is CommonJS; load it via createRequire so Node's ESM loader doesn't
// choke on the missing default export.
const require = createRequire(import.meta.url);
const archiver = require("archiver") as (format: string, options?: any) => any;

type Ticket = { selection: string[] | { folderId: string }; userId: string; expires: number; prepared?: Prepared };

// Short-lived tickets let the browser download a zip by plain navigation (no
// Authorization header), the same pattern used for stream/download tokens.
const tickets = new Map<string, Ticket>();
const TTL_MS = 5 * 60 * 1000;
const RESUME_TTL_MS = 24 * 60 * 60 * 1000;
type Prepared = { file: string; name: string; state: "pending" | "ready" | "failed" };
let preparationQueue = Promise.resolve();

function removeTicket(token: string, ticket: Ticket) {
  tickets.delete(token);
  if (ticket.prepared) void fs.promises.rm(path.dirname(ticket.prepared.file), { recursive: true, force: true }).catch(() => {});
}

export function prepareFolderZip(folder: Folder, userId: string) {
  let pending = 0;
  for (const [token, ticket] of tickets) {
    if (ticket.prepared?.state !== "pending") continue;
    if (ticket.userId === userId && !Array.isArray(ticket.selection) && ticket.selection.folderId === folder.id) return token;
    pending++;
  }
  if (pending >= 8) throw new Error("Eight ZIPs are waiting. Try again when one finishes.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awosanmo-zip-"));
  const token = createZipTicket({ folderId: folder.id }, userId);
  const ticket = tickets.get(token)!;
  const prepared: Prepared = { file: path.join(dir, "archive.zip"), name: safeName(folder.name) + ".zip", state: "pending" };
  ticket.prepared = prepared;
  ticket.expires = Date.now() + RESUME_TTL_MS;
  preparationQueue = preparationQueue.then(async () => {
    const { bavail, bsize } = await fs.promises.statfs(dir);
    const budget = Math.min(20 * 1024 ** 3, Math.max(0, bavail * bsize - 512 * 1024 ** 2));
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > budget) return callback(new Error("ZIP cache space exceeded"));
        callback(null, chunk);
      },
    });
    const archive = archiver("zip", { store: true });
    archive.on("warning", (error: Error) => archive.destroy(error));
    const writing = pipeline(archive, limit, fs.createWriteStream(prepared.file, { flags: "wx", mode: 0o600 }));
    try {
      appendEntries(archive, ticket.selection, userId, folder);
      await Promise.all([writing, archive.finalize()]);
    } catch (error) {
      archive.destroy();
      await writing.catch(() => {});
      throw error;
    }
    prepared.state = "ready";
    ticket.expires = Date.now() + RESUME_TTL_MS;
  }).catch(async () => {
    prepared.state = "failed";
    ticket.expires = Date.now() + TTL_MS;
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  return token;
}

export function createZipTicket(selection: Ticket["selection"], userId: string): string {
  const token = crypto.randomBytes(24).toString("hex");
  tickets.set(token, { selection, userId, expires: Date.now() + TTL_MS });
  return token;
}

function takeTicket(token: string): Ticket | null {
  const ticket = tickets.get(token);
  if (!ticket) return null;
  if (Date.now() > ticket.expires) {
    removeTicket(token, ticket);
    return null;
  }
  return ticket;
}

// Periodically drop expired tickets so the map can't grow unbounded.
setInterval(() => {
  const now = Date.now();
  for (const [token, ticket] of tickets) if (now > ticket.expires && ticket.prepared?.state !== "pending") removeTicket(token, ticket);
}, TTL_MS).unref();

export function zipDownload(req: Request, res: Response) {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const ticket = takeTicket(token);
  if (!ticket) return res.status(401).json({ error: "Invalid or expired zip token" });
  res.setHeader("Cache-Control", "private, no-store");
  if (ticket.prepared) {
    const { file, name, state } = ticket.prepared;
    if (state === "failed") return res.status(507).json({ error: "ZIP preparation failed. Check server storage and folder size." });
    if (state === "pending") return res.set("Retry-After", "2").sendStatus(202);
    if (req.query.status === "1") return res.sendStatus(204);
    return res.download(file, name, { cacheControl: false, acceptRanges: true });
  }
  const { selection, userId } = ticket;
  const folder = Array.isArray(selection) ? undefined : getFolder(selection.folderId, userId);
  if (!Array.isArray(selection) && !folder) return res.sendStatus(404);

  res.setHeader("Content-Type", "application/zip");
  res.attachment(folder ? safeName(folder.name) + ".zip" : `awosanmo-${Date.now()}.zip`);

  const archive = archiver("zip", { zlib: { level: 3 } });
  archive.on("error", () => {
    if (!res.headersSent) res.status(500);
    res.end();
  });
  archive.pipe(res);

  res.on("close", () => { if (!res.writableFinished) archive.abort(); });
  appendEntries(archive, selection, userId, folder);
  void archive.finalize().catch(() => res.destroy());
}

function appendEntries(archive: ReturnType<typeof archiver>, selection: Ticket["selection"], userId: string, folder?: Folder) {
  if (folder) {
    const filesInFolder = db.prepare("SELECT * FROM files WHERE user_id = ? AND selected = 1 AND folder_id = ?");
    const pending = [{ folder, prefix: safeName(folder.name) + "/" }];
    const visited = new Set<string>();
    while (pending.length) {
      const { folder: current, prefix } = pending.pop()!;
      if (visited.has(current.id)) continue;
      visited.add(current.id);
      archive.append(Buffer.alloc(0), { name: prefix, type: "directory" });
      const seen = new Set<string>();
      for (const child of listFolders(current.id, userId)) {
        pending.push({ folder: child, prefix: prefix + uniqueName(child.name, seen) + "/" });
      }
      for (const file of filesInFolder.all(userId, current.id) as { name: string }[]) {
        const disk = resolveDiskPath(file);
        if (fs.existsSync(disk)) archive.file(disk, { name: prefix + uniqueName(file.name, seen) });
      }
    }
  } else if (Array.isArray(selection)) {
    const seen = new Set<string>();
    for (const id of selection) {
      const file = getOwnedFile(id, userId);
      if (!file) continue;
      const disk = resolveDiskPath(file);
      if (fs.existsSync(disk)) archive.file(disk, { name: uniqueName(file.name, seen) });
    }
  }
}

function safeName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  return clean || "_";
}

function uniqueName(name: string, seen: Set<string>): string {
  const clean = safeName(name);
  const ext = path.extname(clean);
  const stem = ext ? clean.slice(0, -ext.length) : clean;
  let entry = clean;
  for (let n = 1; seen.has(entry.toLowerCase()); n++) entry = stem + " (" + n + ")" + ext;
  seen.add(entry.toLowerCase());
  return entry;
}
