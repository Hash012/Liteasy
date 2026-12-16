import { useEffect, useMemo, useRef, useState } from "react";
import { loadArtifactAccountIdentity, loadStoredAccountSession } from "../features/account/accountSessionStorage";
import { artifactCloudBackup, type BackupEntry } from "../features/artifacts/artifactCloudBackup";
import type { AgentArtifactResult } from "../features/artifacts/artifact.types";
import type { ArtifactResultClient } from "../features/artifacts/artifactResultClient";
import { createLocalArtifactResultClient } from "../features/artifacts/localArtifactResultClient";
import { getRecoveryRuntime, localWorkspaceScope } from "../features/local-recovery/runtimeProfile";
import { sha256Hex } from "../features/paper-identity/paperIdentity";
import { withLocalResearchDocuments } from "../features/research-skills/researchArtifactClient";
import { canonicalResourceJson } from "../features/resource-filesystem/resourceFileContent";
import { configureLocalRasterScope, persistRasterAssets } from "../features/visualization/rasterAssetClient";
import { configureVisualizationOverlayScope } from "../features/visualization/visualizationOverlay";

export function useArtifactStorageController({ controlPlaneEndpoint, cloudEndpoint, libraryRoot }: {
  controlPlaneEndpoint: string;
  cloudEndpoint: string;
  libraryRoot?: string;
}) {
  const artifactIdentity = getRecoveryRuntime() ? null : loadArtifactAccountIdentity(controlPlaneEndpoint);
  const artifactScopeKey = artifactIdentity ? JSON.stringify([artifactIdentity.issuer, artifactIdentity.subject]) : undefined;
  const artifactDiskScope = artifactScopeKey ? sha256Hex(artifactScopeKey) : undefined;
  const artifactLibraryKey = sha256Hex(JSON.stringify([artifactScopeKey, libraryRoot]));
  const currentArtifactOwner = useRef(artifactLibraryKey);
  const currentCloudEndpoint = useRef(cloudEndpoint);
  currentCloudEndpoint.current = cloudEndpoint;
  currentArtifactOwner.current = artifactLibraryKey;
  useEffect(() => configureLocalRasterScope(artifactDiskScope ? artifactLibraryKey : undefined), [artifactDiskScope, artifactLibraryKey]);
  useEffect(() => configureVisualizationOverlayScope(artifactLibraryKey), [artifactLibraryKey]);
  const artifactDisk = useMemo(() => createLocalArtifactResultClient(undefined, artifactDiskScope, libraryRoot), [artifactDiskScope, libraryRoot]);
  const artifactBackup = useMemo(() => artifactDiskScope && libraryRoot && artifactIdentity ? artifactCloudBackup({
    scope: sha256Hex(JSON.stringify([artifactLibraryKey, cloudEndpoint])),
    preferenceScope: sha256Hex(JSON.stringify([artifactDiskScope, cloudEndpoint])),
    endpoint: cloudEndpoint,
    issuer: artifactIdentity.issuer,
    subject: artifactIdentity.subject,
    active: () => {
      const active = loadArtifactAccountIdentity(controlPlaneEndpoint);
      return currentArtifactOwner.current === artifactLibraryKey && currentCloudEndpoint.current === cloudEndpoint &&
        active?.issuer === artifactIdentity.issuer && active.subject === artifactIdentity.subject;
    }
  }) : undefined, [artifactLibraryKey, artifactScopeKey, artifactDiskScope, cloudEndpoint, libraryRoot]);
  const artifactFlush = useRef<Promise<void> | undefined>(undefined);
  const [artifactBackupStatus, setArtifactBackupStatus] = useState("");
  function flushArtifactBackup() {
    if (!artifactBackup?.enabled() || artifactFlush.current || !loadStoredAccountSession()) return;
    const pending = artifactBackup.flush(() => artifactDisk.list())
      .then(() => { if (currentArtifactOwner.current === artifactLibraryKey) setArtifactBackupStatus(""); })
      .catch((error: Error) => { if (currentArtifactOwner.current === artifactLibraryKey) setArtifactBackupStatus(error.message); });
    artifactFlush.current = pending;
    void pending.finally(() => { if (artifactFlush.current === pending) artifactFlush.current = undefined; });
  }
  useEffect(() => {
    setArtifactBackupStatus("");
    const timer = window.setInterval(flushArtifactBackup, 30_000);
    window.addEventListener("online", flushArtifactBackup);
    return () => { window.clearInterval(timer); window.removeEventListener("online", flushArtifactBackup); };
  }, [artifactBackup, artifactDisk]);
  const legacyArtifactDisk = useMemo(() => createLocalArtifactResultClient(undefined, undefined, libraryRoot), [libraryRoot]);
  const disk = withLocalResearchDocuments({
    current: () => artifactDisk, local: artifactDisk,
    scope: () => localWorkspaceScope(artifactIdentity?.subject)
  });
  function queueArtifactBackup(document: AgentArtifactResult) {
    if (currentArtifactOwner.current !== artifactLibraryKey) return;
    try { artifactBackup?.queue(document); flushArtifactBackup(); }
    catch { setArtifactBackupStatus("产物已保存，备份队列暂不可写。"); }
  }
  const client: ArtifactResultClient = {
    ...disk,
    async rename(id, title) {
      if (currentArtifactOwner.current !== artifactLibraryKey) throw new Error("当前工作区已切换。");
      const document = await disk.rename(id, title);
      queueArtifactBackup(document);
      return document;
    },
    async delete(id) {
      if (currentArtifactOwner.current !== artifactLibraryKey) throw new Error("当前工作区已切换。");
      if (artifactIdentity) {
        const legacy = await legacyArtifactDisk.list();
        if (currentArtifactOwner.current !== artifactLibraryKey) throw new Error("当前工作区已切换。");
        if (legacy.some((item) => item.artifactId === id &&
            item.researchDocument?.invocation.scopeId === localWorkspaceScope(artifactIdentity.subject))) {
          await legacyArtifactDisk.delete(id);
        }
      }
      await disk.delete(id);
    },
    async list(signal) {
      const entries = await disk.list(signal);
      if (!artifactIdentity) return entries;
      const legacy = await legacyArtifactDisk.list(signal);
      return [...entries, ...legacy.filter((item) => item.researchDocument?.invocation.scopeId ===
        localWorkspaceScope(artifactIdentity.subject) && !entries.some((entry) => entry.artifactId === item.artifactId))];
    },
    async save(document, signal) {
      if (currentArtifactOwner.current !== artifactLibraryKey) throw new Error("当前工作区已切换。");
      const path = await disk.save(document, signal);
      queueArtifactBackup(document);
      return path;
    }
  };

  async function restoreArtifact(entry: BackupEntry) {
    if (!artifactBackup) throw new Error("请先登录 Liteasy。");
    const { artifact, revision } = await artifactBackup.get(entry.artifactId);
    const existing = (await artifactDisk.list()).find((value) => value.artifactId === artifact.artifactId);
    if (currentArtifactOwner.current !== artifactLibraryKey) throw new Error("当前工作区已切换。");
    if (existing && canonicalResourceJson(existing) !== canonicalResourceJson(artifact)) {
      const href = URL.createObjectURL(new Blob([JSON.stringify(artifact, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = href;
      link.download = `${artifact.artifactId}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      return `${entry.title}与本地版本不同，已保留本地产物并下载云端原件`;
    }
    if (!existing) await artifactDisk.save(artifact, undefined, true);
    let missingImages = false;
    if (artifact.thinReadingDocument?.version === "liteasy.thin-reading/v2") {
      try {
        await persistRasterAssets(artifactLibraryKey, Object.values(artifact.thinReadingDocument.nodes)
          .flatMap((node) => node.visualizations), new AbortController().signal);
      } catch { missingImages = true; }
    }
    artifactBackup.markRestored(artifact.artifactId, revision);
    return `${entry.title}已在本地${missingImages ? "，部分云端图片暂未下载" : ""}`;
  }

  return { client, artifactBackup, artifactBackupStatus, artifactDisk, artifactLibraryKey, artifactScopeKey,
    flushArtifactBackup, restoreArtifact };
}
