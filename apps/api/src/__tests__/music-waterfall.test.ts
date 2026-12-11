import { describe, expect, it } from "vitest";
import { resolveAudio } from "../modules/music/waterfall.js";
import type { AudioProvider, QualityTier, TrackMetadata } from "../modules/music/types.js";
import { allowedMusicUrl } from "../modules/music/mornye.js";

const track: TrackMetadata = { title: "Song", artists: ["Artist"], album: "Album", albumArtist: "Artist", durationMs: 180000, isrc: "USAAA2600001" };
function provider(id: string, tiers: QualityTier[], calls: string[]): AudioProvider {
  return { id,
    async search() { return [track]; }, async resolveIsrc() { return [track]; },
    async getAvailableQualities() { return tiers; },
    async getStreamManifest(_track, tier) { calls.push(`${id}:${tier}`); return tier === "lossy_320" ? { url: "https://example.test/audio", codec: "mp3", bitrateKbps: 320 } : { url: "https://example.test/audio", codec: "flac", bitDepth: tier === "flac_16_44" ? 16 : 24, sampleRate: tier === "flac_24_192" ? 192000 : tier === "flac_24_96" ? 96000 : tier === "flac_24_48" ? 48000 : 44100 }; }
  };
}
describe("music resolution waterfall", () => {
  it("honors provider order ahead of global quality", async () => {
    const calls: string[] = [];
    const result = await resolveAudio(track, [provider("first", ["flac_16_44"], calls), provider("second", ["flac_24_192"], calls)], { providerPriority: ["first", "second"], ceiling: "flac_24_192", allowLossy: false });
    expect(result?.providerId).toBe("first"); expect(result?.tier).toBe("flac_16_44"); expect(calls).toEqual(["first:flac_16_44"]);
  });
  it("rejects lossy unless explicitly enabled", async () => {
    const calls: string[] = []; const adapter = provider("only", ["lossy_320"], calls);
    expect(await resolveAudio(track, [adapter], { providerPriority: ["only"], ceiling: "flac_24_192", allowLossy: false })).toBeNull();
    expect((await resolveAudio(track, [adapter], { providerPriority: ["only"], ceiling: "flac_24_192", allowLossy: true }))?.tier).toBe("lossy_320");
  });
});
it("only queues known music catalog URLs", () => {
  expect(allowedMusicUrl("https://www.deezer.com/track/123")).toBe(true);
  expect(allowedMusicUrl("https://open.spotify.com/album/abc")).toBe(true);
  expect(allowedMusicUrl("http://127.0.0.1/admin")).toBe(false);
  expect(allowedMusicUrl("https://example.com/track/123")).toBe(false);
});
