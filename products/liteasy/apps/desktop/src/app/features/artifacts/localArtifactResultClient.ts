import { artifactMetadataIssueCount, projectArtifactMetadata } from "./artifactMetadataProjection";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AgentArtifactResult } from "./artifact.types";
import { isArtifactResult } from "./artifactResultClient";

const key = "liteasy.local-agent-artifacts.v1";
type Transport = {
  list(): Promise<unknown>;
  save(document: AgentArtifactResult, createOnly?: boolean): Promise<string>;
  delete(artifactId: string): Promise<void>;
};
function browserTransport(scope?: string): Transport {
  const storageKey = scope ? `${key}.${scope}` : key;
  async function access<T>(write: boolean, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(storageKey, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("artifacts", { keyPath: "artifactId" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction("artifacts", write ? "readwrite" : "readonly");
        const request = action(transaction.objectStore("artifacts"));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error("本地产物写入已中止。"));
      });
    } finally { database.close(); }
  }
  const list = async (): Promise<AgentArtifactResult[]> => typeof indexedDB === "undefined"
    ? JSON.parse(localStorage.getItem(storageKey) ?? "[]") : access(false, (store) => store.getAll());
  return {
    list,
    async save(document, createOnly) {
      if (typeof indexedDB === "undefined") {
        if (document.artifactType === "research_document") throw new Error("此浏览器缺少可靠的文档存储，请使用桌面版或启用 IndexedDB");
        const previous = await list();
        if (createOnly && previous.some((item) => item.artifactId === document.artifactId)) throw new Error("本地产物已存在。");
        localStorage.setItem(storageKey, JSON.stringify([...previous.filter((item) => item.artifactId !== document.artifactId), document]));
      }
      else await access(true, (store) => {
        const request = store.get(document.artifactId);
        request.onsuccess = () => {
          const previous = request.result as AgentArtifactResult | undefined;
          if ((createOnly || document.artifactType === "research_document" || previous?.artifactType === "research_document") && previous && JSON.stringify(previous) !== JSON.stringify(document)) {
            store.transaction.abort();
          } else store.put(document);
        };
        return request;
      });
      return `liteasy-local://agent-artifacts/${encodeURIComponent(document.artifactId)}.json`;
    },
    async delete(artifactId) {
      if (typeof indexedDB === "undefined") localStorage.setItem(storageKey, JSON.stringify((await list()).filter((item) => item.artifactId !== artifactId)));
      else await access(true, (store) => store.delete(artifactId));
    }
  };
}
export function createLocalArtifactResultClient(transport?: Transport, scope?: string, expectedRoot?: string) {
  const binding = { ...(scope ? { scope } : {}), ...(expectedRoot ? { expectedRoot } : {}) };
  const storage: Transport = transport ?? (isTauri() ? {
    list: () => invoke("list_local_agent_artifacts", binding),
    save: (document, createOnly) => invoke("save_local_agent_artifact", { document, ...binding, ...(createOnly ? { createOnly } : {}) }),
    delete: (artifactId) => invoke("delete_local_agent_artifact", { artifactId, ...binding })
  } : browserTransport(scope));
  let readStatus = { issueCount: 0, readOnly: false };
  return {
    getReadStatus: () => ({ ...readStatus }),
    async list(signal?: AbortSignal) {
      signal?.throwIfAborted();
      const documents = await storage.list();
      signal?.throwIfAborted();
      if (!Array.isArray(documents)) throw new Error("本地产物目录格式不可读；原始记录未修改。");
      let issueCount = 0;
      const projection = documents.flatMap((raw: unknown) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) { issueCount += 1; return []; }
        const projected = projectArtifactMetadata(raw);
        if (!isArtifactResult(projected)) { issueCount += 1; return []; }
        issueCount += artifactMetadataIssueCount(projected);
        return [projected];
      });
      readStatus = { issueCount, readOnly: issueCount > 0 };
      return projection;
    },
    delete: storage.delete,
    async save(document: AgentArtifactResult, signal?: AbortSignal, createOnly = false) {
      signal?.throwIfAborted();
      if (artifactMetadataIssueCount(document) > 0) throw new Error("只读元数据投影不能覆盖原始产物。");
      if (!isArtifactResult(document)) throw new Error("产物格式无效，无法保存。");
      return storage.save(document, createOnly);
    },
    async rename(artifactId: string, title: string) {
      const documents = await storage.list();
      const document: unknown = Array.isArray(documents) ? documents.find((item) => item?.artifactId === artifactId) : undefined;
      if (!document || !isArtifactResult(document)) throw new Error("本地产物不存在或格式无效。");
      if (document.artifactType === "research_document") throw new Error("科研文档是固定版本，请生成新版本后修改标题");
      const renamed = { ...document, title };
      await storage.save(renamed);
      return renamed;
    }
  };
}
