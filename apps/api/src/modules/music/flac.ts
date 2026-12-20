import { open, rename, rm, mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TrackMetadata } from "./types.js";
const execFileAsync = promisify(execFile);
export async function readLossyInfo(file: string) {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,sample_rate,bit_rate:format=duration,bit_rate", "-of", "json", file], { timeout: 30000, maxBuffer: 65536 });
  const data = JSON.parse(stdout) as { streams?: { codec_name?: string; sample_rate?: string; bit_rate?: string }[]; format?: { duration?: string; bit_rate?: string } };
  const stream = data.streams?.find(item => ["aac", "mp3", "opus"].includes(item.codec_name ?? ""));
  if (!stream) throw new Error("Unsupported or invalid lossy audio");
  const duration = Number(data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Invalid audio duration");
  const bitRate = Number(stream.bit_rate || data.format?.bit_rate);
  return { codec: stream.codec_name!, duration, bitRate: Number.isFinite(bitRate) && bitRate > 0 ? bitRate : null, sampleRate: Number(stream.sample_rate) || null };
}
export async function verifyLossyAudio(file: string) {
  const info = await readLossyInfo(file);
  await run("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"]);
  return info;
}

export async function readStreamInfo(file: string) {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(42);
    if ((await handle.read(header, 0, 42, 0)).bytesRead !== 42 || header.toString("ascii", 0, 4) !== "fLaC" || (header[4] & 0x7f) !== 0 || header.readUIntBE(5, 3) !== 34) throw new Error("Invalid FLAC STREAMINFO");
    const packed = header.readBigUInt64BE(18);
    return { sampleRate: Number((packed >> 44n) & 0xfffffn), channels: Number((packed >> 41n) & 7n) + 1, bitDepth: Number((packed >> 36n) & 31n) + 1, totalSamples: Number(packed & 0xfffffffffn), audioMd5: header.subarray(26, 42).toString("hex") };
  } finally { await handle.close(); }
}
export async function readFlacPicture(file: string): Promise<{ mime: string; data: Buffer } | null> {
  const handle = await open(file, "r");
  try {
    const magic = Buffer.alloc(4);
    if ((await handle.read(magic, 0, 4, 0)).bytesRead !== 4 || magic.toString("ascii") !== "fLaC") return null;
    let offset = 4;
    for (let blocks = 0; blocks < 64; blocks++) {
      const header = Buffer.alloc(4);
      if ((await handle.read(header, 0, 4, offset)).bytesRead !== 4) return null;
      const last = Boolean(header[0] & 0x80);
      const type = header[0] & 0x7f;
      const length = header.readUIntBE(1, 3);
      offset += 4;
      if (type === 6 && length <= 12 * 1024 * 1024) {
        const block = Buffer.alloc(length);
        if ((await handle.read(block, 0, length, offset)).bytesRead !== length || length < 32) return null;
        let pos = 4;
        const mimeLength = block.readUInt32BE(pos); pos += 4;
        if (mimeLength > 80 || pos + mimeLength + 4 > length) return null;
        const mime = block.toString("ascii", pos, pos + mimeLength); pos += mimeLength;
        const descriptionLength = block.readUInt32BE(pos); pos += 4 + descriptionLength;
        if (pos + 20 > length) return null;
        pos += 16;
        const dataLength = block.readUInt32BE(pos); pos += 4;
        if (!["image/jpeg", "image/png"].includes(mime) || dataLength > 10 * 1024 * 1024 || pos + dataLength > length) return null;
        return { mime, data: block.subarray(pos, pos + dataLength) };
      }
      offset += length;
      if (last) break;
    }
    return null;
  } finally { await handle.close(); }
}
function run(binary: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", chunk => { error = (error + chunk).slice(-2000); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(`${binary} exited ${code}: ${error}`)));
  });
}
export async function verifyFlac(file: string, expected?: { bitDepth: number; sampleRate: number }, options: { allowMissingMd5?: boolean } = {}) {
  const info = await readStreamInfo(file);
  if (expected && (info.bitDepth !== expected.bitDepth || info.sampleRate !== expected.sampleRate)) throw new Error("FLAC quality differs from manifest");
  if (!options.allowMissingMd5 && /^0+$/.test(info.audioMd5)) throw new Error("FLAC has no audio MD5");
  // libFLAC decodes the whole stream, checking every frame CRC and, when present, the STREAMINFO MD5.
  // Some providers ship FLACs with an unset MD5; a clean full decode is still the strongest check available.
  await run("flac", ["--test", "--silent", file]);
  return info;
}
export function safeMusicPath(root: string, template: string, track: TrackMetadata): string {
  const clean = (value: string) => value.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").slice(0, 120) || "Unknown";
  const values: Record<string, string> = { AlbumArtist: track.albumArtist, Album: track.album, Artist: track.artists.join(", "), Title: track.title, Year: track.releaseDate?.slice(0, 4) ?? "Unknown", TrackNumber: String(track.trackNumber ?? 0) };
  const relative = template.replace(/\{(AlbumArtist|Album|Artist|Title|Year|TrackNumber)(?::(\d+)d)?\}/g, (_, key: string, width?: string) => clean(width ? values[key].padStart(Number(width), "0") : values[key]));
  const rawParts = relative.split(/[\\/]/);
  if (rawParts.some(part => part === ".." || part === "." || !part)) throw new Error("Invalid path template");
  const parts = rawParts.map(clean);
  const destination = path.resolve(root, ...parts);
  if (!destination.startsWith(path.resolve(root) + path.sep)) throw new Error("Path escapes destination");
  return destination;
}
export async function tagVerifiedFlac(source: string, destination: string, track: TrackMetadata, expected: { bitDepth: number; sampleRate: number }, coverFile?: string) {
  await verifyFlac(source, expected);
  await mkdir(path.dirname(destination), { recursive: true });
  const temp = `${destination}.${process.pid}.partial`;
  await copyFile(source, temp);
  try {
    const tags: Record<string, string | undefined> = { TITLE: track.title, ARTIST: track.artists.join("; "), ALBUM: track.album, ALBUMARTIST: track.albumArtist, DATE: track.releaseDate, TRACKNUMBER: track.trackNumber?.toString(), DISCNUMBER: track.discNumber?.toString(), ISRC: track.isrc };
    const args = ["--remove-all-tags", ...Object.entries(tags).filter((entry): entry is [string, string] => entry[1] !== undefined).map(([k, v]) => `--set-tag=${k}=${v}`)];
    if (coverFile) args.push(`--import-picture-from=${coverFile}`);
    await run("metaflac", [...args, temp]);
    await verifyFlac(temp, expected);
    await rename(temp, destination);
  } catch (error) { await rm(temp, { force: true }); throw error; }
}
