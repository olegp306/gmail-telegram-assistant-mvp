import { Buffer } from "buffer";

export function base64UrlEncode(raw: string | Buffer): string {
  const buf = typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecodeToString(base64Url: string): string {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  // pad to multiple of 4
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

