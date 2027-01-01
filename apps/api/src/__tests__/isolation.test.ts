import { createServer, get } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, migrate } from "../db/schema.js";
import { register } from "../modules/auth/auth.js";
import { downloadFile } from "../modules/files/downloadController.js";
import { getOwnedFile, listFiles, deleteFile, renameFile } from "../modules/files/fileService.js";
import { copyFolder, createFolder, ensureFolderPath, getFolder, listFolders, moveFiles, moveFolders } from "../modules/folders/folderService.js";
import { config } from "../config.js";
import { getUserStorageStats, releaseQuota, reserveQuota, withQuotaAllocation } from "../modules/storage/storageService.js";
import { torrentService } from "../modules/torrents/torrentService.js";

function clearDb() {
  for (const t of ["refresh_tokens", "wishlist", "folders", "files", "torrents", "users"]) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
}

/** Insert a torrent + one file owned by a user; returns the file id. */
function seedFile(userId: string, name: string): string {
  const torrentId = crypto.randomUUID();
  db.prepare("INSERT INTO torrents (id, user_id, name, magnet_uri, status) VALUES (?, ?, ?, ?, ?)")
    .run(torrentId, userId, name, "local://test", "completed");
  const fileId = crypto.randomUUID();
  db.prepare("INSERT INTO files (id, torrent_id, user_id, name, path, size, media_kind, streamable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(fileId, torrentId, userId, name, name, 100, "file", 0);
  return fileId;
}

let alice: string;
let bob: string;

beforeAll(() => migrate());
beforeEach(async () => {
  clearDb();
  await register("alice@x.com", "password123");
  await register("bob@x.com", "password123");
  alice = (db.prepare("SELECT id FROM users WHERE email = ?").get("alice@x.com") as any).id;
  bob = (db.prepare("SELECT id FROM users WHERE email = ?").get("bob@x.com") as any).id;
});

describe("file isolation", () => {
  it("closes the disk stream when a ranged download disconnects", async () => {
    const id = seedFile(alice, "interrupted-download.bin");
    const { torrent_id } = getOwnedFile(id, alice);
    const dir = path.join(config.dataDir, "downloads", torrent_id);
    const file = path.join(dir, "interrupted-download.bin");
    fs.mkdirSync(dir, { recursive: true });
    fs.closeSync(fs.openSync(file, "w"));
    fs.truncateSync(file, 32 * 1024 ** 2);
    const createReadStream = fs.createReadStream;
    let sourceClosed: Promise<unknown> | undefined;
    const spy = vi.spyOn(fs, "createReadStream").mockImplementation((...args) => {
      const source = createReadStream(...args);
      if (args[0] === path.resolve(file)) sourceClosed = new Promise<void>(resolve => source.once("close", () => resolve()));
      return source;
    });
    const server = createServer((req, res) => {
      const response = Object.assign(res, { status(code: number) { res.statusCode = code; return response; } });
      downloadFile(Object.assign(req, { params: { id } }), response);
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve, reject) => {
        get({ hostname: "127.0.0.1", port, headers: { Range: "bytes=0-" } }, response => {
          response.once("data", () => {
            response.destroy();
            if (response.statusCode === 206) resolve();
            else reject(new Error("Expected a partial response"));
          });
        }).on("error", reject);
      });
      expect(sourceClosed).toBeDefined();
      await sourceClosed;
    } finally {
      spy.mockRestore();
      server.closeAllConnections();
      server.close();
      fs.rmSync(file, { force: true });
    }
  });

  it("moves folders atomically and keeps their children attached", () => {
    const first = createFolder("First", null, alice);
    const second = createFolder("Second", null, alice);
    const child = createFolder("Child", second.id, alice);
    const target = createFolder("Target", null, alice);
    const otherUser = createFolder("Other", null, bob);
    expect(() => moveFolders([first.id, second.id], child.id, alice)).toThrow();
    expect(getFolder(first.id, alice)?.parent_id).toBeNull();
    expect(() => moveFolders([first.id, otherUser.id], target.id, alice)).toThrow();
    expect(getFolder(first.id, alice)?.parent_id).toBeNull();
    expect(moveFolders([first.id, second.id], target.id, alice)).toBe(2);
    expect(listFolders(target.id, alice).map(folder => folder.id)).toEqual([first.id, second.id]);
    expect(getFolder(child.id, alice)?.parent_id).toBe(second.id);
  });

  it("only lists a user's own files", () => {
    seedFile(alice, "alice-movie.mkv");
    seedFile(bob, "bob-doc.pdf");
    const aliceFiles = listFiles(alice) as any[];
    const bobFiles = listFiles(bob) as any[];
    expect(aliceFiles).toHaveLength(1);
    expect(aliceFiles[0].name).toBe("alice-movie.mkv");
    expect(bobFiles).toHaveLength(1);
    expect(bobFiles[0].name).toBe("bob-doc.pdf");
  });

  it("does not let one user fetch another's file", () => {
    const aliceFile = seedFile(alice, "secret.mkv");
    expect(getOwnedFile(aliceFile, alice)).toBeTruthy();
    expect(getOwnedFile(aliceFile, bob)).toBeUndefined();
  });

  it("does not let one user delete another's file", () => {
    const aliceFile = seedFile(alice, "keep.mkv");
    expect(deleteFile(aliceFile, bob)).toBe(false);
    expect(getOwnedFile(aliceFile, alice)).toBeTruthy();
    expect(deleteFile(aliceFile, alice)).toBe(true);
  });

  it("scopes search results to the owner", () => {
    seedFile(alice, "shared-name.mkv");
    seedFile(bob, "shared-name.mkv");
    expect((listFiles(alice, "shared") as any[])).toHaveLength(1);
    expect((listFiles(bob, "shared") as any[])).toHaveLength(1);
  });

  it("does not overwrite an existing file during rename", () => {
    const fileId = seedFile(alice, "first.txt");
    const file = getOwnedFile(fileId, alice);
    const dir = path.join(config.dataDir, "downloads", file.torrent_id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "first.txt"), "first");
    fs.writeFileSync(path.join(dir, "second.txt"), "second");
    expect(() => renameFile(fileId, "second.txt", alice)).toThrow(/already exists/i);
    expect(fs.readFileSync(path.join(dir, "first.txt"), "utf8")).toBe("first");
    expect(fs.readFileSync(path.join(dir, "second.txt"), "utf8")).toBe("second");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("quota reservations", () => {
  it("prevents competing uploads from claiming the same capacity", () => {
    db.prepare("UPDATE users SET quota_bytes = 150 WHERE id = ?").run(alice);
    reserveQuota(alice, "upload-a", 100);
    expect(() => reserveQuota(alice, "upload-b", 60)).toThrow(/quota exceeded/i);
    expect(() => withQuotaAllocation(alice, 60, () => undefined)).toThrow(/quota exceeded/i);
    releaseQuota("upload-a", alice);
    expect(() => reserveQuota(alice, "upload-b", 60)).not.toThrow();
  });
});

describe("torrent file selection", () => {
  function seedPendingTorrent() {
    const torrentId = crypto.randomUUID();
    db.prepare("INSERT INTO torrents (id, user_id, name, magnet_uri, status, size) VALUES (?, ?, ?, ?, ?, ?)")
      .run(torrentId, alice, "Season pack", "magnet:?xt=urn:btih:test", "awaiting_selection", 300);
    const insert = db.prepare("INSERT INTO files (id, torrent_id, user_id, name, path, size, media_kind, streamable, selected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)");
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    insert.run(first, torrentId, alice, "episode-1.mkv", "episode-1.mkv", 100, "video", 1);
    insert.run(second, torrentId, alice, "episode-2.mkv", "episode-2.mkv", 200, "video", 1);
    return { torrentId, first, second };
  }

  it("commits only the chosen files to storage usage", () => {
    const { torrentId, first, second } = seedPendingTorrent();
    expect(getUserStorageStats(alice).used).toBe(0);
    expect(torrentService.selectFiles(torrentId, alice, [second])).toMatchObject({ selectedFiles: 1, selectedBytes: 200 });
    expect(getUserStorageStats(alice).used).toBe(200);
    expect(db.prepare("SELECT selected FROM files WHERE id = ?").get(first)).toMatchObject({ selected: 0 });
    expect(db.prepare("SELECT selected FROM files WHERE id = ?").get(second)).toMatchObject({ selected: 1 });
    expect(db.prepare("SELECT status, size FROM torrents WHERE id = ?").get(torrentId)).toMatchObject({ status: "downloading", size: 200 });
    expect(torrentService.selectFiles(torrentId, alice, [second])).toMatchObject({ selectedFiles: 1, selectedBytes: 200 });
    expect(getUserStorageStats(alice).used).toBe(200);
  });

  it("rejects a selection that exceeds quota without starting", () => {
    const { torrentId, second } = seedPendingTorrent();
    db.prepare("UPDATE users SET quota_bytes = 150 WHERE id = ?").run(alice);
    expect(() => torrentService.selectFiles(torrentId, alice, [second])).toThrow(/quota exceeded/i);
    expect(db.prepare("SELECT status FROM torrents WHERE id = ?").get(torrentId)).toMatchObject({ status: "awaiting_selection" });
    expect(getUserStorageStats(alice).used).toBe(0);
  });

  it("rejects files owned by another torrent", () => {
    const { torrentId } = seedPendingTorrent();
    const foreign = seedFile(bob, "private.mkv");
    expect(() => torrentService.selectFiles(torrentId, alice, [foreign])).toThrow(/do not belong/i);
  });
});

describe("folder isolation", () => {
  it("copies a nested folder tree and its files", () => {
    const source = createFolder("Projects", null, alice);
    const child = createFolder("Drafts", source.id, alice);
    const fileId = seedFile(alice, "notes.txt");
    const file = getOwnedFile(fileId, alice);
    const dir = path.join(config.dataDir, "downloads", file.torrent_id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file.name), "notes");
    moveFiles([fileId], child.id, alice);

    const copied = copyFolder(source.id, null, alice)!;
    const copiedChild = listFolders(copied.id, alice)[0]!;
    const copiedFiles = listFiles(alice, undefined, copiedChild.id) as any[];

    expect(copied.name).toBe("Projects copy");
    expect(copiedChild.name).toBe("Drafts");
    expect(copiedFiles).toHaveLength(1);
    expect(copiedFiles[0].name).toBe("notes.txt");
    expect(fs.readFileSync(path.join(config.dataDir, "downloads", copiedFiles[0].torrent_id, copiedFiles[0].path), "utf8")).toBe("notes");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("creates and reuses a nested upload folder path", () => {
    const leaf = ensureFolderPath(["Photos", "Holiday"], null, alice)!;
    const reused = ensureFolderPath(["Photos", "Holiday"], null, alice)!;
    expect(reused.id).toBe(leaf.id);
    expect(listFolders(null, alice).map((folder) => folder.name)).toEqual(["Photos"]);
    expect(listFolders(leaf.parent_id, alice).map((folder) => folder.name)).toEqual(["Holiday"]);
  });

  it("rejects another user's folder as an upload parent", () => {
    const privateFolder = createFolder("Private", null, alice);
    expect(() => ensureFolderPath(["Nested"], privateFolder.id, bob)).toThrow(/parent folder not found/i);
  });

  it("only lists a user's own folders", () => {
    createFolder("Movies", null, alice);
    createFolder("Books", null, bob);
    expect(listFolders(null, alice).map((f) => f.name)).toEqual(["Movies"]);
    expect(listFolders(null, bob).map((f) => f.name)).toEqual(["Books"]);
  });

  it("hides another user's folder by id", () => {
    const folder = createFolder("Private", null, alice);
    expect(getFolder(folder.id, alice)).toBeTruthy();
    expect(getFolder(folder.id, bob)).toBeUndefined();
  });

  it("won't move files into a folder you don't own", () => {
    const aliceFolder = createFolder("AliceFolder", null, alice);
    const bobFile = seedFile(bob, "bob.mkv");
    // Bob cannot target Alice's folder.
    expect(() => moveFiles([bobFile], aliceFolder.id, bob)).toThrow();
  });

  it("won't move another user's file even into your own folder", () => {
    const bobFolder = createFolder("BobFolder", null, bob);
    const aliceFile = seedFile(alice, "alice.mkv");
    // Bob owns the folder but not the file → nothing moves.
    expect(moveFiles([aliceFile], bobFolder.id, bob)).toBe(0);
  });
});
