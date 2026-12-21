import { expect, test } from "vitest";
import { availableProviders } from "./providers.js";

const failed = (provider: string) => ({
  status: "failed", finished_at: 1000,
  payload: { items_detail: [{ provider, error: "verification paused" }] }
});

test("a paused provider leaves independent sources available", () => {
  expect(availableProviders(false, false, [failed("tidal"), failed("ext:deezer")], 1100))
    .toEqual(["ext:qobuz-web"]);
  expect(availableProviders(false, true, [failed("qobuz")], 1100))
    .toEqual(["ext:tidal-web", "ext:deezer", "ext:ytmusic-spotiflac"]);
});

test("cooldowns expire and YouTube requires opt-in", () => {
  expect(availableProviders(true, true, [failed("youtube")], 1100)).toEqual([]);
  expect(availableProviders(true, true, [failed("youtube")], 1900)).toEqual(["ext:ytmusic-spotiflac"]);
  expect(availableProviders(false, false, [failed("none")], 1100)).toEqual([]);
  expect(availableProviders(true, false, [], 1100)).toEqual([]);
});
