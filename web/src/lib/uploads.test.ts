import { describe, expect, it } from "vitest";
import { folderOf, freeName, myFolder, referenceIn } from "./uploads";

describe("uploads", () => {
  it("names a person's own folder from their email", () => {
    expect(myFolder("bruno@acme.test")).toBe("bruno/");
    expect(myFolder("Ana María@acme.test")).toBe("ana-mar-a/");
    expect(myFolder(undefined)).toBe("");
  });

  it("writes a folder with one trailing slash, or none for the top", () => {
    expect(folderOf(" /data/2026/ ")).toBe("data/2026/");
    expect(folderOf("")).toBe("");
  });

  it("keeps a file beside one of the same name, as a desktop does", () => {
    expect(freeName("shop.ttl", new Set())).toBe("shop.ttl");
    expect(freeName("shop.ttl", new Set(["shop.ttl", "shop (1).ttl"]))).toBe("shop (2).ttl");
    expect(freeName("README", new Set(["README"]))).toBe("README (1)");
  });

  it("names a file in place as a program does", () => {
    expect(referenceIn({ connection: "Uploads", folder: "bruno/" }, "shop.ttl")).toBe("@Uploads/bruno/shop.ttl");
  });
});
