import { describe, expect, it } from "vitest";
import { rankFiles, tokenize } from "../modules/files/fuzzySearch.js";

const files = [
  { name: "Moana.2026.1080p.WEB-DL.HEVC.x265.5.1.BONE.mkv", path: "Videos/Moana.mkv", media_kind: "video" },
  { name: "Moonrise.Kingdom.2012.BluRay.mp4", path: "Videos/Moonrise.mp4", media_kind: "video" },
  { name: "Past.Lives.2023.1080p.mp4", path: "Videos/Past.mp4", media_kind: "video" },
  { name: "Banana Song.flac", path: "Music/Banana Song.flac", media_kind: "audio" },
  { name: "AlgorithmicTrading.pdf", path: "Paper Books/AlgorithmicTrading.pdf", media_kind: "pdf" },
];
const names = (q: string) => rankFiles(files, q).map((f) => f.name.split(/[. ]/)[0]);

describe("fuzzy file search", () => {
  it("splits names on dots, dashes and underscores", () => {
    expect(tokenize("Moana.2026_1080p-WEB")).toEqual(["moana", "2026", "1080p", "web"]);
  });
  it("finds words in any order", () => {
    expect(names("moana 1080p")[0]).toBe("Moana");
    expect(names("1080p moana")[0]).toBe("Moana");
  });
  it("tolerates small typos", () => {
    expect(names("mona")).toContain("Moana");
    expect(names("moanna")).toContain("Moana");
    expect(names("nana")).toContain("Moana");
  });
  it("puts the closest match first", () => {
    expect(names("nana")[0]).toBe("Banana");
    expect(names("moana")[0]).toBe("Moana");
  });
  it("needs every word to match", () => {
    expect(names("moana kingdom")).toEqual([]);
  });
  it("matches part of a word", () => {
    expect(names("trading")).toEqual(["AlgorithmicTrading"]);
  });
  it("matches the folder or kind at lower weight", () => {
    expect(names("paper")).toEqual(["AlgorithmicTrading"]);
    expect(names("audio")).toEqual(["Banana"]);
  });
  it("does not fuzz very short words", () => {
    expect(names("zq")).toEqual([]);
  });
});

describe("loose matches rank by how much of the word they cover", () => {
  it("prefers Moana over Manager for 'nana'", () => {
    const rows = [
      { name: "Email Marketing Manager.doc" },
      { name: "Moana.2026.1080p.mkv" },
    ];
    expect(rankFiles(rows, "nana")[0]!.name).toMatch(/^Moana/);
    expect(rankFiles(rows, "mona")[0]!.name).toMatch(/^Moana/);
  });
});

describe("long release names are not punished", () => {
  it("'nana' puts Moana above Jannah", () => {
    const rows = [{ name: "Jannah Resume.PDF" }, { name: "Moana 2026 1080p WEB-DL HEVC x265 5.1 BONE.mkv" }];
    expect(rankFiles(rows, "nana")[0]!.name).toMatch(/^Moana/);
  });
});
