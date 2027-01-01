import { pipeline as pipeResponse } from "node:stream";
import fs from "node:fs";
import mime from "mime-types";
import { getFile, resolveDiskPath } from "./fileService.js";
import { parseByteRange } from "../streaming/byteRange.js";
import { db } from "../../db/schema.js";

export function downloadFile(req: any, res: any) {
  const file = getFile(req.params.id);
  if (!file) return res.status(404).json({ error: "File not found" });
  if (req.user?.sub && file.user_id && file.user_id !== req.user.sub) return res.status(404).json({ error: "File not found" });
  const torrent = db.prepare("SELECT status FROM torrents WHERE id = ?").get(file.torrent_id) as { status: string } | undefined;
  if (torrent?.status !== "completed") {
    res.setHeader("Retry-After", "60");
    return res.status(425).json({ error: "This file is still downloading. Try again after the torrent completes." });
  }
  const diskPath = resolveDiskPath(file);
  if (!fs.existsSync(diskPath)) return res.status(425).json({ error: "File is not available yet" });
  const stat = fs.statSync(diskPath);
  const range = req.headers.range;
  res.setHeader("Content-Type", file.mime ?? mime.lookup(file.name) ?? "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(file.name)}"`);
  res.setHeader("Accept-Ranges", "bytes");
  // `no-transform` also tells reverse proxies/CDNs not to gzip the payload;
  // resume offsets must refer to the original on-disk bytes.
  res.setHeader("Cache-Control", "private, max-age=0, must-revalidate, no-transform");

  // A HEAD probe must be answered from the stat alone. Express routes HEAD to this
  // GET handler, and piping the stream would read the entire file off disk while
  // Node discards every byte -- on a 50 GB file that never returns in time, so
  // download managers give up on learning the size and fall back to a single
  // connection instead of splitting the transfer across parallel ones.
  if (req.method === "HEAD") {
    res.setHeader("Content-Length", stat.size);
    return res.end();
  }

  if (!range) {
    res.setHeader("Content-Length", stat.size);
    return pipeResponse(fs.createReadStream(diskPath, { highWaterMark: 64 * 1024 }), res, () => undefined);
  }

  const parsed = parseByteRange(range, stat.size);
  if (!parsed) {
    res.setHeader("Content-Range", `bytes */${stat.size}`);
    return res.sendStatus(416);
  }

  const { start, end } = parsed;
  res.status(206);
  res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
  res.setHeader("Content-Length", end - start + 1);
  return pipeResponse(fs.createReadStream(diskPath, { start, end, highWaterMark: 64 * 1024 }), res, () => undefined);
}
