import { expect, it } from "vitest";
import { allowedMusicUrl } from "../modules/music/mornye.js";

it("only queues known music catalog URLs", () => {
  expect(allowedMusicUrl("https://www.deezer.com/track/123")).toBe(true);
  expect(allowedMusicUrl("https://open.spotify.com/album/abc")).toBe(true);
  expect(allowedMusicUrl("http://127.0.0.1/admin")).toBe(false);
  expect(allowedMusicUrl("https://example.com/track/123")).toBe(false);
});
