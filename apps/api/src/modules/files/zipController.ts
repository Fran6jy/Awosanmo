import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db } from "../../db/schema.js";
import { getFolder, listFolders } from "../folders/folderService.js";
import { createRequire } from "node:module";
import type { Request, Response } from "express";
import { getOwnedFile, resolveDiskPath } from "./fileService.js";

// archiver is CommonJS; load it via createRequire so Node's ESM loader doesn't
// choke on the missing default export.
const require = createRequire(import.meta.url);
const archiver = require("archiver") as (format: string, options?: any) => any;

type Ticket = { selection: string[] | { folderId: string }; userId: string; expires: number };

// Short-lived tickets let the browser download a zip by plain navigation (no
// Authorization header), the same pattern used for stream/download tokens.
const tickets = new Map<string, Ticket>();
const TTL_MS = 5 * 60 * 1000;

export function createZipTicket(selection: Ticket["selection"], userId: string): string {
  const token = crypto.randomBytes(24).toString("hex");
  tickets.set(token, { selection, userId, expires: Date.now() + TTL_MS });
  return token;
}

function takeTicket(token: string): Ticket | null {
  const ticket = tickets.get(token);
  if (!ticket) return null;
  if (Date.now() > ticket.expires) {
    tickets.delete(token);
    return null;
  }
  return ticket;
}

// Periodically drop expired tickets so the map can't grow unbounded.
setInterval(() => {
  const now = Date.now();
  for (const [token, ticket] of tickets) if (now > ticket.expires) tickets.delete(token);
}, TTL_MS).unref();

export function zipDownload(req: Request, res: Response) {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const ticket = takeTicket(token);
  if (!ticket) return res.status(401).json({ error: "Invalid or expired zip token" });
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
  void archive.finalize().catch(() => res.destroy());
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
