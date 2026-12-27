import { isReadableFileName, readingFormatForName } from "../features/reading-library/readingFormats";
import { libraryFolderKey, relativeLibraryFolder } from "../features/library/libraryFolderMembership";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createObjectStorage, subscribeObjectStorage } from "../features/objects/objectStorage";
import { createReadingLibraryRepository, MAX_LIBRARY_FILE_BYTES, type ReadingLibraryFile, type ReadingMetadata } from "../features/reading-library/readingLibraryRepository";
import type { ParsedReadingDocument } from "../features/reading-library/readingDocument.types";
import type { ReadingCatalogEntry } from "../features/library/readingCatalog.types";
import { loadPaperFileMetadata, savePaperFileMetadata } from "../features/library/paperFileMetadata";
import { inferAssetType } from "../features/library/libraryAssetMetadata";
import type { ResourceTarget } from "../features/resource-filesystem/liteasyPath";
import { displayPath } from "../features/resource-filesystem/displayPath";
import type { Paper } from "../features/workspace/workspace.types";
import { applyBibliographicMetadata, type BibliographicDraft } from "../features/library/bibliographicFields";
import { originalFileContentHash, type OriginalFileDescriptor } from "../features/original-files/originalFileService";
import { describeResourceIdentity } from "../features/resource-filesystem/resourceIdentity";
import { readingResourceCapabilities } from "../features/reading-library/readingResourceCapabilities";
import { readingImportSourceForFile } from "../features/reading-library/readingImportIdentity";
import type { PdfDocumentInfo } from "../features/pdf/pdfDocumentInfo";

export function useReadingLibraryController(input: {
  scopeId: string; papers: Paper[]; enabled: boolean; localLibraryRootPath?: string;
  importPdfs(files: File[], targetFolderPath?: string): Promise<unknown>;
  onOpenReader(): void;
  openPaper(id: string): void;
}) {
  const latest = useRef(input); latest.current = input;
  const repository = useMemo(() => createReadingLibraryRepository(
    createObjectStorage(input.scopeId, () => latest.current.scopeId), input.scopeId
  ), [input.scopeId]);
  const [files, setFiles] = useState<ReadingLibraryFile[]>([]);
  const [stateScope, setStateScope] = useState(input.scopeId);
  const [metadata, setMetadata] = useState<Record<string, ReadingMetadata>>({});
  const [legacyMetadata, setLegacyMetadata] = useState<Record<string, ReadingMetadata>>({});
  const [selection, setSelection] = useState<{ scope: string; entry: ReadingCatalogEntry; open?: () => void }>();
  const [active, setActive] = useState<{ id: string; document: ParsedReadingDocument }>();
  const [pending, setPending] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(0);
  const importing = useRef(false);
  const openedPdfs = useRef(new Map<string, Promise<void>>());
  const current = () => latest.current.scopeId === input.scopeId;
  useEffect(() => {
    setStateScope(input.scopeId);
    request.current += 1; setActive(undefined); setFiles([]); setMetadata({}); setLegacyMetadata({}); setMessage(""); setPending(false);
  }, [input.scopeId]);
  useEffect(() => {
    if (!input.enabled) return;
    setCatalogLoading(true);
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    const refresh = async () => {
      const id = ++generation;
      try {
        const [nextFiles, nextMetadata] = await Promise.all([repository.list(), repository.metadata()]);
        if (!cancelled && current() && id === generation) { setFiles(nextFiles); setMetadata(nextMetadata); }
      } catch (error) { if (!cancelled && current()) setMessage(String(error)); }
      finally { if (!cancelled && current() && id === generation) setCatalogLoading(false); }
    };
    void refresh();
    const unsubscribe = subscribeObjectStorage(input.scopeId, () => {
      clearTimeout(timer); timer = setTimeout(() => void refresh(), 120);
    });
    return () => { cancelled = true; clearTimeout(timer); unsubscribe(); };
  }, [repository, input.enabled]);
  // Existing paper categories remain visible. Hydrate in bounded batches without
  // blocking the initial catalog or dispatching thousands of native calls at once.
  const paperKey = input.papers.map((paper) => paper.id).join("\n");
  useEffect(() => {
    if (!input.enabled) return;
    let cancelled = false;
    void (async () => {
      const next: Record<string, ReadingMetadata> = {};
      for (let offset = 0; offset < input.papers.length && !cancelled; offset += 8) {
        const batch = input.papers.slice(offset, offset + 8);
        await Promise.all(batch.map(async (paper) => {
          const value = await loadPaperFileMetadata(paper.id);
          const { category, version: _version, ...metadata } = value;
          next[paper.id] = { ...metadata, collection: category };
        }));
      }
      if (!cancelled && current()) setLegacyMetadata(next);
    })().catch((error) => { if (!cancelled && current()) setMessage(`部分分类读取失败：${String(error)}`); });
    return () => { cancelled = true; };
  }, [paperKey, input.scopeId, input.enabled]);
  const entries = useMemo<ReadingCatalogEntry[]>(() => {
    if (stateScope !== input.scopeId) return [];
    const papers = input.papers.map((paper): ReadingCatalogEntry => {
      const authors = paper.literature?.authors ?? (typeof paper.authors === "string" ? [paper.authors] : [...(paper.authors ?? [])]);
      const year = Number(paper.literature?.year ?? paper.year);
      const identity = describeResourceIdentity(input.scopeId, { kind: "paper", paperId: paper.id }, {
        contentHash: paper.contentHash, sourcePath: paper.sourcePath
      });
      return applyBibliographicMetadata({
        id: paper.id, title: paper.literature?.title ?? paper.title, format: "pdf", authors,
        assetType: inferAssetType("pdf", paper.literature?.documentType),
        abstract: paper.literature?.abstract,
        subjects: paper.literature?.subjects,
        publishedAt: paper.literature?.publishedAt,
        publication: paper.literature?.venue,
        year: Number.isInteger(year) && year >= 1000 ? year : undefined,
        doi: paper.doi ?? paper.literature?.identifiers.find((identifier) => identifier.kind === "doi")?.value,
        fileName: paper.sourcePath?.startsWith("blob:") ? (/\.pdf$/i.test(paper.title) ? paper.title : undefined) : paper.sourcePath?.split(/[\\/]/).at(-1),
        physicalPath: paper.sourcePath && /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(paper.sourcePath) ? displayPath(paper.sourcePath) : undefined,
        available: Boolean(paper.sourcePath), canExport: false, canRemove: false,
        readingStatus: "unread", ...legacyMetadata[paper.id], ...metadata[paper.id],
        identity, liteasyPath: identity.locator
      }, metadata[paper.id]?.bibliographic);
    });
    return [...papers, ...files.map((file): ReadingCatalogEntry => {
      const identity = describeResourceIdentity(input.scopeId, { kind: "object", ref: file.ref, followLatest: true }, {
        contentHash: file.assetId, sourcePath: file.importSource?.kind !== "file-name" ? file.importSource?.location : undefined,
      });
      return applyBibliographicMetadata({
        ...file, format: file.format === "other" ? readingFormatForName(file.fileName) : file.format, year: /^\d{4}/.test(file.publishedAt ?? "") ? Number(file.publishedAt!.slice(0, 4)) : undefined,
        readingStatus: "unread", available: true, canExport: true, ...metadata[file.id],
        identity, liteasyPath: identity.locator
      }, metadata[file.id]?.bibliographic);
    })];
  }, [input.papers, input.scopeId, stateScope, files, metadata, legacyMetadata]);
  async function updateMetadata(id: string, patch: ReadingMetadata) {
    const value = await repository.updateMetadata(id, patch);
    if (latest.current.papers.some((paper) => paper.id === id)) {
      const old = await loadPaperFileMetadata(id);
      if (!current()) return;
      await savePaperFileMetadata(id, { ...old, ...patch, category: value.collection ?? old.category, tags: value.tags ?? old.tags });
    }
    if (current()) setMetadata((previous) => ({ ...previous, [id]: value }));
  }
  const recordPdfOpened = useCallback((info: PdfDocumentInfo): Promise<void> => {
    const isCurrentLocalPaper = () => {
      const paper = latest.current.papers.find((candidate) => candidate.id === info.paperId);
      return latest.current.scopeId === input.scopeId && paper && !paper.libraryReference
        && Boolean(paper.sourcePath) && !/^org:\/\//i.test(paper.sourcePath!)
        && paper.sourcePath === info.sourcePath;
    };
    if (!isCurrentLocalPaper() || !Number.isInteger(info.pageCount) || info.pageCount <= 0) return Promise.resolve();
    const key = JSON.stringify([input.scopeId, info.paperId, info.sourcePath]);
    const pending = openedPdfs.current.get(key);
    if (pending) return pending;
    const operation = (async () => {
      try {
        const legacy = await loadPaperFileMetadata(info.paperId) as ReadingMetadata;
        if (!isCurrentLocalPaper()) return;
        const value = await repository.markReading(info.paperId, legacy.readingStatus);
        if (isCurrentLocalPaper()) setMetadata(previous => ({ ...previous, [info.paperId]: value }));
      } catch (error) {
        if (isCurrentLocalPaper()) setMessage(String(error));
      }
    })().finally(() => openedPdfs.current.delete(key));
    openedPdfs.current.set(key, operation);
    return operation;
  }, [input.scopeId, repository]);
  async function importFiles(selected: File[], targetFolderPath?: string) {
    if (importing.current) throw new Error("文件正在导入，请完成后再添加。");
    importing.current = true; setPending(true); setMessage("");
    let imported = 0, duplicates = 0;
    const errors: string[] = [];
    try {
      const folderPath = targetFolderPath ? relativeLibraryFolder(input.localLibraryRootPath, targetFolderPath) : undefined;
      for (const [index, file] of selected.entries()) {
        if (!current()) break;
        setMessage(`正在导入 ${index + 1}/${selected.length} · ${file.name}`);
        try {
          if (/\.pdf$/i.test(file.name)) { await input.importPdfs([file], targetFolderPath); imported += 1; continue; }
          if (file.size > MAX_LIBRARY_FILE_BYTES) throw new Error("文件超过 20 MB。");
          const bytes = new Uint8Array(await file.arrayBuffer());
          const { parseReadingFile } = await import("../features/reading-library/parseReadingFile");
          const document: ParsedReadingDocument = isReadableFileName(file.name)
            ? await parseReadingFile({ name: file.name, bytes })
            : { format: "other", title: file.name, authors: [], description: "此格式已保存原文件，暂不支持内置阅读。可导出后使用对应应用打开。", chapters: [], toc: [], resources: [], warnings: [] };
          if (!current()) break;
          const result = await repository.importFile(file.name, bytes, document, { source: readingImportSourceForFile(file) });
          if (folderPath !== undefined) await repository.updateMetadata(result.entry.id, { folderPath });
          if (result.duplicate) duplicates += 1; else imported += 1;
        } catch (error) { errors.push(`${file.name}：${error instanceof Error ? error.message : String(error)}`); }
        // Yield between files so large batches leave input and scrolling responsive.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (current()) {
        const [nextFiles, nextMetadata] = await Promise.all([repository.list(), repository.metadata()]);
        if (current()) {
          setFiles(nextFiles); setMetadata(nextMetadata);
          const outcome = errors.length ? (imported || duplicates ? "部分完成" : "导入失败") + `，${errors.length} 个文件未完成。` : "";
          const summary = `${outcome}已导入 ${imported} 个文件${duplicates ? targetFolderPath ? `，${duplicates} 个已有文件已归入目标目录` : `，跳过 ${duplicates} 个重复文件` : ""}。${errors.length ? `\n${errors.join("\n")}` : ""}`;
          setMessage(summary);
          return summary;
        }
      }
    } catch (error) {
      if (current()) setMessage(error instanceof Error ? error.message : String(error));
      throw error;
    }
    finally { importing.current = false; if (current()) setPending(false); }
  }
  async function exportFile(entry: ReadingCatalogEntry) {
    try {
      const { entry: file, bytes } = await repository.readFile(entry.id);
      if (!current()) return;
      const url = URL.createObjectURL(new Blob([bytes.slice()]));
      const link = document.createElement("a"); link.href = url; link.download = file.fileName; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { if (current()) setMessage(String(error)); }
  }
  async function open(entry: ReadingCatalogEntry) {
    setSelection({ scope: input.scopeId, entry });
    const capability = readingResourceCapabilities(entry).operations.open;
    if (!capability.available) { setMessage(capability.reason); return; }
    if (entry.format === "pdf") {
      request.current += 1; setPending(false);
      input.openPaper(entry.id);
      return;
    }
    const id = ++request.current; setPending(true); setMessage("");
    try {
      const { entry: file, bytes } = await repository.readFile(entry.id);
      if (id !== request.current || !current()) return;
      const { parseReadingFile } = await import("../features/reading-library/parseReadingFile");
      if (id !== request.current || !current()) return;
      const document = await parseReadingFile({ name: file.fileName, bytes });
      if (id !== request.current || !current()) return;
      setActive({ id: entry.id, document });
      input.onOpenReader();
      if (metadata[entry.id]?.readingStatus !== "finished") await updateMetadata(entry.id, { readingStatus: "reading" });
    } catch (error) { if (id === request.current && current()) setMessage(error instanceof Error ? error.message : String(error)); }
    finally { if (id === request.current && current()) setPending(false); }
  }
  async function openOriginalFile(file: OriginalFileDescriptor, bytes: Uint8Array) {
    const id = ++request.current;
    setPending(true); setMessage("");
    try {
      if (file.format !== "epub") throw new Error("此入口仅支持 EPUB 电子书。");
      const { parseReadingFile } = await import("../features/reading-library/parseReadingFile");
      const document = await parseReadingFile({ name: file.fileName, bytes });
      const contentHash = await originalFileContentHash(bytes);
      if (id !== request.current || !current()) return;
      const documentId = `original-reading-${contentHash}`;
      setActive({ id: documentId, document });
      setSelection({ scope: input.scopeId, entry: {
        id: documentId, title: document.title, format: "epub", authors: document.authors,
        fileName: file.fileName, physicalPath: displayPath(file.path), fileSize: file.sizeBytes,
        available: true, canExport: false, canRemove: false, readingStatus: "reading"
      } });
      input.onOpenReader();
    } finally { if (id === request.current && current()) setPending(false); }
  }
  return {
    recordPdfOpened,
    openOriginalFile,
    entries,
    selected: selection?.scope === input.scopeId ? entries.find((entry) => entry.id === selection.entry.id) ?? selection.entry : undefined,
    inspect: (entry: ReadingCatalogEntry, open?: () => void) => setSelection({ scope: input.scopeId, entry, open }),
    openInspected: (entry: ReadingCatalogEntry) => {
      if (selection?.scope === input.scopeId && selection.entry.id === entry.id && selection.open) selection.open();
      else void open(entry);
    },
    active: stateScope === input.scopeId ? active : undefined,
    pending: stateScope === input.scopeId && (pending || catalogLoading),
    message: stateScope === input.scopeId ? message : "", importFiles, updateMetadata,
    async saveBibliography(id: string, draft: BibliographicDraft, expectedRevision: number) {
      if (!current()) throw new Error("账号已切换，请重新打开元信息。");
      const value = await repository.saveBibliography(id, draft, expectedRevision);
      if (!current()) throw new Error("账号已切换，请重新打开元信息。");
      setMetadata((previous) => ({ ...previous, [id]: value }));
    },
    async moveFile(id: string, targetFolderPath?: string) {
      if (!(await repository.list()).some((file) => file.id === id)) throw new Error("文件已移除，请刷新文献库。");
      if (!current()) throw new Error("文献库已切换，请重新拖放。");
      await updateMetadata(id, { folderPath: relativeLibraryFolder(input.localLibraryRootPath, targetFolderPath) });
    },
    async relocateFolder(source: string, target: string) {
      const from = relativeLibraryFolder(input.localLibraryRootPath, source);
      const to = relativeLibraryFolder(input.localLibraryRootPath, target);
      const key = (path: string) => libraryFolderKey(`${input.localLibraryRootPath}/${path}`);
      const values = await repository.metadata();
      for (const [id, value] of Object.entries(values)) {
        if (value.folderPath && (key(value.folderPath) === key(from) || key(value.folderPath).startsWith(`${key(from)}/`))) {
          if (!current()) throw new Error("文献库已切换。");
          await updateMetadata(id, { folderPath: to + value.folderPath.slice(from.length) });
        }
      }
    },
    open: (entry: ReadingCatalogEntry) => { void open(entry); },
    closeReader: () => { request.current += 1; setActive(undefined); setPending(false); },
    target(entry: ReadingCatalogEntry): ResourceTarget {
      const file = files.find((file) => file.id === entry.id);
      return file ? { kind: "object", ref: file.ref, followLatest: true } : { kind: "paper", paperId: entry.id };
    },
    exportFile,
    async remove(entry: ReadingCatalogEntry) {
      if (!window.confirm(`将“${entry.title}”移出文献库？已有笔记和 Agent 引用将继续保留。`)) return;
      try {
        await repository.removeFromLibrary(entry.id);
        if (current()) {
          setFiles((previous) => previous.filter((file) => file.id !== entry.id));
          setSelection((previous) => previous?.entry.id === entry.id ? undefined : previous);
          if (active?.id === entry.id) { request.current += 1; setActive(undefined); }
          setMessage("已移出文献库。");
        }
      } catch (error) { if (current()) setMessage(String(error)); }
    }
  };
}
