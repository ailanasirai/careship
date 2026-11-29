import { createHash } from "node:crypto";

// Sorting keys keeps the hash the same if storage returns fields in a different order.
export function fingerprint(value: unknown): string {
  const json = JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
  return createHash("sha256").update(json ?? "null").digest("hex");
}
