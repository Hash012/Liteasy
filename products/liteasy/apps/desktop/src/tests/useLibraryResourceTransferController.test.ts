import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type {
  CloudLibraryDocument,
  CloudLibraryMetadataEntry
} from "../app/features/library/cloudLibraryStorageClient";
import type {
  LibraryResourceFolderSource,
  LibraryResourceTransferSource,
  LibraryResourceTransferTarget
} from "../app/features/library/libraryResourceTransfer.types";

const cloud = vi.hoisted(() => ({
  copyEntry: vi.fn(),
  createFolder: vi.fn(),
  createMetadataEntry: vi.fn(),
  downloadDocumentStream: vi.fn(),
  exportDocument: vi.fn(),
  getOrganizationStoragePolicy: vi.fn(),
  openDocument: vi.fn(),
  purgeFolder: vi.fn(),
  trashFolder: vi.fn(),
  updateDocument: vi.fn(),
  updateFolder: vi.fn(),
  uploadDocument: vi.fn()
}));
const local = vi.hoisted(() => ({
  addMetadataOnlyLibraryEntry: vi.fn(),
  createLocalLibraryPdfFile: vi.fn(),
  createLocalLibraryFolder: vi.fn(),
  persistDroppedPdfFiles: vi.fn(),
  persistPdfByteStream: vi.fn(),
  purgeLocalLibraryTrashItem: vi.fn(),
  readLocalLibraryPdf: vi.fn(),
  trashLocalMetadataEntry: vi.fn(),
  trashLocalLibraryResource: vi.fn()
}));
const recommendationPdf = vi.hoisted(() => ({
  downloadRecommendationPdf: vi.fn()
}));

vi.mock("../app/features/library/cloudLibraryStorageClient", () => ({
  createCloudLibraryStorageClient: () => cloud
}));
vi.mock("../app/features/library/libraryFileSystemClient", () => local);
vi.mock("../app/features/recommendations/recommendationPdfClient", () => recommendationPdf);

import { useLibraryResourceTransferController } from "../app/controllers/useLibraryResourceTransferController";
import { clearStoredAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";
import type { LibraryResourceTransferPlan } from "../app/features/library/libraryResourceTransferPlan";

const organizationScope = (scopeId: string) => ({
  scopeId,
  scopeType: "organization" as const
});
const collectionScope = { scopeId: "user:user-1", scopeType: "user" as const };

function documentEntry(documentId = "document-1"): CloudLibraryDocument {
  return {
    byteLength: 20,
    contentHash: "a".repeat(64),
    createdAt: "2026-08-06T00:00:00.000Z",
    documentId,
    entryKind: "pdf",
    fileName: "Paper.pdf",
    scopeId: "org-source",
    scopeType: "organization",
    status: "active",
    title: "Paper",
    updatedAt: "2026-08-06T00:00:00.000Z",
    uploadedBy: "user:owner"
  };
}

function metadataEntry(documentId = "metadata-1"): CloudLibraryMetadataEntry {
  return {
    createdAt: "2026-08-06T00:00:00.000Z",
    documentId,
    entryKind: "metadata_only",
    scopeId: "org-source",
    scopeType: "organization",
    status: "active",
    title: "Metadata paper",
    updatedAt: "2026-08-06T00:00:00.000Z"
  };
}

const localSource: LibraryResourceTransferSource = {
  area: "local",
  entry: {
    contentHash: null,
    id: "local-metadata-1",
    path: null,
    relativePath: null,
    title: "Local metadata paper"
  }
};
const collectionSource: LibraryResourceTransferSource = {
  area: "collection",
  entry: metadataEntry("collection-metadata-1"),
  scope: collectionScope
};
const recommendationSource: LibraryResourceTransferSource = {
  area: "recommendation",
  recommendation: {
    discoveredAt: "2026-08-06T00:00:00.000Z",
    id: "recommendation-1",
    reason: "Related work",
    relatedDocumentTitle: "Source paper",
    relevanceBand: "high",
    relevanceScore: 0.9,
    source: "OpenAlex",
    sourceKind: "live",
    sourceUrl: "https://openalex.org/W1",
    title: "Recommended paper"
  }
};
const organizationSource: LibraryResourceTransferSource = {
  area: "organization",
  entry: metadataEntry("organization-metadata-1"),
  scope: organizationScope("org-source")
};

const matrixSources = {
  collection: collectionSource,
  local: localSource,
  organization: organizationSource,
  recommendation: recommendationSource
};

const matrixTargets: Record<string, LibraryResourceTransferTarget> = {
  collection: { area: "collection", expectedRevision: 1, scope: collectionScope },
  local: { area: "local", localFolderPath: "/library" },
  organization: {
    area: "organization",
    expectedRevision: 1,
    scope: organizationScope("org-target")
  },
  recommendation: { area: "recommendation" }
};

function renderController(confirmTransfer?: (plan: LibraryResourceTransferPlan) => Promise<boolean>) {
  const onRecommendationSaved = vi.fn();
  const refreshCloudTrees = vi.fn();
  const refreshLocalLibrary = vi.fn();
  const hook = renderHook(() => useLibraryResourceTransferController({
    endpoint: "http://cloud.test",
    confirmTransfer,
    onRecommendationSaved,
    refreshCloudTrees,
    refreshLocalLibrary
  }));
  return { ...hook, onRecommendationSaved, refreshCloudTrees, refreshLocalLibrary };
}

beforeEach(() => {
  vi.clearAllMocks();
  storeAccountSession({ sessionId: "session-A", userId: "user:user-1", email: "same@example.test", name: "Same name", expiresAt: "2099-01-01T00:00:00Z" });
  recommendationPdf.downloadRecommendationPdf.mockResolvedValue(null);
  cloud.copyEntry.mockResolvedValue({ revision: 2 });
  cloud.getOrganizationStoragePolicy.mockResolvedValue({
    exportPolicy: "all_members",
    role: "member",
    uploadPolicy: "all_members"
  });
  cloud.downloadDocumentStream.mockResolvedValue(new ReadableStream());
  cloud.uploadDocument.mockResolvedValue({ revision: 2, status: "imported" });
  local.createLocalLibraryPdfFile.mockImplementation(async (_path, name, assertCurrent) => {
    assertCurrent();
    return new File(["%PDF-local"], name, { type: "application/pdf" });
  });
  local.persistDroppedPdfFiles.mockResolvedValue({});
  local.persistPdfByteStream.mockResolvedValue({});
  local.purgeLocalLibraryTrashItem.mockResolvedValue({});
  local.trashLocalMetadataEntry.mockResolvedValue({
    trashId: "trash-metadata-created"
  });
});

test("cancelling the transfer preview performs no resource operation", async () => {
  const confirmTransfer = vi.fn().mockResolvedValue(false);
  const { result } = renderController(confirmTransfer);
  await expect(result.current(localSource, matrixTargets.collection)).rejects.toThrow("已取消资料转移");
  expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
  expect(confirmTransfer).toHaveBeenCalledWith(expect.objectContaining({ action: "copy", pdfCount: 0, metadataCount: 1, targetLabel: "本人云收藏" }));
});

test("executes the immutable target and metadata snapshot that was reviewed", async () => {
  let confirm!: (value: boolean) => void;
  const confirmTransfer = vi.fn(() => new Promise<boolean>((resolve) => { confirm = resolve; }));
  const { result } = renderController(confirmTransfer);
  const source = structuredClone(localSource);
  const target = structuredClone(matrixTargets.collection);
  const operation = result.current(source, target);
  expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
  if (source.area === "local" && "entry" in source) source.entry.title = "Changed after review";
  target.scope!.scopeId = "another-user";
  confirm(true);
  await operation;
  expect(cloud.createMetadataEntry).toHaveBeenCalledWith(expect.objectContaining({ title: "Local metadata paper", scope: collectionScope }));
});

test("stops a transfer when the account changes while organization permissions are loading", async () => {
  let resolvePolicy!: (value: unknown) => void;
  cloud.getOrganizationStoragePolicy.mockImplementationOnce(() => new Promise((resolve) => { resolvePolicy = resolve; }));
  const { result, refreshLocalLibrary } = renderController();
  const operation = result.current(organizationSource, matrixTargets.local);
  storeAccountSession({ sessionId: "session-B", userId: "user:B", email: "same@example.test", name: "Same name", expiresAt: "2099-01-01T00:00:00Z" });
  resolvePolicy({ exportPolicy: "all_members", role: "member" });
  await expect(operation).rejects.toThrow("账号或云服务已变化");
  expect(local.addMetadataOnlyLibraryEntry).not.toHaveBeenCalled();
  expect(refreshLocalLibrary).not.toHaveBeenCalled();
});

test("does not import an old account PDF or run its completion callback after switching", async () => {
  cloud.downloadDocumentStream.mockImplementationOnce(async () => {
    clearStoredAccountSession();
    return new ReadableStream();
  });
  const { result, refreshLocalLibrary } = renderController();
  await expect(result.current({ area: "collection", scope: collectionScope, entry: documentEntry() }, matrixTargets.local)).rejects.toThrow("账号或云服务已变化");
  expect(local.persistPdfByteStream).not.toHaveBeenCalled();
  expect(refreshLocalLibrary).not.toHaveBeenCalled();
});

test("an accepted preview cannot execute after its account signed out", async () => {
  let accept!: (value: boolean) => void;
  const { result } = renderController(() => new Promise<boolean>((resolve) => { accept = resolve; }));
  const operation = result.current(localSource, matrixTargets.collection);
  clearStoredAccountSession();
  accept(true);
  await expect(operation).rejects.toThrow("账号或云服务已变化");
  expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
});

test("local to local operations remain available when signed out", async () => {
  clearStoredAccountSession();
  const { result } = renderController();
  await expect(result.current(localSource, matrixTargets.local)).resolves.toBeUndefined();
  expect(cloud.getOrganizationStoragePolicy).not.toHaveBeenCalled();
});

test("rejects metadata snapshots from a different personal cloud subject", async () => {
  const { result } = renderController();
  await expect(result.current({ ...collectionSource, scope: { scopeType: "user", scopeId: "another-user" } } as LibraryResourceTransferSource, matrixTargets.local)).rejects.toThrow("不属于当前账号");
  expect(local.addMetadataOnlyLibraryEntry).not.toHaveBeenCalled();
});

test("a folder review counts both body and metadata entries and stops the next phase after switching", async () => {
  const confirmTransfer = vi.fn().mockResolvedValue(true);
  cloud.createFolder.mockImplementationOnce(async () => {
    clearStoredAccountSession();
    return { folder: { folderId: "created-for-A" }, revision: 2 };
  });
  const source: LibraryResourceFolderSource = {
    area: "local", folder: { name: "Reviewed", path: "/library/Reviewed", parentPath: null },
    tree: { name: "Reviewed", children: [], entries: [
      { area: "local", entry: { id: "pdf", path: "/library/Reviewed/a.pdf", relativePath: "Reviewed/a.pdf", contentHash: "hash", title: "PDF" } },
      { area: "local", entry: { id: "metadata", path: null, relativePath: null, contentHash: null, title: "Metadata" } }
    ] }
  };
  const { result, refreshCloudTrees } = renderController(confirmTransfer);
  await expect(result.current(source, matrixTargets.collection)).rejects.toThrow("账号或云服务已变化");
  expect(confirmTransfer).toHaveBeenCalledWith(expect.objectContaining({ pdfCount: 1, metadataCount: 1, action: "copy" }));
  expect(cloud.uploadDocument).not.toHaveBeenCalled();
  expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
  expect(cloud.trashFolder).not.toHaveBeenCalled();
  expect(refreshCloudTrees).not.toHaveBeenCalled();
});

test("same-cloud destination reviews a move instead of claiming a new shared copy", async () => {
  const confirmTransfer = vi.fn().mockResolvedValue(false);
  const { result } = renderController(confirmTransfer);
  await expect(result.current(collectionSource, matrixTargets.collection)).rejects.toThrow("已取消资料转移");
  expect(confirmTransfer).toHaveBeenCalledWith(expect.objectContaining({ action: "move", targetLabel: "本人云收藏" }));
  expect(cloud.updateDocument).not.toHaveBeenCalled();
});

test.each([
  ["local", "local", "none"],
  ["local", "collection", "createMetadataEntry"],
  ["local", "recommendation", "reject"],
  ["local", "organization", "createMetadataEntry"],
  ["collection", "local", "addMetadataOnlyLibraryEntry"],
  ["collection", "collection", "updateDocument"],
  ["collection", "recommendation", "reject"],
  ["collection", "organization", "copyEntry"],
  ["recommendation", "local", "addMetadataOnlyLibraryEntry"],
  ["recommendation", "collection", "createMetadataEntry"],
  ["recommendation", "recommendation", "reject"],
  ["recommendation", "organization", "createMetadataEntry"],
  ["organization", "local", "addMetadataOnlyLibraryEntry"],
  ["organization", "collection", "copyEntry"],
  ["organization", "recommendation", "reject"],
  ["organization", "organization", "copyEntry"]
] as const)("implements matrix cell %s -> %s via %s", async (sourceArea, targetArea, expected) => {
  const { result } = renderController();
  const action = result.current(matrixSources[sourceArea], matrixTargets[targetArea]);
  if (expected === "reject") {
    await expect(action).rejects.toThrow("关联推荐不接受拖入内容");
    return;
  }
  await act(() => action);
  if (expected === "none") {
    expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
    expect(local.addMetadataOnlyLibraryEntry).not.toHaveBeenCalled();
    return;
  }
  const operation = expected === "addMetadataOnlyLibraryEntry"
    ? local.addMetadataOnlyLibraryEntry
    : cloud[expected];
  expect(operation).toHaveBeenCalled();
});

test("saves an available recommendation PDF into the real collection tree before recording feedback", async () => {
  recommendationPdf.downloadRecommendationPdf.mockResolvedValue({
    bytes: new TextEncoder().encode("%PDF-1.7\nrecommendation"),
    contentHash: "a".repeat(64),
    finalUrl: "https://publisher.example/paper.pdf",
    sourceId: "recommendation-1"
  });
  const source: LibraryResourceTransferSource = {
    area: "recommendation",
    recommendation: {
      ...recommendationSource.recommendation,
      openAccessAvailable: true
    }
  };
  const { onRecommendationSaved, result } = renderController();

  await act(() => result.current(source, matrixTargets.collection));

  expect(cloud.uploadDocument).toHaveBeenCalledWith(expect.objectContaining({
    expectedRevision: 1,
    file: expect.objectContaining({ name: "Recommended paper.pdf", type: "application/pdf" }),
    scope: collectionScope
  }));
  expect(cloud.createMetadataEntry).not.toHaveBeenCalled();
  expect(onRecommendationSaved).toHaveBeenCalledWith(source.recommendation);
  expect(onRecommendationSaved.mock.invocationCallOrder[0])
    .toBeGreaterThan(cloud.uploadDocument.mock.invocationCallOrder[0]);
});

test("falls back to a traceable metadata entry only when no recommendation PDF is available", async () => {
  const { onRecommendationSaved, result } = renderController();

  await act(() => result.current(recommendationSource, matrixTargets.collection));

  expect(cloud.createMetadataEntry).toHaveBeenCalledWith(expect.objectContaining({
    externalUrl: "https://openalex.org/W1",
    sourceId: "recommendation-1",
    scope: collectionScope,
    title: "Recommended paper"
  }));
  expect(cloud.uploadDocument).not.toHaveBeenCalled();
  expect(onRecommendationSaved).toHaveBeenCalledOnce();
});

test("rechecks organization export policy and streams the export into the local importer", async () => {
  cloud.getOrganizationStoragePolicy.mockResolvedValue({
    exportPolicy: "admins_only",
    role: "admin",
    uploadPolicy: "owner_admins"
  });
  const { result, refreshLocalLibrary } = renderController();
  const source: LibraryResourceTransferSource = {
    area: "organization",
    entry: documentEntry(),
    scope: organizationScope("org-source")
  };
  const target: LibraryResourceTransferTarget = {
    area: "local",
    localFolderPath: "/library"
  };

  await act(() => result.current(source, target));
  expect(cloud.getOrganizationStoragePolicy).toHaveBeenCalledWith("org-source");
  expect(cloud.downloadDocumentStream).toHaveBeenCalledWith(
    organizationScope("org-source"),
    "document-1",
    "export"
  );
  expect(local.persistPdfByteStream).toHaveBeenCalledWith(expect.objectContaining({
    fileName: "Paper.pdf",
    targetFolderPath: "/library"
  }));
  expect(cloud.exportDocument).not.toHaveBeenCalled();
  expect(cloud.openDocument).not.toHaveBeenCalled();
  expect(refreshLocalLibrary).toHaveBeenCalledOnce();
});

test("uses the authorized export route when copying a personal PDF to the local library", async () => {
  const { result } = renderController();
  const scope = { scopeId: "8d337604-f670-440a-8f72-aa057b84137d", scopeType: "user" as const };
  storeAccountSession({ sessionId: "session-uuid", userId: scope.scopeId, email: "alice@example.test", name: "Alice", expiresAt: "2099-01-01T00:00:00Z" });
  await act(() => result.current({ area: "collection", scope, entry: { ...documentEntry(), ...scope } }, matrixTargets.local));
  expect(cloud.downloadDocumentStream).toHaveBeenCalledWith(scope, "document-1", "export");
  expect(local.persistPdfByteStream).toHaveBeenCalledWith(expect.objectContaining({ fileName: "Paper.pdf", targetFolderPath: "/library" }));
});

test("stops when the organization policy changed before submission", async () => {
  cloud.getOrganizationStoragePolicy.mockResolvedValue({
    exportPolicy: "disabled",
    role: "member",
    uploadPolicy: "all_members"
  });
  const { result } = renderController();
  await expect(result.current({
    area: "organization",
    entry: documentEntry(),
    scope: organizationScope("org-source")
  }, {
    area: "collection",
    expectedRevision: 1,
    scope: collectionScope
  })).rejects.toThrow("不允许将文献复制出组织库");
  expect(cloud.copyEntry).not.toHaveBeenCalled();
});

test("uploads a local PDF as a portable File using the bounded file reader", async () => {
  const { result, refreshCloudTrees } = renderController();
  await act(() => result.current({
    area: "local",
    entry: {
      contentHash: "a".repeat(64),
      id: "local-pdf-1",
      path: "/library/Paper.pdf",
      relativePath: "Paper.pdf",
      title: "Paper"
    }
  }, {
    area: "collection",
    expectedRevision: 1,
    scope: collectionScope
  }));

  expect(cloud.uploadDocument).toHaveBeenCalledWith(expect.objectContaining({
    expectedRevision: 1,
    file: expect.objectContaining({ name: "Paper.pdf", type: "application/pdf", size: 10 }),
    scope: collectionScope
  }));
  expect(local.createLocalLibraryPdfFile).toHaveBeenCalledWith("/library/Paper.pdf", "Paper.pdf", expect.any(Function));
  expect(local.readLocalLibraryPdf).not.toHaveBeenCalled();
  expect(refreshCloudTrees).toHaveBeenCalledWith("collection");
});

test("refreshes the same cloud library once when a PDF upload loses its response", async () => {
  cloud.uploadDocument.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { result, refreshCloudTrees } = renderController();
  const source: LibraryResourceTransferSource = {
    area: "local",
    entry: { contentHash: "hash", id: "pdf", path: "/library/a.pdf", relativePath: "a.pdf", title: "a" }
  };
  await expect(result.current(source, matrixTargets.collection)).rejects.toThrow("Failed to fetch");
  expect(cloud.uploadDocument).toHaveBeenCalledTimes(1);
  expect(refreshCloudTrees).toHaveBeenCalledTimes(1);
  expect(refreshCloudTrees).toHaveBeenCalledWith("collection");
});

test("cross-organization copies check source export and target upload before copying", async () => {
  const { result, refreshCloudTrees } = renderController();
  await act(() => result.current({
    area: "organization",
    entry: documentEntry(),
    scope: organizationScope("org-source")
  }, {
    area: "organization",
    expectedRevision: 4,
    scope: organizationScope("org-target")
  }));
  expect(cloud.getOrganizationStoragePolicy.mock.calls.map(([id]) => id)).toEqual([
    "org-source",
    "org-target"
  ]);
  expect(cloud.copyEntry).toHaveBeenCalledWith(expect.objectContaining({
    source: organizationScope("org-source"),
    target: expect.objectContaining(organizationScope("org-target"))
  }));
  expect(refreshCloudTrees).toHaveBeenCalledWith("organization");
});

test("same-organization moves reject members even when upload and export are open", async () => {
  const { result } = renderController();
  await expect(result.current({
    area: "organization",
    entry: documentEntry(),
    scope: organizationScope("org-source")
  }, {
    area: "organization",
    expectedRevision: 1,
    scope: organizationScope("org-source")
  })).rejects.toThrow("不能移动组织文献库内容");
  expect(cloud.updateDocument).not.toHaveBeenCalled();
});

test("failed cloud folder copies trash and purge the visible partial subtree", async () => {
  cloud.createFolder.mockResolvedValue({ folder: { folderId: "created-root" }, revision: 2 });
  cloud.copyEntry.mockRejectedValue(new Error("write failed"));
  cloud.trashFolder.mockResolvedValue({ revision: 3 });
  cloud.purgeFolder.mockResolvedValue({ revision: 4 });
  const source: LibraryResourceFolderSource = {
    area: "organization",
    folder: {
      createdAt: "2026-08-06T00:00:00.000Z",
      folderId: "source-folder",
      name: "Source",
      status: "active",
      updatedAt: "2026-08-06T00:00:00.000Z"
    },
    scope: organizationScope("org-source"),
    tree: {
      children: [],
      entries: [{
        area: "organization",
        entry: metadataEntry(),
        scope: organizationScope("org-source")
      }],
      name: "Source"
    }
  };
  const { result } = renderController();
  await expect(result.current(source, {
    area: "collection",
    expectedRevision: 1,
    scope: collectionScope
  })).rejects.toThrow("write failed");
  expect(cloud.trashFolder).toHaveBeenCalledWith(collectionScope, "created-root", 2);
  expect(cloud.purgeFolder).toHaveBeenCalledWith(collectionScope, "created-root", 3);
});

test("failed cloud folder copies purge metadata entries created outside the physical subtree", async () => {
  local.createLocalLibraryFolder.mockResolvedValue({
    folders: [{ name: "Source", parentPath: null, path: "/library/Source" }],
    rootPath: "/library"
  });
  local.addMetadataOnlyLibraryEntry.mockResolvedValue({
    created: true,
    documentId: "metadata-created"
  });
  local.persistPdfByteStream.mockRejectedValue(new Error("downloaded PDF import failed"));
  local.trashLocalLibraryResource.mockResolvedValue({
    trashEntries: [{ originalRelativePath: "Source", trashId: "trash-root" }]
  });
  const source: LibraryResourceFolderSource = {
    area: "collection",
    folder: {
      createdAt: "2026-08-06T00:00:00.000Z",
      folderId: "source-folder",
      name: "Source",
      status: "active",
      updatedAt: "2026-08-06T00:00:00.000Z"
    },
    scope: collectionScope,
    tree: {
      children: [],
      entries: [
        {
          area: "collection",
          entry: metadataEntry("metadata-source"),
          scope: collectionScope
        },
        {
          area: "collection",
          entry: documentEntry("pdf-source"),
          scope: collectionScope
        }
      ],
      name: "Source"
    }
  };
  const { result } = renderController();

  await expect(result.current(source, {
    area: "local",
    localFolderPath: "/library"
  })).rejects.toThrow("downloaded PDF import failed");

  expect(local.trashLocalLibraryResource).toHaveBeenCalledWith("/library/Source");
  expect(local.purgeLocalLibraryTrashItem).toHaveBeenCalledWith("trash-root");
  expect(local.trashLocalMetadataEntry).toHaveBeenCalledWith("metadata-created");
  expect(local.purgeLocalLibraryTrashItem).toHaveBeenCalledWith("trash-metadata-created");
});

test("failed cloud folder copies preserve metadata entries that predated the copy", async () => {
  local.createLocalLibraryFolder.mockResolvedValue({
    folders: [{ name: "Source", parentPath: null, path: "/library/Source" }],
    rootPath: "/library"
  });
  local.addMetadataOnlyLibraryEntry.mockResolvedValue({
    created: false,
    documentId: "metadata-existing"
  });
  local.persistPdfByteStream.mockRejectedValue(new Error("downloaded PDF import failed"));
  local.trashLocalLibraryResource.mockResolvedValue({
    trashEntries: [{ originalRelativePath: "Source", trashId: "trash-root" }]
  });
  const source: LibraryResourceFolderSource = {
    area: "collection",
    folder: {
      createdAt: "2026-08-06T00:00:00.000Z",
      folderId: "source-folder",
      name: "Source",
      status: "active",
      updatedAt: "2026-08-06T00:00:00.000Z"
    },
    scope: collectionScope,
    tree: {
      children: [],
      entries: [
        {
          area: "collection",
          entry: metadataEntry("metadata-source"),
          scope: collectionScope
        },
        {
          area: "collection",
          entry: documentEntry("pdf-source"),
          scope: collectionScope
        }
      ],
      name: "Source"
    }
  };
  const { result } = renderController();

  await expect(result.current(source, {
    area: "local",
    localFolderPath: "/library"
  })).rejects.toThrow("downloaded PDF import failed");

  expect(local.trashLocalMetadataEntry).not.toHaveBeenCalled();
  expect(local.purgeLocalLibraryTrashItem).toHaveBeenCalledTimes(1);
  expect(local.purgeLocalLibraryTrashItem).toHaveBeenCalledWith("trash-root");
});
