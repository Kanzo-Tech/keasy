/** The stores the server reaches (`StorageLocation::parse`), and a place in one, field by field. */
export type Provider = "s3" | "azure" | "gcs";

export interface Place {
  provider: Provider;
  /** Azure's storage account; unused elsewhere. */
  account: string;
  /** The bucket, or Azure's container. */
  bucket: string;
  prefix: string;
}

const SCHEMES: Record<string, Provider> = {
  s3: "s3",
  s3a: "s3",
  gs: "gcs",
  gcs: "gcs",
  abfss: "azure",
  abfs: "azure",
  az: "azure",
  azure: "azure",
  adl: "azure",
};

const clean = (prefix: string) => prefix.split("/").filter(Boolean).join("/");

/**
 * A URL as a person copies it — `s3://`, `abfss://`, `gs://`, or the https address or console page
 * the provider shows — split into fields; `null` when it is none of those.
 */
export function parsePlace(text: string): Place | null {
  const raw = text.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  const path = decodeURIComponent(url.pathname);
  const provider = SCHEMES[scheme];
  if (provider === "azure") {
    return {
      provider,
      account: url.hostname.split(".")[0] ?? "",
      bucket: decodeURIComponent(url.username),
      prefix: clean(path),
    };
  }
  if (provider) return { provider, account: "", bucket: url.hostname, prefix: clean(path) };
  if (scheme !== "https" && scheme !== "http") return null;

  const host = url.hostname.toLowerCase();
  const segments = path.split("/").filter(Boolean);
  const s3Host = host.match(/^(.+)\.s3[.-]?(?:[a-z0-9-]+\.)?amazonaws\.com$/);
  if (s3Host)
    return {
      provider: "s3",
      account: "",
      bucket: s3Host[1]!,
      prefix: clean(path),
    };
  if (host === "console.aws.amazon.com" || /^[a-z0-9-]+\.console\.aws\.amazon\.com$/.test(host)) {
    const at = segments.indexOf("buckets");
    if (at < 0 || !segments[at + 1]) return null;
    return {
      provider: "s3",
      account: "",
      bucket: segments[at + 1]!,
      prefix: clean(url.searchParams.get("prefix") ?? ""),
    };
  }
  const azureHost = host.match(/^([a-z0-9]+)\.(?:blob|dfs)\.core\.windows\.net$/);
  if (azureHost && segments[0]) {
    return {
      provider: "azure",
      account: azureHost[1]!,
      bucket: segments[0],
      prefix: segments.slice(1).join("/"),
    };
  }
  if (host === "storage.googleapis.com" || host === "storage.cloud.google.com") {
    if (!segments[0]) return null;
    return {
      provider: "gcs",
      account: "",
      bucket: segments[0],
      prefix: segments.slice(1).join("/"),
    };
  }
  if (host === "console.cloud.google.com" && segments[0] === "storage" && segments[1] === "browser" && segments[2]) {
    return {
      provider: "gcs",
      account: "",
      bucket: segments[2],
      prefix: segments.slice(3).join("/"),
    };
  }
  return null;
}

/** The URL the server stores: one scheme per store, a trailing `/` under a prefix. */
export function placeUrl({ provider, account, bucket, prefix }: Place): string {
  const under = clean(prefix);
  const tail = under ? `/${under}/` : "/";
  const container = bucket.trim();
  if (provider === "azure") return `abfss://${container}@${account.trim()}.dfs.core.windows.net${tail}`;
  return `${provider === "s3" ? "s3" : "gs"}://${container}${tail}`;
}

/** The name a place reads as: its deepest folder, else its bucket. */
export function placeName({ bucket, prefix }: Place): string {
  return clean(prefix).split("/").pop() || bucket.trim();
}
