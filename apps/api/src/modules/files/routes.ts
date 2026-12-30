import { getFolder } from "../folders/folderService.js";
import { Router } from "express";
import { z } from "zod";
import { copyFiles, deleteFile, getOwnedFile, listFiles, renameFile } from "./fileService.js";
import { moveFiles } from "../folders/folderService.js";
import { createZipTicket, prepareFolderZip } from "./zipController.js";

const renameSchema = z.object({ name: z.string().min(1).max(180) });
const bulkSchema = z.object({ ids: z.array(z.string()).min(1).max(500) });
const moveSchema = z.object({ ids: z.array(z.string()).min(1).max(500), folderId: z.string().nullable() });
export const fileRoutes = Router();

fileRoutes.get("/", (req: any, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : undefined;
  const folderParam = req.query.folderId;
  const folderId = folderParam === undefined ? undefined : folderParam === "root" ? null : String(folderParam);
  res.json(listFiles(req.user.id, q, folderId));
});

fileRoutes.get("/:id", (req: any, res) => {
  const file = getOwnedFile(req.params.id, req.user.id);
  if (!file) return res.status(404).json({ error: "File not found" });
  res.json(file);
});

fileRoutes.post("/bulk-delete", (req: any, res) => {
  const body = bulkSchema.parse(req.body);
  let deleted = 0;
  for (const id of body.ids) {
    if (deleteFile(id, req.user.id)) deleted += 1;
  }
  res.json({ deleted });
});

fileRoutes.post("/move", (req: any, res) => {
  const body = moveSchema.parse(req.body);
  try {
    res.json({ moved: moveFiles(body.ids, body.folderId, req.user.id) });
  } catch (e: any) {
    res.status(400).json({ error: e.message ?? "Move failed" });
  }
});

fileRoutes.post("/copy", (req: any, res) => {
  const body = moveSchema.parse(req.body);
  try {
    res.json({ copied: copyFiles(body.ids, body.folderId, req.user.id) });
  } catch (e: any) {
    res.status(e.status ?? 400).json({ error: e.message ?? "Copy failed" });
  }
});

fileRoutes.post("/zip-token", (req: any, res) => {
  if (req.body?.folderId !== undefined) {
    const { folderId, resumable } = z.object({ folderId: z.string().min(1).max(120), resumable: z.boolean().optional() }).parse(req.body);
    const folder = getFolder(folderId, req.user.id);
    if (!folder) return res.sendStatus(404);
    if (resumable) {
      try { return res.status(202).json({ zipToken: prepareFolderZip(folder, req.user.id) }); }
      catch (error) { return res.status(503).json({ error: (error as Error).message }); }
    }
    return res.json({ zipToken: createZipTicket({ folderId }, req.user.id) });
  }
  const body = bulkSchema.parse(req.body);
  res.json({ zipToken: createZipTicket(body.ids, req.user.id) });
});

fileRoutes.patch("/:id", (req: any, res) => {
  const body = renameSchema.parse(req.body);
  try {
    const file = renameFile(req.params.id, body.name, req.user.id);
    if (!file) return res.status(404).json({ error: "File not found" });
    res.json(file);
  } catch (error: any) {
    res.status(400).json({ error: error.message ?? "Invalid filename" });
  }
});

fileRoutes.delete("/:id", (req: any, res) => {
  if (!deleteFile(req.params.id, req.user.id)) return res.status(404).json({ error: "File not found" });
  res.sendStatus(204);
});
