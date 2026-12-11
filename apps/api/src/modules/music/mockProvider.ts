import type { AudioProvider, QualityTier, TrackMetadata } from "./types.js";
const demo: TrackMetadata = { title: "Sample Recording", artists: ["Demo Artist"], album: "Demo Album", albumArtist: "Demo Artist", releaseDate: "2026-01-01", trackNumber: 1, discNumber: 1, durationMs: 180000, isrc: "USAAA2600001" };
export const mockProvider: AudioProvider = {
  id: "mock",
  async search(query) { return /sample|demo/i.test(query) ? [demo] : []; },
  async resolveIsrc(isrc) { return isrc.toUpperCase() === demo.isrc ? [demo] : []; },
  async getAvailableQualities() { return ["flac_16_44"]; },
  async getStreamManifest(_track, tier: QualityTier) { return tier === "flac_16_44" ? { url: "https://example.invalid/authorized-sample.flac", codec: "flac", bitDepth: 16, sampleRate: 44100 } : null; },
};
