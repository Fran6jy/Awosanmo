import { z } from "zod";

export const DEFAULT_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry-python.json";
const extensionSchema = z.object({ id: z.string().min(1), display_name: z.string().min(1), version: z.string(), description: z.string().optional(), category: z.string(), download_url: z.string().url(), sha256: z.string().regex(/^[a-fA-F0-9]{64}$/) });
const registrySchema = z.object({ version: z.literal(1), extensions: z.array(extensionSchema).max(200) });
export type RegistryExtension = z.infer<typeof extensionSchema>;
export async function readRegistry(rawUrl: string) {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.hostname !== "raw.githubusercontent.com" || !/\/registry(?:-python)?\.json$/.test(url.pathname)) throw new Error("Use a raw.githubusercontent.com registry JSON URL");
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw new Error(`Registry returned ${response.status}`);
  const size = Number(response.headers.get("content-length") ?? 0);
  if (size > 1024 * 1024) throw new Error("Registry is too large");
  const raw = await response.text();
  if (raw.length > 1024 * 1024) throw new Error("Registry is too large");
  const registry = registrySchema.parse(JSON.parse(raw));
  return { url: url.toString(), extensions: registry.extensions.map(extension => ({ ...extension, compatible: false, reason: "Mornye runtime bridge required" })) };
}
