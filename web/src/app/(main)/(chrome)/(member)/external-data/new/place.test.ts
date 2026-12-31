import { describe, expect, it } from "vitest";
import { parsePlace, placeName, placeUrl } from "./place";

describe("parsePlace", () => {
  it.each([
    [
      "s3://keasy-dev/demo/nobel/",
      {
        provider: "s3",
        account: "",
        bucket: "keasy-dev",
        prefix: "demo/nobel",
      },
    ],
    ["gs://lake/raw", { provider: "gcs", account: "", bucket: "lake", prefix: "raw" }],
    ["abfss://raw@acme.dfs.core.windows.net/hr/", { provider: "azure", account: "acme", bucket: "raw", prefix: "hr" }],
    [
      "https://keasy-dev.s3.eu-west-1.amazonaws.com/demo/",
      { provider: "s3", account: "", bucket: "keasy-dev", prefix: "demo" },
    ],
    [
      "https://s3.console.aws.amazon.com/s3/buckets/keasy-dev?region=eu-west-1&prefix=demo/nobel/",
      {
        provider: "s3",
        account: "",
        bucket: "keasy-dev",
        prefix: "demo/nobel",
      },
    ],
    ["https://acme.blob.core.windows.net/raw/hr", { provider: "azure", account: "acme", bucket: "raw", prefix: "hr" }],
    [
      "https://console.cloud.google.com/storage/browser/lake/raw",
      { provider: "gcs", account: "", bucket: "lake", prefix: "raw" },
    ],
  ])("%s", (text, place) => expect(parsePlace(text)).toEqual(place));

  it("is null for what is no store", () => {
    expect(parsePlace("keasy-dev")).toBeNull();
    expect(parsePlace("https://example.com/a")).toBeNull();
  });
});

describe("placeUrl and placeName", () => {
  it("writes the canonical URL and names it by its deepest folder", () => {
    const azure = {
      provider: "azure",
      account: "acme",
      bucket: "raw",
      prefix: "/hr/people",
    } as const;
    expect(placeUrl(azure)).toBe("abfss://raw@acme.dfs.core.windows.net/hr/people/");
    expect(placeName(azure)).toBe("people");
    expect(placeUrl({ provider: "s3", account: "", bucket: "b", prefix: "" })).toBe("s3://b/");
    expect(placeName({ provider: "s3", account: "", bucket: "b", prefix: "" })).toBe("b");
  });
});
