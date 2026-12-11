export type QualityTier = "flac_24_192" | "flac_24_96" | "flac_24_48" | "flac_16_44" | "lossy_320";
export const QUALITY: Record<QualityTier, { bitDepth: number | null; sampleRate: number | null; codec: "flac" | "lossy" }> = {
  flac_24_192: { bitDepth: 24, sampleRate: 192000, codec: "flac" },
  flac_24_96: { bitDepth: 24, sampleRate: 96000, codec: "flac" },
  flac_24_48: { bitDepth: 24, sampleRate: 48000, codec: "flac" },
  flac_16_44: { bitDepth: 16, sampleRate: 44100, codec: "flac" },
  lossy_320: { bitDepth: null, sampleRate: null, codec: "lossy" },
};
export const WATERFALL = Object.keys(QUALITY) as QualityTier[];
export interface TrackMetadata {
  title: string; artists: string[]; album: string; albumArtist: string;
  releaseDate?: string; trackNumber?: number; discNumber?: number;
  durationMs?: number; coverArtUrl?: string; isrc?: string;
  sourceUrl?: string;
}
export interface StreamManifest {
  url: string; codec: "flac" | "aac" | "mp3";
  bitDepth?: number; sampleRate?: number; bitrateKbps?: number;
}
export interface AudioProvider {
  id: string;
  search(query: string): Promise<TrackMetadata[]>;
  resolveIsrc(isrc: string): Promise<TrackMetadata[]>;
  getAvailableQualities(track: TrackMetadata): Promise<QualityTier[]>;
  getStreamManifest(track: TrackMetadata, tier: QualityTier): Promise<StreamManifest | null>;
}
