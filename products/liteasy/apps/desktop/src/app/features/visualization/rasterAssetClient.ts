import type { VisualizationArtifactV1 } from "./visualizationArtifact.types";
import { sha256Hex } from "./validators/rasterValidators";
import { AiDiagnosticError } from "../ai-diagnostics/aiDiagnostics";
import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
export type RasterAssetBytes = {
  bytes: Uint8Array;
  mimeType: "image/png";
};

export type RasterAssetLoader = (assetRef: string, signal: AbortSignal) => Promise<RasterAssetBytes>;

type RasterAssetClientConfiguration = {
  endpoint: string;
  fetchImpl?: typeof fetch;
  getAccessToken: () => string | undefined;
};

let configuration: RasterAssetClientConfiguration | null = null;

export function configureRasterAssetClient(value: RasterAssetClientConfiguration | null): void {
  configuration = value;
}

const loadRemoteRasterAsset: RasterAssetLoader = async (assetRef, signal) => {
  const current = configuration;
  if (!current) throw new Error("raster_asset_client_unavailable");
  const match = assetRef.match(/^raster:([a-f0-9]{64})$/u);
  if (!match) throw new Error("raster_asset_ref_invalid");
  const token = current.getAccessToken()?.trim();
  if (!token) throw new Error("raster_asset_unauthorized");
  const endpoint = new URL(current.endpoint);
  if (!new Set(["http:", "https:"]).has(endpoint.protocol)) throw new Error("raster_asset_endpoint_invalid");
  const response = await (current.fetchImpl ?? accountAuthenticatedFetch)(
    `${current.endpoint.replace(/\/+$/u, "")}/v1/account/visualization/assets/${match[1]}`,
    {
      headers: { Accept: "image/png", Authorization: `Bearer ${token}` },
      method: "GET",
      signal
    }
  );
  if (!response.ok) {
    const denied = response.status === 401 || response.status === 403;
    throw new AiDiagnosticError(denied ? "raster_asset_unauthorized" : "raster_asset_unavailable",
      denied ? "desktop_auth" : "visualization_asset_unavailable", response.status);
  }
  const mimeType = response.headers.get("content-type")?.split(";", 1)[0];
  if (mimeType !== "image/png") throw new Error("raster_mime_invalid");
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { bytes, mimeType };
};

let localScope: string | undefined;

export function configureLocalRasterScope(scope: string | undefined) {
  localScope = scope;
  return () => { if (localScope === scope) localScope = undefined; };
}

async function rasterStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("liteasy.raster-assets.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("png");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction("png", mode);
      const request = work(transaction.objectStore("png"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export const loadConfiguredRasterAsset: RasterAssetLoader = async (ref, signal) => {
  const scope = localScope;
  if (scope && typeof indexedDB !== "undefined") {
    const saved = await rasterStore("readonly", (store) => store.get(`${scope}:${ref}`)).catch(() => undefined);
    signal.throwIfAborted();
    if (scope !== localScope) throw new Error("raster_asset_unauthorized");
    if (saved instanceof Uint8Array) return { bytes: saved, mimeType: "image/png" };
  }
  return loadRemoteRasterAsset(ref, signal);
};

export async function persistRasterAssets(scope: string, artifacts: readonly VisualizationArtifactV1[], signal: AbortSignal) {
  for (const artifact of artifacts) {
    if (artifact.spec.modality !== "raster_illustration") continue;
    const asset = artifact.spec.payload.asset;
    if (!asset) continue;
    const result = await loadConfiguredRasterAsset(asset.assetRef, signal);
    if (result.bytes.byteLength !== asset.byteLength || await sha256Hex(result.bytes) !== asset.sha256) {
      throw new Error("图像完整性校验失败。");
    }
    signal.throwIfAborted();
    if (scope !== localScope) throw new Error("图像所属工作区已切换。");
    await rasterStore("readwrite", (store) => store.put(result.bytes, `${scope}:${asset.assetRef}`));
  }
}
