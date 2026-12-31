import { describe, expect, it } from "vitest";
import { filesHref, folderOf, listedIn, uploadables } from "./uploads";
import type { ExternalLocation } from "./connections";

const uploads = { name: "Uploads", url: "s3://lake/uploads/" };

describe("uploads", () => {
  it("writes a folder with one trailing slash, or none for the top", () => {
    expect(folderOf(" /data/2026/ ")).toBe("data/2026/");
    expect(folderOf("")).toBe("");
    expect(folderOf(null)).toBe("");
  });

  it("lists what lies directly in a folder, folders first with what they hold", () => {
    const files = [
      { path: "uploads/shop.ttl", size: 10 },
      { path: "uploads/2026/a.ttl", size: 3 },
      { path: "uploads/2026/b/c.ttl", size: 4 },
      { path: "uploads/about.nt", size: 1 },
    ];
    expect(listedIn(uploads, files, "")).toEqual([
      { name: "2026/", path: "2026/", size: 7, folder: true },
      { name: "about.nt", path: "about.nt", size: 1, folder: false },
      { name: "shop.ttl", path: "shop.ttl", size: 10, folder: false },
    ]);
    expect(listedIn(uploads, files, "2026/")).toEqual([
      { name: "b/", path: "2026/b/", size: 4, folder: true },
      { name: "a.ttl", path: "2026/a.ttl", size: 3, folder: false },
    ]);
  });

  it("offers only the locations the caller writes files into, never the managed storage", () => {
    const of = (name: string, write_files: boolean, more: Partial<ExternalLocation> = {}) =>
      ({ name, url: "s3://lake/", read_only: false, managed: false, can: { read_files: true, write_files, manage: false }, ...more }) as ExternalLocation;
    const offered = uploadables([of("a", true), of("b", false), of("c", true, { managed: true }), of("d", true, { read_only: true })]);
    expect(offered.map((c) => c.name)).toEqual(["a"]);
  });

  it("opens a connection's Files tab on a folder", () => {
    expect(filesHref("My data")).toBe("/external-data/My%20data?tab=files");
    expect(filesHref("Uploads", "2026/")).toBe("/external-data/Uploads?tab=files&folder=2026%2F");
  });
});
