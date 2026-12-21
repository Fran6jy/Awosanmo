import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../../config.js";
import { verifyFlac, verifyLossyAudio, readLossyInfo } from "./flac.js";

type FileEntry = { name: string; source?: string; title?: string; artist?: string; album?: string; size: string; length?: string; private?: boolean };
type ArchiveItem = { files: FileEntry[]; metadata: { creator?: string; mediatype?: string; licenseurl?: string; collection?: string[] | string; "access-restricted-item"?: string } };
const musopen = "MusopenCollectionAsFlac";
const albums = [musopen, "all-things-bright-beautiful", "2-chainz-free-base"];
const cache = new Map<string, { until: number; tracks: ReturnType<typeof archiveTracks> }>();
const limit = 256 * 1024 * 1024;

export function archiveTracks(id: string, item: ArchiveItem) {
  const meta = item.metadata;
  if (!meta || meta["access-restricted-item"]) return [];
  const collections = [meta.collection ?? []].flat();
  const publicAudio = meta.mediatype === "audio" && collections.some(c => ["hiphopmixtapes", "opensource_audio"].includes(c));
  if (!(publicAudio || collections.includes("etree") ||
      /^https?:\/\/creativecommons\.org\/(publicdomain|licenses)\//i.test(meta.licenseurl ?? ""))) return [];
  return item.files.filter(f => !f.private && (/\.flac$/i.test(f.name) || (f.source === "original" && /\.(mp3|m4a)$/i.test(f.name))) && Number(f.size) > 0 &&
    Number(f.size) <= limit && !f.name.split("/").some(s => !s || s === "." || s === "..")).map(f => {
    const artist = String(meta.creator || f.artist || "Internet Archive");
    const extension = path.extname(f.name).toLowerCase();
    return { extension, title: String(f.title || path.parse(f.name).name), artists: [artist], albumArtist: artist,
      album: String(f.album || id), durationMs: Number(f.length) * 1000 || undefined, size: Number(f.size),
      sourceUrl: "https://archive.org/download/" + id + "/" + f.name.split("/").map(encodeURIComponent).join("/") };
  });
}

async function catalog(id: string) {
  const hit = cache.get(id);
  if (hit && hit.until > Date.now()) return hit.tracks;
  const response = await fetch("https://archive.org/metadata/" + id, { signal: AbortSignal.timeout(30000), redirect: "error" });
  if (!response.ok) throw new Error("Archive metadata unavailable");
  const tracks = archiveTracks(id, await response.json() as ArchiveItem);
  if (cache.size >= 12) cache.delete(cache.keys().next().value!);
  cache.set(id, { tracks, until: Date.now() + 3600000 });
  return tracks;
}

export async function searchArchive(query: string) {
  const link = /^https:\/\/archive\.org\/details\/([\w-][\w.-]{0,150})(?:[/?#]|$)/.exec(query);
  if (link) return catalog(link[1]);
  const results = await Promise.allSettled(albums.map(catalog));
  const tracks = results.flatMap(r => r.status === "fulfilled" ? r.value : []);
  if (!tracks.length) throw new Error("Archive unavailable");
  const terms = query.toLowerCase().split(/\s+/);
  return tracks.filter(t => terms.every(s => [t.title, t.albumArtist, t.album].join(" ").toLowerCase().includes(s))).slice(0, 100);
}

const clean = (name: string) => name.replace(/[^\p{L}\p{N} ()_-]/gu, "_").trim().slice(0, 75) || "Unknown";
const active = new Set<string>();

export async function downloadArchive(url: string) {
  const id = /^https:\/\/archive\.org\/download\/([\w-][\w.-]{0,150})\//.exec(url)?.[1];
  if (!id) throw new Error("Invalid Archive link");
  const track = (await catalog(id)).find(t => t.sourceUrl === url);
  if (!track) throw new Error("Select a downloadable recording from Archive search");
  const folder = path.join(config.dataDir, "music-downloads", clean(track.albumArtist), clean(track.album));
  const dest = path.join(folder, clean(track.title) + track.extension);
  if (active.has(dest) || active.size >= 2) throw new Error("Download already in progress. Try again shortly.");
  active.add(dest);
  const temp = path.join(folder, randomUUID() + ".part");
  try {
    await fs.mkdir(folder, { recursive: true });
    if (await fs.stat(dest).catch(() => null)) throw new Error("Track already downloaded");
    const signal = AbortSignal.timeout(120000);
    let target = new URL(url);
    for (let i = 0; i < 5; i++) {
      if (target.protocol !== "https:" || target.port || !/(^|\.)archive\.org$/.test(target.hostname)) throw new Error("Unexpected Archive redirect");
      const res = await fetch(target, { signal, redirect: "manual" });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        target = new URL(location, target);
        continue;
      }
      if (!res.ok || !res.body) throw new Error("Archive returned HTTP " + res.status);
      const file = await fs.open(temp, "wx");
      let size = 0;
      try {
        for await (const chunk of res.body) {
          size += chunk.length;
          if (size > track.size) throw new Error("Unexpected Archive file size");
          await file.writeFile(chunk);
        }
      } finally { await file.close(); }
      if (size !== track.size) throw new Error("Incomplete Archive download");
      if (track.extension === ".flac") {
        await verifyFlac(temp, undefined, { allowMissingMd5: true });
      } else {
        await verifyLossyAudio(temp);
        const info = await readLossyInfo(temp);
        if (track.durationMs && Math.abs(info.duration * 1000 - track.durationMs) > 2000)
          throw new Error("Audio duration differs from the catalog");
      }
      await fs.rename(temp, dest);
      return { title: track.title, size };
    }
    throw new Error("Too many Archive redirects");
  } finally {
    active.delete(dest);
    await fs.rm(temp, { force: true });
  }
}
