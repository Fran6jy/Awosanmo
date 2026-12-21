import { expect, test } from "vitest";
import { archiveTracks } from "./archive.js";

const file = { name: "Album/Aria #1.flac", size: "3000000", artist: "Artist", title: "Aria" };
const metadata = { licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/" };

test("Archive exposes original public FLACs with escaped paths", () => {
  const tracks = archiveTracks("example", { metadata, files: [file, { ...file, private: true },
    { ...file, name: "../outside.flac" }, { ...file, name: "cover.jpg" }, { ...file, size: "999999999" }] });
  expect(tracks.map(t => t.sourceUrl)).toEqual(["https://archive.org/download/example/Album/Aria%20%231.flac"]);
});

test("restricted and unlicensed items are excluded", () => {
  expect(archiveTracks("example", { metadata: {}, files: [file] })).toEqual([]);
  expect(archiveTracks("example", { metadata: { ...metadata, "access-restricted-item": "true" }, files: [file] })).toEqual([]);
});

test("public audio uses the original recording, never derived previews", () => {
  const metadata = { creator: "Example Artist", mediatype: "audio", collection: ["hiphopmixtapes"] };
  const original = { ...file, source: "original", name: "Track.mp3" };
  const tracks = archiveTracks("album", { metadata, files: [original, { ...original, name: "Track.m4a" },
    { ...original, source: "derivative" }, { ...original, private: true }] });
  expect(tracks.map(t => t.extension)).toEqual([".mp3", ".m4a"]);
  expect(tracks[0].albumArtist).toBe("Example Artist");
});
