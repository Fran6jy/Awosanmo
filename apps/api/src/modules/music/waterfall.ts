import { QUALITY, WATERFALL, type AudioProvider, type QualityTier, type StreamManifest, type TrackMetadata } from "./types.js";

export interface ResolveSettings { providerPriority: string[]; ceiling: QualityTier; allowLossy: boolean }
export interface Resolution { providerId: string; tier: QualityTier; track: TrackMetadata; stream: StreamManifest; verifiedQuality: { bitDepth: number | null; sampleRate: number | null; codec: string } }
const normalized = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function matches(a: TrackMetadata, b: TrackMetadata): boolean {
  if (a.isrc && b.isrc) return a.isrc.toUpperCase() === b.isrc.toUpperCase();
  return normalized(a.title) === normalized(b.title) &&
    a.artists.some(x => b.artists.some(y => normalized(x) === normalized(y))) &&
    a.durationMs !== undefined && b.durationMs !== undefined && Math.abs(a.durationMs - b.durationMs) <= 2000;
}
function validManifest(stream: StreamManifest, tier: QualityTier): boolean {
  const expected = QUALITY[tier];
  if (!/^https?:\/\//.test(stream.url)) return false;
  if (expected.codec === "lossy") return (stream.codec === "aac" || stream.codec === "mp3") && (stream.bitrateKbps ?? 0) >= 320;
  return stream.codec === "flac" && stream.bitDepth === expected.bitDepth && stream.sampleRate === expected.sampleRate;
}
export async function resolveAudio(source: TrackMetadata, providers: AudioProvider[], settings: ResolveSettings): Promise<Resolution | null> {
  const byId = new Map(providers.map(p => [p.id, p]));
  const allowed = WATERFALL.slice(WATERFALL.indexOf(settings.ceiling)).filter(t => settings.allowLossy || t !== "lossy_320");
  for (const id of settings.providerPriority) {
    const provider = byId.get(id);
    if (!provider) continue;
    try {
      const candidates = source.isrc ? await provider.resolveIsrc(source.isrc) : await provider.search(`${source.title} ${source.artists.join(" ")}`);
      const track = candidates.find(candidate => matches(source, candidate));
      if (!track) continue;
      const available = new Set(await provider.getAvailableQualities(track));
      for (const tier of allowed) {
        if (!available.has(tier)) continue;
        try {
          const stream = await provider.getStreamManifest(track, tier);
          if (stream && validManifest(stream, tier)) return { providerId: id, tier, track, stream, verifiedQuality: { codec: stream.codec, bitDepth: stream.bitDepth ?? null, sampleRate: stream.sampleRate ?? null } };
        } catch { /* Try the next tier. */ }
      }
    } catch { /* Try the next provider. */ }
  }
  return null;
}
