import { canonicalResourceJson } from "../resource-filesystem/resourceFileContent";
import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
import { loadStoredAccountSession } from "../account/accountSessionStorage";
import { isArtifactResult } from "./artifactResultClient";
import type { AgentArtifactResult } from "./artifact.types";

export type BackupEntry = { artifactId: string; title: string; type: string; revision: number };
type BackupState = { pending: Record<string, string>; revisions: Record<string, number> };
const empty = (): BackupState => ({ pending: {}, revisions: {} });
export const backupLimit = 12 * 1024 * 1024;

export function artifactCloudBackup(input: { scope: string; preferenceScope: string; endpoint: string; issuer: string; subject: string; active(): boolean }) {
  const key = `liteasy.artifact-backup.v1.${input.scope}`;
  const preferenceKey = `liteasy.artifact-backup.enabled.v1.${input.preferenceScope}`;
  const url = `${input.endpoint.replace(/\/+$/, "")}/v1/agent-artifacts`;
  const state = (): BackupState => {
    try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? empty(); }
    catch { return empty(); }
  };
  function isEnabled() {
    try { return localStorage.getItem(preferenceKey) === "1"; }
    catch { return false; }
  }
  const write = (value: BackupState) => localStorage.setItem(key, JSON.stringify(value));
  function check() {
    const session = loadStoredAccountSession();
    if (!input.active() || !session?.sessionId || !session.endpoint || session.issuer !== input.issuer ||
        session.userId !== input.subject ||
        new URL(session.endpoint).origin !== new URL(input.endpoint).origin) {
      throw new Error("请在当前账号联网后重试。");
    }
    return session;
  }
  async function request(path: string, options?: RequestInit) {
    const { sessionId } = check();
    const headers = new Headers(options?.headers);
    headers.set("Authorization", `Bearer ${sessionId}`);
    const response = await accountAuthenticatedFetch(url + path, { ...options, headers });
    check();
    return response;
  }
  return {
    enabled: isEnabled,
    setEnabled(enabled: boolean) {
      if (!input.active()) throw new Error("当前工作区已切换。");
      localStorage.setItem(preferenceKey, enabled ? "1" : "0");
    },
    queue(document: AgentArtifactResult) {
      const current = state();
      if (!isEnabled() || document.artifactType === "research_document") return;
      current.pending = { ...current.pending, [document.artifactId]: crypto.randomUUID() };
      write(current);
    },
    async list(after = "") {
      const response = await request(`?view=manifest&after=${encodeURIComponent(after)}`);
      if (!response.ok) throw new Error("无法加载云端产物清单。");
      const page = await response.json() as { items: BackupEntry[]; next: string | null };
      if (!Array.isArray(page.items)) throw new Error("当前服务不支持产物恢复清单。");
      return page;
    },
    async get(id: string) {
      const response = await request(`/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error("无法下载云端产物。");
      const result = await response.json() as { artifact?: unknown; revision?: number };
      check();
      if (!isArtifactResult(result.artifact) || result.artifact.artifactId !== id || !result.revision) throw new Error("云端产物格式无效。");
      return { artifact: result.artifact, revision: result.revision };
    },
    markRestored(id: string, revision: number) {
      check();
      const current = state();
      current.revisions = { ...current.revisions, [id]: revision };
      write(current);
    },
    async flush(read: () => Promise<AgentArtifactResult[]>) {
      if (!isEnabled()) return;
      check();
      const pending = Object.entries(state().pending);
      const documents = new Map((await read()).map((document) => [document.artifactId, document]));
      const failed: string[] = [];
      for (const [id, ticket] of pending) {
        check();
        const current = state();
        if (!isEnabled()) break;
        if (current.pending[id] !== ticket) continue;
        const document = documents.get(id);
        if (document) {
          const body = JSON.stringify(document);
          if (new TextEncoder().encode(body).length > backupLimit) { failed.push(`${document.title}（超过 12 MiB）`); continue; }
          const baseRevision = Object.hasOwn(current.revisions, id) ? current.revisions[id] : 0;
          const result = await request(`?expectedRevision=${baseRevision}`, {
            method: "POST", body, headers: { "Content-Type": "application/json" }
          });
          let receipt: { revision?: number };
          if (result.status === 409) {
            const currentRemote = await this.get(id).catch(() => null);
            if (!currentRemote || canonicalResourceJson(currentRemote.artifact) !== canonicalResourceJson(document)) {
              failed.push(`${document.title}（云端版本冲突）`);
              continue;
            }
            receipt = currentRemote;
          } else {
            if (!result.ok) throw new Error("暂时无法备份产物。");
            receipt = await result.json() as { revision?: number };
          }
          check();
          if (!Number.isSafeInteger(receipt.revision) || !receipt.revision) throw new Error("云备份未返回版本。");
          const updated = state();
          updated.revisions = { ...updated.revisions, [id]: receipt.revision };
          if (updated.pending[id] === ticket) delete updated.pending[id];
          write(updated);
        } else {
          delete current.pending[id];
          write(current);
        }
      }
      if (failed.length) throw new Error(failed.join("、"));
    }
  };
}

export type ArtifactCloudBackup = ReturnType<typeof artifactCloudBackup>;
