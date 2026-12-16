import { paperReferenceText } from "../features/resource-links/paperReferenceSource";
import { quickAskPresetResourceType } from "../features/quick-ask-presets/quickAskPresetResourceType";
import { createSettingsStore } from "../features/settings/settings.store";
import { getAccountSessionGeneration } from "../features/account/accountSessionStorage";
import { compileBoardDocument } from "../features/document-export/boardExportAdapter";
import { getGenerationPrompt } from "../features/ai-prompts/generationPrompts";
import { createCanvasArchive } from "../features/boards/canvasArchive";
import { createExtensionPackageStore } from "../features/extensions/extensionPackageStore";
import { useExtensionPackages } from "../features/extensions/useExtensionPackages";
import { liteasyPath } from "../features/resource-filesystem/liteasyPath";
import { paperAnchorsForArtifact } from "../features/paper-anchors/paperAnchorAdapters";
import { createNoteFileService } from "../features/note-files/noteFileService";
import { resolveLiteasyContext, contextAttachments } from "../features/resource-filesystem/resourceContext";
import { describeResourceLocation } from "../features/resource-filesystem/resourceLocation";
import { researchResourceType } from "../features/research-loop/researchResourceType";
import { createResearchHostClient } from "../features/research-loop/researchHostClient";
import { createWorkspaceAgentAssetService } from "../features/resource-filesystem/workspaceAgentAssetService";
import { createPaperProjectRepository } from "../features/paper-projects/paperProjectRepository";
import { extractQuickAskAbstract } from "../features/pdf/pdfQuickAsk";
import type { RetrievalChunk } from "../features/retrieval/retrieval.types";
import { paperAnchorOpenRequest } from "../features/paper-anchors/paperAnchorEntity";
import { ARTIFACT_CONTEXT_MIME } from "../features/object-transfer/contextTransfer";
import { readAssetContextTransfer } from "../features/object-transfer/assetContextTransfer";
import { paperResourceContext } from "../features/resource-filesystem/paperResourceContext";
import { artifactContextText } from "../features/artifacts/artifactContext";
import { useBoardFileController } from "./useBoardFileController";
import { loadUserPaperArtifact } from "../features/library/userPaperArtifactClient";
import { normalizePaperFulltext } from "../features/pdf/paperFulltextStore";
import { preparePdfAnnotationCapture } from "../features/pdf/pdfAnnotationCapture";
import { PDF_ANNOTATION_REVIEW_PROMPT } from "../features/pdf/pdfAnnotationReviewContent";
import { NOTES_REFERENCE_MIME } from "../features/notes/notesPort";
import { isTauri } from "@tauri-apps/api/core";
import {
  createObjectResolver,
  type ResolvedObject,
} from "../features/objects/objectResolver";
import {
  assetDescriptor,
  stageDataUrl,
  stageImage,
  type StagedObjectAsset,
} from "../features/objects/objectAssets";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BoardFileBinding } from "../features/boards/boardFileFormat";
import { createObjectStorage } from "../features/objects/objectStorage";
import {
  createObjectRepository,
  type ObjectDraft,
} from "../features/objects/objectRepository";
import {
  ObjectStoreError,
  parseObjectLink,
  objectText,
  isPaperMetadataReference,
  refOf,
  type ObjectEnvelope,
  type ObjectRef,
  type Placement,
  type BoardSide,
} from "../features/objects/object.types";
import type {
  ObjectWorkbenchPort,
  PdfCaptureInput,
  MessageCaptureInput,
  PdfAnnotationCaptureInput,
} from "../features/objects/objectWorkbenchPort";
import {
  createCaptureTickets,
  PENDING_CAPTURE_MIME,
  readObjectTransfer,
} from "../features/object-transfer/objectTransfer";
import {
  hashText,
  resolveContextSnapshot,
  type ContextRef,
  type ContextSnapshot,
} from "../features/context/objectContext";
import type {
  AgentPublicApi,
  AgentRun,
  SubmitAgentTurnRequest,
} from "../features/agent-api/agentApi.types";
import type { Paper } from "../features/workspace/workspace.types";
import type { PdfEvidenceTarget } from "../features/pdf/PdfReader";
import type { SettingsState } from "../features/settings/settings.types";
import { describeObjectSetting } from "../features/settings/settingsRegistry";
import { resolveObjectAnchor } from "../features/objects/objectAnchors";

export function useObjectWorkbenchController(input: {
  scopeId: string;
  artifactScopeId?: string;
  getApi: () => AgentPublicApi;
  getPapers: () => Paper[];
  getImportedChunksForPaperId?: (paperId: string) => RetrievalChunk[];
  ensurePaperImported?: (paper: Paper, signal?: AbortSignal) => Promise<void>;
  getArtifactTitles?: () => Array<{ artifactId: string; title: string }>;
  getSettings: () => SettingsState;
  readPaperBytes?: (sourcePath: string) => Promise<Uint8Array>;
  listLegacyArtifacts?: () => Promise<
    import("../features/artifacts/artifact.types").AgentArtifactResult[]
  >;
  openLegacyArtifact?: (artifactId: string) => void;
  openEvidence: (target: Omit<PdfEvidenceTarget, "requestId">) => void;
}) {
  const latest = useRef(input);
  latest.current = input;
  const repository = useMemo(
    () =>
      createObjectRepository(
        createObjectStorage(input.scopeId, () => latest.current.scopeId),
        input.scopeId,
      ),
    [input.scopeId],
  );
  const extensionStore = useMemo(() => createExtensionPackageStore(createObjectStorage(input.scopeId, () => latest.current.scopeId)), [input.scopeId]);
  const extensions = useExtensionPackages(extensionStore);
  const [opened, setOpened] = useState<ResolvedObject>();
  const [visible, setVisible] = useState(false);
  const closeGeneration = useRef(0);
  function close() {
    closeGeneration.current += 1;
    setOpened(undefined);
    setVisible(false);
  }
  const [objects, setObjects] = useState<ObjectEnvelope[]>([]);
  const [focusPlacement, setFocusPlacement] = useState<{ boardId: string; placementId: string; requestId: string }>();
  const [board, setBoard] = useState<ObjectEnvelope>();
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [tray, setTray] = useState<Array<{ ref: ContextRef; pinned: boolean }>>(
    [],
  );
  const [preview, setPreview] = useState<ContextSnapshot>();
  const [answer, setAnswer] = useState<{ text: string; run: AgentRun }>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingFragments = useMemo(
    () => new Map<string, ObjectDraft & { kind: "content.fragment" }>(),
    [repository],
  );
  const boardRef = useRef<ObjectEnvelope>();
  const pending = useRef(new Set<{ api: AgentPublicApi; sessionId: string }>());
  const isolatedContextSessions = useRef(new Set<string>());
  const tickets = useMemo(createCaptureTickets, [input.scopeId]);
  const mounted = useRef(true);
  const active = () =>
    mounted.current && latest.current.scopeId === repository.scopeId;
  async function paperAbstract(paper: Paper) {
    const opening = (latest.current.getImportedChunksForPaperId?.(paper.id) ?? [])
      .filter((chunk) => chunk.page <= 2).map((chunk) => chunk.sourceMarkdown || chunk.snippet).join("\n\n");
    if (/\babstract\b|摘\s*要/i.test(opening)) return extractQuickAskAbstract(opening).slice(0, 4000);
    const summary = (await repository.searchTitles(paper.title, 100)).find((entry) => entry.paperId === paper.id && entry.summary)?.summary;
    const abstract = summary?.replace(/^题录已固定；正文按需读取。\n/, "");
    return abstract && abstract !== "摘要尚未提取。" ? abstract : undefined;
  }
  const refreshGeneration = useRef(0);
  const editQueue = useRef<Promise<unknown>>(Promise.resolve());
  const localLayoutRevisions = useRef(new Map<string, Set<string>>());
  const objectCache = useRef(objects); objectCache.current = objects;
  function updatePlacements(next: Placement[]) {
    setPlacements((previous) => {
      const cache = new Map(previous.map((p) => [p.placementId, p]));
      const items = next.map((p) => cache.get(p.placementId)?.revision === p.revision ? cache.get(p.placementId)! : p);
      return items.length === previous.length && items.every((item, index) => item === previous[index]) ? previous : items;
    });
  }
  async function refreshBoard() {
    const boardId = boardRef.current?.objectId;
    if (!boardId) return;
    const generation = ++refreshGeneration.current;
    const [next, items] = await Promise.all([repository.resolveLatest(boardId), repository.listPlacements(boardId)]);
    const cached = new Set(objectCache.current.map((item) => `${item.objectId}:${item.revision}`));
    const contextRefs = tray.flatMap(({ ref }) => "objectId" in ref
      ? pendingFragments.get(ref.objectId)?.sourceRefs ?? [ref] : []);
    const refs = [...new Map([...items.map((item) => item.ref), ...contextRefs]
      .filter((ref) => !cached.has(`${ref.objectId}:${ref.revision}`)).map((ref) => [JSON.stringify(ref), ref])).values()];
    const loaded = await Promise.all(refs.map((ref) => repository.get(ref).catch(() => undefined)));
    if (!active() || generation !== refreshGeneration.current || boardRef.current?.objectId !== boardId) return;
    boardRef.current = next; setBoard(next); updatePlacements(items);
    const replacements = new Map([next, ...loaded.filter((item): item is ObjectEnvelope => !!item)].map((item) => [item.objectId, item]));
    setObjects((current) => [...current.filter((item) => !replacements.has(item.objectId)), ...replacements.values()]);
  }
  async function refresh() {
    const generation = ++refreshGeneration.current;
    const all: ObjectEnvelope[] = [];
    const fileProjections = await repository.fileProjectionIds();
    let cursor: string | undefined;
    do {
      if (!active() || generation !== refreshGeneration.current) return;
      const page = await repository.search("", cursor, fileProjections);
      all.push(...page.objects);
      cursor = page.cursor;
    } while (cursor);
    if (!active()) return;
    const current = boardRef.current;
    const next =
      (current && all.find((o) => o.objectId === current.objectId)) ||
      all.find((o) => o.kind === "workspace.board");
    const nextPlacements = next
      ? await repository.listPlacements(next.objectId)
      : [];
    // A file explicitly placed on the current board still loads its pinned revision.
    // Unopened legacy Vault projections stay on disk instead of filling the catalog.
    for (const placement of nextPlacements) {
      if (!all.some((object) => object.objectId === placement.ref.objectId)) {
        try { all.push(await repository.get(placement.ref)); } catch { /* Missing references retain their existing unavailable state. */ }
      }
    }
    if (!active() || generation !== refreshGeneration.current) return;
    setObjects(all);
    boardRef.current = next;
    setBoard(next);
    updatePlacements(nextPlacements);
  }
  useEffect(() => {
    mounted.current = true;
    ++refreshGeneration.current; editQueue.current = Promise.resolve(); localLayoutRevisions.current.clear();
    setOpened(undefined);
    setObjects([]);
    setBoard(undefined);
    boardRef.current = undefined;
    setPlacements([]);
    setTray([]);
    setPreview(undefined);
    setAnswer(undefined);
    setStatus("");
    setBusy(false);
    return () => {
      mounted.current = false;
      tickets.clear();
      pendingFragments.clear();
      for (const session of pending.current)
        void session.api.closeSession(session.sessionId);
      pending.current.clear();
    };
  }, [repository, tickets]);
  useEffect(() => {
    if (visible)
      void (async () => { await ensureBoard(); await refreshBoard(); })().catch((e) => {
        if (active()) setStatus(String(e.message ?? e));
      });
  }, [visible, repository]);
  async function selectBoard(object: ObjectEnvelope) {
    const current = await repository.resolveLatest(object.objectId);
    if (!active()) return;
    if (current.kind !== "workspace.board" || current.lifecycle !== "active") throw new Error("白板不可用，请从回收站恢复后打开。");
    boardRef.current = current;
    setOpened(undefined);
    setVisible(true);
    await refreshBoard();
  }
  const boardFiles = useBoardFileController({ repository, board, active, select: selectBoard, setStatus,
    restored: (object) => setObjects((current) => [...current.filter((item) => item.objectId !== object.objectId), object]),
    close: (boardId) => {
    if (!active()) return;
    setObjects((current) => current.filter((item) => item.objectId !== boardId));
    if (boardRef.current?.objectId !== boardId) return;
    ++refreshGeneration.current;
    boardRef.current = undefined;
    setBoard(undefined);
    setPlacements([]);
    setOpened(undefined);
  } });
  async function openLink(link: string) {
    if (!link.startsWith("liteasy://objects/") && !link.startsWith("liteasy://agent-artifacts/")) return;
    const generation = closeGeneration.current;
    if (link.startsWith("liteasy://agent-artifacts/")) {
      const url = new URL(link);
      latest.current.openLegacyArtifact?.(
        decodeURIComponent(url.pathname.slice(1)),
      );
      return;
    }
    const result = await createObjectResolver(repository).open(link);
    if (active() && generation === closeGeneration.current) {
      if ("object" in result && result.object.kind === "workspace.board") {
        const latestBoard = await repository.resolveLatest(result.object.objectId);
        const selector = parseObjectLink(link)?.selectorId;
        if (selector?.startsWith("placement:")) {
          if (latestBoard.revision !== result.object.revision) throw new Error("白板已更新，请刷新列表后重新定位元素。");
          const placementId = selector.slice("placement:".length);
          if (!(await repository.listPlacements(latestBoard.objectId)).some(item => item.placementId === placementId)) throw new Error("这张卡片已从白板移除。");
          setFocusPlacement({ boardId: latestBoard.objectId, placementId, requestId: crypto.randomUUID() });
        }
        await selectBoard(latestBoard);
      } else {
        setOpened(result);
        setVisible(true);
      }
    }
  }
  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;
  useEffect(() => {
    const click = (event: MouseEvent) => {
      const anchor = (event.target as Element)?.closest?.("a[href]");
      const link = anchor?.getAttribute("href");
      if (
        link?.startsWith("liteasy://objects/") ||
        link?.startsWith("liteasy://agent-artifacts/")
      ) {
        event.preventDefault();
        void openLinkRef.current(link);
      }
    };
    document.addEventListener("click", click);
    let stop: (() => void) | undefined,
      disposed = false;
    if (isTauri())
      void import("@tauri-apps/plugin-deep-link")
        .then(async ({ getCurrent, onOpenUrl }) => {
          const listener = await onOpenUrl((links) =>
            links.forEach((link) => void openLinkRef.current(link)),
          );
          if (disposed) listener();
          else stop = listener;
          const links = await getCurrent();
          if (!disposed)
            links?.forEach((link) => void openLinkRef.current(link));
        })
        .catch(() => setStatus("内容链接监听不可用，可粘贴链接打开。"));
    return () => {
      disposed = true;
      stop?.();
      document.removeEventListener("click", click);
    };
  }, []);
  async function perform<T>(action: () => Promise<T>, rethrow = false, boardOnly = false): Promise<T | undefined> {
    const operation = editQueue.current.catch(() => undefined).then(async () => {
      if (!active()) throw new Error("账号已切换，请重新打开。");
      setStatus("保存中…");
      try {
        const result = await action();
        await (boardOnly ? refreshBoard() : refresh());
        if (active()) setStatus("已保存到本机");
        return result;
      } catch (e) {
        if (active()) setStatus(e instanceof Error ? e.message : "保存失败，请重试。");
        throw e;
      }
    });
    editQueue.current = operation;
    try { return await operation; } catch (error) { if (rethrow) throw error; return undefined; }
  }
  async function currentBoardFor(placement?: Placement) {
    const current = boardRef.current;
    if (!current || (placement && current.objectId !== placement.boardId)) throw new Error("白板已关闭或切换，请重新打开。");
    return repository.resolveLatest(current.objectId);
  }
  async function currentPlacement(p: Placement) {
    const current = (await repository.listPlacements(p.boardId)).find((item) => item.placementId === p.placementId);
    const local = localLayoutRevisions.current.get(p.placementId);
    if (!current || (current.revision !== p.revision && !(local?.has(current.revision) && local.has(p.revision))))
      throw new ObjectStoreError("revision_conflict", "卡片已在其他位置修改，请重新选择后重试。");
    return current;
  }
  async function rememberLayoutChange(before: Placement[], boardRevision: string) {
    const next = await repository.listPlacements(before[0].boardId);
    if ((await repository.resolveLatest(before[0].boardId)).revision !== boardRevision) return;
    for (const item of before) {
      const updated = next.find((p) => p.placementId === item.placementId);
      if (!updated) continue;
      const revisions = localLayoutRevisions.current.get(item.placementId) ?? new Set<string>();
      revisions.add(item.revision); revisions.add(updated.revision);
      // Retain only a small recent chain for rapid keyboard / pointer operations.
      if (revisions.size > 64) revisions.delete(revisions.values().next().value!);
      localLayoutRevisions.current.set(item.placementId, revisions);
    }
  }
  async function ensureBoard() {
    if (boardRef.current)
      return repository.resolveLatest(boardRef.current.objectId);
    const existing = await repository.findBoard();
    const lastTrashed = existing ? undefined : await repository.findBoard("archived");
    const next =
      existing ??
      (await repository.create(
        {
          kind: "workspace.board",
          title: "研究白板",
          content: { schema: "liteasy.board/v1", payload: { description: "" } },
        },
        lastTrashed ? `default-research-board:${lastTrashed.revision}` : "default-research-board",
      ));
    boardRef.current = next;
    if (active()) setBoard(next);
    return next;
  }
  async function documentHash(paper: Paper) {
    if (!paper.sourcePath || !latest.current.readPaperBytes)
      return paper.contentHash;
    if (/^https?:/i.test(paper.sourcePath)) return paper.contentHash;
    const bytes = await latest.current.readPaperBytes(paper.sourcePath);
    const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
    return Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  async function pdfDraft(
    selection: PdfCaptureInput,
  ): Promise<ObjectDraft & { kind: "content.fragment" }> {
    const paper = latest.current
      .getPapers()
      .find((p) => p.id === selection.paper.id);
    if (!paper) throw new Error("来源文献在当前账号不可用。");
    const hash = await documentHash(paper);
    const sourceDraft: ObjectDraft = {
      kind: "source.document",
      title: paper.title,
      content: {
        schema: "liteasy.source-document/v1",
        payload: {
          paperId: paper.id,
          literatureId: paper.literature?.literatureId,
          documentHash: hash,
          text: paper.title,
          availability: "local",
          legacyKey: paper.id,
        },
      },
    };
    let source = await repository.legacy(`paper-${paper.id}`, sourceDraft);
    // A capture must not replace an existing full-text representation with metadata.
    // A verified change of PDF bytes, however, needs a new source version.
    if (source.kind === "source.document" && hash && source.content.payload.documentHash !== hash) {
      source = await repository.projectLegacy(`paper-${paper.id}`, sourceDraft);
    }
    return {
      kind: "content.fragment",
      title: `${paper.title} · 第 ${selection.page} 页`,
      sourceRefs: [refOf(source)],
      content: {
        schema: "liteasy.fragment/v1",
        payload: {
          text: selection.excerpt,
          partial: false,
          anchors: [
            {
              type: "pdf",
              sourceRef: refOf(source),
              documentHash: hash,
              page: selection.page,
              quote: { exact: selection.excerpt, prefix: "", suffix: "" },
              rects: selection.rects.map((rect) => ({
                x: rect.left / 100,
                y: rect.top / 100,
                width: rect.width / 100,
                height: rect.height / 100,
              })),
              extractor: "liteasy.pdf-text/v1",
              normalization: "liteasy.whitespace/v1",
              precision: hash && selection.rects.length ? "exact" : "page",
              ...(selection.normalizedStart === undefined
                ? {}
                : {
                    range: {
                      start: selection.normalizedStart,
                      end: selection.normalizedStart + selection.excerpt.length,
                    },
                  }),
            },
          ],
        },
      },
    };
  }
  async function messageDraft(
    message: MessageCaptureInput,
  ): Promise<ObjectDraft & { kind: "content.fragment" }> {
    if (!message.text.includes(message.excerpt) || !message.excerpt.trim())
      throw new Error("请选择回答中的有效文字。");
    const hash = await hashText(message.paperAnchors?.length
      ? JSON.stringify({ text: message.text, paperAnchors: message.paperAnchors }) : message.text);
    const source = await repository.legacy(
      `message-${message.messageId}-${hash}`,
      {
        kind: "conversation.message",
        paperAnchors: message.paperAnchors,
        title: message.partial ? "回答（生成中快照）" : "回答",
        content: {
          schema: "liteasy.message/v1",
          payload: {
            messageId: message.messageId,
            blockId: "body",
            text: message.text,
            partial: message.partial,
          },
        },
      },
    );
    const start = message.text.indexOf(message.excerpt);
    return {
      kind: "content.fragment",
      title: `${message.partial ? "未完成回答" : "回答"}摘录`,
      paperAnchors: message.paperAnchors,
      sourceRefs: [refOf(source)],
      content: {
        schema: "liteasy.fragment/v1",
        payload: {
          text: message.excerpt,
          partial: message.partial,
          anchors: [
            {
              type: "text",
              sourceRef: refOf(source),
              blockId: "body",
              quote: {
                exact: message.excerpt,
                prefix: message.text.slice(Math.max(0, start - 32), start),
                suffix: message.text.slice(
                  start + message.excerpt.length,
                  start + message.excerpt.length + 32,
                ),
              },
              range: { start, end: start + message.excerpt.length },
            },
          ],
        },
      },
    };
  }
  async function capture(
    draft: () => Promise<ObjectDraft & { kind: "content.fragment" }>,
    target: "board" | "tray" | "saved",
    operationId: string = crypto.randomUUID(),
  ) {
    const generation = closeGeneration.current;
    const captured = await draft();
    if (!active()) throw new Error("账号已切换。");
    if (target === "tray") {
      const ref = { objectId: `pending-${operationId}`, revision: "pending" };
      pendingFragments.set(ref.objectId, captured);
      addToTray([ref], generation === closeGeneration.current);
      setStatus("已加入对话，提交提问时保存摘录。");
      return [ref];
    }
    const refs = await repository.captureFragment({
      draft: captured,
      boardRef: target === "board" ? refOf(await ensureBoard()) : undefined,
      operationId,
    });
    if (!active()) throw new Error("账号已切换。");
    if (target !== "saved" && generation === closeGeneration.current) setVisible(true);
    await refresh();
    setStatus("已保存到本机");
    return refs;
  }
  function addToTray(refs: ContextRef[], reveal = true) {
    setTray((current) => [
      ...current,
      ...refs
        .filter(
          (ref) =>
            !current.some(
              (item) => JSON.stringify(item.ref) === JSON.stringify(ref),
            ),
        )
        .map((ref) => ({ ref, pinned: false })),
    ]);
    setPreview(undefined);
    if (reveal) setVisible(true);
  }
  async function captureAnnotation(
    selection: PdfAnnotationCaptureInput,
    target: "board" | "tray" | "saved",
    operationId: string = crypto.randomUUID(),
  ) {
    const generation = closeGeneration.current;
    const material = await preparePdfAnnotationCapture(selection);
    const draft = await pdfDraft({
      paper: selection.paper,
      page: selection.annotation.page,
      excerpt: material.quote,
      rects: material.rects,
      normalizedStart: selection.annotation.normalizedStart,
    });
    const assets = await Promise.all(
      Object.entries(material.images).map(async ([key, dataUrl]) => ({
        key,
        asset: await stageDataUrl(dataUrl),
      })),
    );
    draft.title = `${selection.paper.title} · 第 ${selection.annotation.page} 页 · ${selection.annotation.kind === "ink" ? "手绘笔记" : "批注"}`;
    draft.content.payload.text = material.text;
    draft.assets = [
      ...new Map(
        assets.map(({ asset }) => [asset.assetId, assetDescriptor(asset)]),
      ).values(),
    ];
    for (const { key, asset } of assets)
      draft.content.payload.text = draft.content.payload.text
        .split(`attachment:${key}`)
        .join(`attachment:${asset.assetId}`);
    if (!active()) throw new Error("账号已切换。");
    const refs = await repository.captureFragment({
      operationId,
      legacyKey: `pdf-annotation-${selection.paper.id}-${selection.annotation.id}`,
      draft,
      assets: assets.map(({ asset }) => asset),
      boardRef: target === "board" ? refOf(await ensureBoard()) : undefined,
    });
    if (!active()) throw new Error("账号已切换。");
    if (target === "tray") addToTray(refs, false);
    if (target !== "saved" && generation === closeGeneration.current) setVisible(true);
    await refresh();
    setStatus("已保存到本机");
    return refs;
  }
  const resolveLegacyContext = (path: string): Promise<import("../features/object-transfer/contextTransfer").ResourceContextAttachment[]> => resolveLiteasyContext({ path, repository, active,
    resolveResource: (resourcePath) => agentAssets.context(resourcePath),
    artifactScopeId: latest.current.artifactScopeId ?? "device",
    files: createNoteFileService(repository.scopeId, () => latest.current.scopeId),
    getPapers: () => latest.current.getPapers(), getArtifacts: () => latest.current.listLegacyArtifacts?.() ?? Promise.resolve([]),
    capturePapers: (ids) => port.capturePaperContext!(ids),
    captureAnnotation: (selection) => captureAnnotation(selection, "saved"),
    resolveBoard: boardFiles.resolveBoardFile,
  });
  const port: ObjectWorkbenchPort = {
    scopeId: repository.scopeId,
    searchLiteasyPaths: async (query) => (await agentAssets.search({ query })).map((asset) => ({
      title: asset.title, kind: asset.kind, path: asset.path,
    })),
    resolveLiteasyPath: (path) => agentAssets.context(path),
    describeResource: (target, reveal) => describeResourceLocation({ target, reveal, repository, active,
      files: createNoteFileService(repository.scopeId, () => latest.current.scopeId),
      getPapers: () => latest.current.getPapers(), artifactScopeId: latest.current.artifactScopeId ?? "device" }),
    dragNoteFile(file, data) {
      const path = liteasyPath(repository.scopeId, { kind: "external-file", mountId: file.mountId, path: file.path });
      const ticket = tickets.register(async () => (await port.resolveLiteasyPath!(path)).map((attachment) => attachment.ref));
      data.setData(PENDING_CAPTURE_MIME, ticket);
      data.setData("text/plain", path);
      data.effectAllowed = "copy";
    },
    dragBoardFile(file, data) {
      const ticket = tickets.register(async () => [await boardFiles.resolveBoardFile(file)]);
      data.setData(PENDING_CAPTURE_MIME, ticket);
      data.setData("text/plain", file.name);
      data.effectAllowed = "copy";
    },
    openBoardFile: boardFiles.openBoardFile,
    resolveBoardFile: boardFiles.resolveBoardFile,
    serializeBoardFile: boardFiles.serializeBoardFile,
    async reviewAnnotation(selection, signal, systemPrompt) {
      if (signal.aborted || !active()) throw new Error("Review 已取消。");
      const refs = await captureAnnotation(selection, "saved");
      return ask(PDF_ANNOTATION_REVIEW_PROMPT, refs, signal, false, { task: "annotation_review", prompt: getGenerationPrompt("annotation_review", latest.current.getSettings(), systemPrompt) });
    },
    isOpen: visible,
    close,
    async validateCompleteContext(refs, question) {
      const resolved = await resolveContextSnapshot({ repository, refs, purpose: "核对所选范围", question, policy: "balanced", persist: false, active,
        describeSetting: key => describeObjectSetting(key, latest.current.getSettings()) });
      if (resolved.entries.some(entry => entry.coverage && entry.coverage.status !== "full")) throw new Error("所选内容超出本轮预算，无法完整读取。请移除部分内容或选择较小片段后重试。");
    },
    async capturePaperContext(paperIds) {
      const refs: ObjectRef[] = [];
      for (const paperId of [...new Set(paperIds)]) {
        const paper = latest.current.getPapers().find((item) => item.id === paperId);
        if (!paper || !active()) throw new Error("来源文献在当前工作区不可用。");
        const abstract = await paperAbstract(paper);
        if (!active()) throw new Error("账号已切换。");
        const title = paper.literature?.title || paper.title;
        const authors = paper.literature?.authors ?? paper.authors;
        const metadata = [Array.isArray(authors) ? authors.join("、") : authors, paper.literature?.year ?? paper.year].filter(Boolean).join(" · ");
        const source = await repository.projectLegacy(`paper-context-metadata:${paper.id}`, {
          kind: "source.document", title,
          content: { schema: "liteasy.source-document/v1", payload: {
            paperId, legacyKey: `paper-context-metadata:${paper.id}`, availability: "local",
            ...(paper.contentHash ? { documentHash: paper.contentHash } : {}),
            ...(paper.literature?.literatureId ? { literatureId: paper.literature.literatureId } : {}),
            ...(abstract ? { abstractText: abstract } : {}),
            text: [`# ${title}`, metadata, abstract ? `摘要：${abstract}` : "摘要尚未提取。", "此引用仅固定论文题录，正文将在需要时读取。"].filter(Boolean).join("\n\n"),
          } },
        });
        refs.push(refOf(source));
      }
      if (!active()) throw new Error("账号已切换。");
      return refs;
    },
    async capturePaperFulltextContext(paperIds) {
      const refs: ObjectRef[] = [];
      for (const paperId of [...new Set(paperIds)]) {
        const paper = latest.current.getPapers().find((item) => item.id === paperId);
        if (!paper || !active()) throw new Error("来源文献在当前工作区不可用。");
        let fulltext = normalizePaperFulltext(await loadUserPaperArtifact({ artifactKind: "fulltext", paperId }));
        let chunks = latest.current.getImportedChunksForPaperId?.(paperId) ?? [];
        if (!fulltext?.pages.some((page) => page.text.trim()) && !chunks.length && latest.current.ensurePaperImported) {
          await latest.current.ensurePaperImported(paper);
          if (!active()) throw new Error("账号已切换。");
          chunks = latest.current.getImportedChunksForPaperId?.(paperId) ?? [];
          if (!chunks.length) fulltext = normalizePaperFulltext(await loadUserPaperArtifact({ artifactKind: "fulltext", paperId }));
        }
        const grouped = new Map<number, string[]>();
        for (const chunk of chunks) grouped.set(chunk.page, [...(grouped.get(chunk.page) ?? []), chunk.sourceMarkdown || chunk.snippet]);
        const pages = fulltext?.pages.some((page) => page.text.trim()) ? fulltext.pages
          : [...grouped.entries()].sort(([a], [b]) => a - b).map(([page, parts]) => ({ page, text: parts.join("\n\n") }));
        if (!pages.some((page) => page.text.trim()))
          throw new Error(`《${paper.title}》的正文尚未就绪，请完成解析后重试。`);
        const source = await repository.projectLegacy(`paper-${paper.id}`, {
          kind: "source.document", title: paper.title,
          content: { schema: "liteasy.source-document/v1", payload: {
            paperId, legacyKey: paperId, availability: "local", documentHash: await documentHash(paper),
            text: pages.map((page) => `第 ${page.page} 页\n${page.text}`).join("\n\n"),
            pages: pages.map((page) => ({ page: page.page, text: page.text })),
          } },
        });
        refs.push(refOf(source));
      }
      if (!active()) throw new Error("账号已切换。");
      return refs;
    },
    async receiveContextDrop(data) {
      // Read drag data synchronously: browsers protect it once the drop handler returns.
      const ticket = data.getData(PENDING_CAPTURE_MIME);
      const transfer = readObjectTransfer(data);
      const artifactId = data.getData(ARTIFACT_CONTEXT_MIME);
      const asset = readAssetContextTransfer(data, repository.scopeId);
      if (asset?.kind === "path") return port.resolveLiteasyPath!(asset.path);
      if (asset?.kind === "paper-resource") {
        const paper = latest.current.getPapers().find((item) => item.id === asset.paperId);
        if (!paper) throw new Error("来源论文在当前文献库不可用。");
        const projects = createPaperProjectRepository(createObjectStorage(repository.scopeId, () => latest.current.scopeId), repository.scopeId);
        return paperResourceContext({ repository, projects, paper, kind: asset.resourceKind, active });
      }
      let refs = ticket ? await tickets.consume(ticket) : transfer?.refs;
      if (!refs?.length && artifactId) {
        if (artifactId.length > 2048) throw new Error("产物标识无效。");
        const artifact = (await latest.current.listLegacyArtifacts?.())
          ?.find((item) => item.artifactId === artifactId);
        if (!artifact) throw new Error("这份产物在当前账号不可用，请刷新文库后重试。");
        if (!active()) throw new Error("账号已切换。");
        const text = artifactContextText(artifact);
        if (!text.trim()) throw new Error("这份产物尚未生成可添加的正文。");
        const object = await repository.projectLegacy(`artifact-context-${artifactId}`, {
          title: artifact.title,
          paperAnchors: paperAnchorsForArtifact(artifact),
          kind: "artifact.document",
          runId: artifact.agent.runId,
          content: { schema: "liteasy.document/v1", payload: {
            legacyArtifactId: artifactId,
            blocks: [{ blockId: "document", type: "markdown", text, sourceRefs: [] }],
          } },
        });
        refs = [refOf(object)];
      }
      if (!refs?.length) throw new Error("没有可加入对话的内容。");
      return contextAttachments(repository, refs, active);
    },
    async openPaperAnchor(anchor) {
      const request = paperAnchorOpenRequest(anchor);
      if (!active()) throw new Error("账号已切换。");
      if (!request) throw new Error("来源位置未记录，原文摘录仍可阅读。");
      const paper = latest.current.getPapers().find((candidate) => candidate.id === request.paperId);
      if (!paper) throw new Error("来源文献在当前工作区不可用，原文摘录仍可阅读。");
      if (anchor.source.objectRef) await repository.get(anchor.source.objectRef);
      if (anchor.source.documentHash && anchor.source.documentHash !== await documentHash(paper))
        throw new Error("来源版本已变化，原文摘录仍可阅读。");
      if (!active()) throw new Error("账号已切换。");
      latest.current.openEvidence(request);
    },
    async captureArtifactPage(page) {
      if (!page.text.trim()) throw new Error("当前页面还没有可收藏的正文。");
      const sourceRefs: ObjectRef[] = [];
      for (const paperId of page.paperIds) {
        const paper = latest.current.getPapers().find((item) => item.id === paperId);
        if (!paper) throw new Error("来源文献在当前工作区不可用。");
        sourceRefs.push(refOf(await repository.legacy(`paper-${paper.id}`, {
          kind: "source.document", title: paper.title,
          content: { schema: "liteasy.source-document/v1", payload: {
            paperId: paper.id, text: paper.title, availability: "local", legacyKey: paper.id,
          } },
        })));
      }
      if (!active()) throw new Error("账号已切换。");
      const object = await repository.projectLegacy(`artifact-page-${page.artifactId}-${page.pageId}`, {
        kind: "artifact.document", title: page.title, sourceRefs, paperAnchors: page.paperAnchors,
        content: { schema: "liteasy.document/v1", payload: {
          legacyArtifactId: page.artifactId,
          blocks: [{ blockId: page.pageId, type: "markdown", text: page.text, sourceRefs }],
        } },
      });
      await refresh();
      return { ...refOf(object), selectorId: page.pageId };
    },
    captureAnnotation,
    dragAnnotation(selection, data) {
      data.setData(NOTES_REFERENCE_MIME, JSON.stringify({ kind: "pdf-annotation", paperId: selection.paper.id, annotationId: selection.annotation.id }));
      const operationId = crypto.randomUUID();
      const ticket = tickets.register(() =>
        captureAnnotation(selection, "saved", operationId),
      );
      data.setData(PENDING_CAPTURE_MIME, ticket);
      data.setData(
        "text/plain",
        selection.annotation.note || selection.annotation.excerpt || "手绘笔记",
      );
    },
    capturePdf: (selection, target) =>
      capture(() => pdfDraft(selection), target),
    captureMessage: (message, target) =>
      capture(() => messageDraft(message), target),
    dragPdf(selection, data) {
      const operationId = crypto.randomUUID();
      const ticket = tickets.register(() =>
        capture(() => pdfDraft(selection), "saved", operationId),
      );
      data.setData(PENDING_CAPTURE_MIME, ticket);
      data.setData("text/plain", selection.excerpt);
    },
    dragMessage(message, data) {
      const operationId = crypto.randomUUID();
      const ticket = tickets.register(() =>
        capture(() => messageDraft(message), "saved", operationId),
      );
      data.setData(PENDING_CAPTURE_MIME, ticket);
      data.setData("text/plain", message.excerpt);
    },
    explain(ref) {
      setTray([{ ref, pinned: false }]);
      setPreview(undefined);
      setVisible(true);
    },
    async openLegacyBoard(paper, snapshot, key) {
      const generation = closeGeneration.current;
      if (
        !latest.current
          .getPapers()
          .some((candidate) => candidate.id === paper.id)
      )
        throw new Error("来源文献在当前账号不可用。");
      const assets = new Map<string, StagedObjectAsset>();
      const nodes = await Promise.all(
        snapshot.nodes.map(async (node) => {
          let draft: ObjectDraft;
          if (node.kind === "image") {
            const asset = await stageDataUrl(node.content.dataUrl);
            assets.set(asset.assetId, asset);
            draft = {
              kind: "content.note",
              title: node.content.alt || "图片",
              assets: [assetDescriptor(asset)],
              content: {
                schema: "liteasy.note/v1",
                payload: {
                  text: node.content.alt,
                  origin: "external",
                  assetIds: [asset.assetId],
                },
              },
            };
          } else if (
            node.kind === "markdown" &&
            node.source?.type === "pdf" &&
            node.source.page &&
            node.source.excerpt &&
            node.source.excerpt === node.content.markdown
          ) {
            const sourcePaper = latest.current
              .getPapers()
              .find(
                (p) => p.id === (node.source as { paperId: string }).paperId,
              );
            if (!sourcePaper)
              throw new Error("旧摘录来源不可用，原白板快照保持不变。");
            const fragment = await pdfDraft({
              paper: sourcePaper,
              page: node.source.page,
              excerpt: node.source.excerpt,
              rects: [],
            });
            for (const anchor of fragment.content.payload.anchors)
              if (anchor.type === "pdf") anchor.precision = "page";
            draft = fragment;
          } else {
            const text =
              node.kind === "markdown"
                ? node.content.markdown
                : node.content.title;
            draft = {
              kind: "content.note",
              title: text.slice(0, 80) || "旧白板内容",
              content: {
                schema: "liteasy.note/v1",
                payload: { text, origin: "external" },
              },
            };
          }
          return {
            legacyId: node.id,
            draft,
            position: node.position,
            size: node.size,
          };
        }),
      );
      const next = await repository.migrateBoard({
        key: await hashText(key),
        snapshot: {
          originalStorageKey: key,
          sha256: await hashText(JSON.stringify(snapshot)),
          schemaVersion: 1,
        },
        title: `${paper.title} · 白板`,
        paperId: paper.id,
        nodes,
        edges: snapshot.edges,
        assets: [...assets.values()],
      });
      boardRef.current = next;
      setBoard(next);
      if (generation === closeGeneration.current) setVisible(true);
      await refresh();
      setStatus("旧白板已迁移并保存；原快照保留。旧摘录仅定位到页。");
    },
    open() {
      setVisible(true);
    },
  };
  async function resolveContext(request: SubmitAgentTurnRequest) {
    const refs: ContextRef[] = [];
    for (const ref of request.contextRefs ?? []) {
      if (!request.input.artifactType || !("objectId" in ref) || ref.selectorId) { refs.push(ref); continue; }
      const source = await repository.get(ref);
      if (source.kind !== "source.document" || !isPaperMetadataReference(source)) { refs.push(ref); continue; }
      const paper = latest.current.getPapers().find((item) => item.id === source.content.payload.paperId);
      if (!paper || !active()) throw new Error("来源论文在当前工作区不可用。");
      const hash = source.content.payload.documentHash;
      if (hash && paper.contentHash !== hash) throw new Error("论文文件版本已变化，请重新添加论文。");
      const fullRefs = await port.capturePaperFulltextContext!([paper.id]);
      if (hash) {
        const captured = await repository.get(fullRefs[0]);
        if (captured.kind !== "source.document" || captured.content.payload.documentHash !== hash) throw new Error("论文文件版本已变化，请重新添加论文。");
      }
      refs.push(...fullRefs);
    }
    return resolveContextSnapshot({
      repository,
      refs,
      pinnedRefs: isolatedContextSessions.current.has(request.sessionId) ? [] : tray
        .filter((entry) => entry.pinned)
        .map((entry) => entry.ref),
      purpose: request.contextPurpose ?? "解释所选内容",
      policy: "balanced",
      question: request.input.message,
      active,
      describeSetting: (key) =>
        describeObjectSetting(key, latest.current.getSettings()),
    });
  }
  async function ask(
    question: string,
    refs = tray.map((item) => item.ref),
    signal?: AbortSignal,
    updateWorkbench = true,
    generation?: { task: import("../features/ai-prompts/generationPrompts").GenerationPromptTask; prompt: string },
  ) {
    if (!question.trim() || refs.length === 0)
      throw new Error("请加入内容并输入问题。");
    const api = latest.current.getApi();
    const capability = await api.listCapabilities();
    if (
      !capability.ok ||
      !capability.data.some((c) => c.actionId === "context.resolve")
    )
      throw new Error("当前服务不支持所选内容，请更新服务后重试。");
    if (signal?.aborted || !active()) throw new Error("提问已取消。");
    const materialized: ContextRef[] = [];
    for (const ref of refs) {
      const draft =
        "objectId" in ref ? pendingFragments.get(ref.objectId) : undefined;
      if (draft && "objectId" in ref) {
        const [saved] = await repository.captureFragment({
          draft,
          operationId: ref.objectId,
        });
        materialized.push(saved);
        setTray((current) =>
          current.map((item) =>
            "objectId" in item.ref && item.ref.objectId === ref.objectId
              ? { ...item, ref: saved }
              : item,
          ),
        );
      } else materialized.push(ref);
    }
    refs = materialized;
    if (signal?.aborted || !active()) throw new Error("提问已取消。");
    const session = await api.createSession({
      consumer: "frontend",
      principalId: repository.scopeId,
    });
    if (!session.ok) throw new Error(session.error.message);
    const pendingSession = { api, sessionId: session.data.sessionId };
    if (!updateWorkbench) isolatedContextSessions.current.add(session.data.sessionId);
    pending.current.add(pendingSession);
    const cancel = () => {
      void api.closeSession(pendingSession.sessionId);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (signal?.aborted || !active()) {
        cancel();
        throw new Error("提问已取消。");
      }
      const run = await api.submitTurn({
        sessionId: session.data.sessionId,
        idempotencyKey: crypto.randomUUID(),
        input: { message: question, mode: "qa", ...(generation ? { systemPrompt: generation.prompt } : {}) },
        contextRefs: refs,
        contextPurpose: question,
      });
      if (!active() || signal?.aborted) throw new Error("提问已取消。");
      if (!run.ok) throw new Error(run.error.message);
      if (run.data.status !== "completed") {
        const failure = run.data.events.find((e) => e.type === "run.failed");
        throw new Error(
          failure && "message" in failure
            ? failure.message
            : "提问已取消或未完成。",
        );
      }
      const output = run.data.events
        .filter((e) => e.type === "assistant.message")
        .pop();
      if (!output || output.type !== "assistant.message")
        throw new Error("没有可保存的回答。");
      await repository.saveRunRecord(run.data);
      if (!active() || signal?.aborted) throw new Error("提问已取消。");
      if (updateWorkbench) {
        setAnswer({ text: output.message, run: run.data });
        setPreview(run.data.contextSnapshot);
        setTray((current) => current.filter((item) => item.pinned));
      }
      return output.message;
    } finally {
      signal?.removeEventListener("abort", cancel);
      pending.current.delete(pendingSession);
      isolatedContextSessions.current.delete(session.data.sessionId);
      await api.closeSession(session.data.sessionId);
    }
  }
  const abortRef = useRef<AbortController>();
  async function submit(question: string, systemPrompt?: string) {
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    setAnswer(undefined);
    setStatus("正在回答…");
    try {
      await ask(question, undefined, abort.signal, true, { task: "assistant", prompt: getGenerationPrompt("assistant", latest.current.getSettings(), systemPrompt) });
      if (active()) setStatus("回答已完成，可保存为产物。");
    } catch (e) {
      if (active()) setStatus(String((e as Error).message));
    } finally {
      if (active()) setBusy(false);
    }
  }
  async function openSource(object: ObjectEnvelope) {
    if (object.kind !== "content.fragment") return;
    const anchor = object.content.payload.anchors[0];
    const source = await repository.get(anchor.sourceRef);
    if (source.kind !== "source.document" || anchor.type !== "pdf") {
      setStatus("来源回答已保留，可在来源详情中阅读。");
      return source;
    }
    const paper = latest.current
      .getPapers()
      .find((p) => p.id === source.content.payload.paperId);
    if (!paper) throw new Error("来源文献不可用，摘录已保留。");
    const currentHash = await documentHash(paper);
    if (anchor.documentHash && anchor.documentHash !== currentHash)
      throw new Error("来源版本已变化，摘录已保留。");
    const fulltext = normalizePaperFulltext(
      await loadUserPaperArtifact({
        artifactKind: "fulltext",
        paperId: paper.id,
      }),
    );
    const fullPage = fulltext?.pages.find(
      (page) => page.page === anchor.page,
    )?.text;
    const resolution = resolveObjectAnchor(anchor, {
      ref: anchor.sourceRef,
      documentHash: currentHash,
      page: anchor.page,
      text: (fullPage ?? "").replace(/\s+/g, " ").trim(),
    });
    latest.current.openEvidence({
      paperId: paper.id,
      page: anchor.page,
      evidenceId: object.objectId,
      quote: resolution.status === "resolved" ? anchor.quote.exact : "",
    });
    setStatus(
      resolution.status === "resolved" ? "已打开来源。" : resolution.reason,
    );
    return source;
  }
  const assetContextResolver = useRef(resolveLegacyContext);
  assetContextResolver.current = resolveLegacyContext;
  const agentAssets = useMemo(() => createWorkspaceAgentAssetService({
    resourceTypes: [quickAskPresetResourceType({ settings: createSettingsStore().quickAsk(repository.scopeId, active), objects: repository, active })],
    typeFactories: isTauri() ? [objects => researchResourceType({ host: createResearchHostClient(repository.scopeId, active), scope: repository.scopeId, active, objects })] : [],
    repository,
    active,
    artifactScopeId: latest.current.artifactScopeId ?? "device",
    files: createNoteFileService(repository.scopeId, () => latest.current.scopeId),
    projects: createPaperProjectRepository(createObjectStorage(repository.scopeId, () => latest.current.scopeId), repository.scopeId),
    getPapers: () => latest.current.getPapers(),
    getArtifacts: () => latest.current.listLegacyArtifacts?.() ?? Promise.resolve([]),
    getArtifactTitles: () => latest.current.getArtifactTitles?.() ?? [],
    getPaperAbstract: paperAbstract,
    resolveContext: (path) => assetContextResolver.current(path),
    readPaper: async (paper, options) => {
      const readAvailable = async () => {
        options.signal?.throwIfAborted();
        if (!active()) throw new Error("账号已切换。");
        const chunks = latest.current.getImportedChunksForPaperId?.(paper.id) ?? [];
        if (chunks.length) return paperReferenceText({ paperId: paper.id, documentHash: paper.contentHash,
          notice: `已保存的解析片段，覆盖页码：${[...new Set(chunks.map((chunk) => chunk.page))].sort((a, b) => a - b).join("、")}。仅代表以下已解析内容，不能据此确认全文覆盖。`,
          pages: chunks.map((chunk) => ({ page: chunk.page, text: chunk.sourceMarkdown || chunk.snippet })) });
        const fulltext = normalizePaperFulltext(await loadUserPaperArtifact({ artifactKind: "fulltext", paperId: paper.id }));
        if (!active()) throw new Error("账号已切换。");
        options.signal?.throwIfAborted();
        if (fulltext?.pages.some((page) => page.text.trim())) return paperReferenceText({ paperId: paper.id, documentHash: paper.contentHash,
          notice: `阅读器已缓存页码：${fulltext.pages.map((page) => page.page).join("、")}。论文总页数未知，不能将缓存视为完整全文。`,
          pages: fulltext.pages.map((page) => ({ page: page.page, text: page.text })) });
      };
      const ready = await readAvailable();
      if (ready) return ready;
      if (options.preparation !== "cached" && latest.current.ensurePaperImported) {
        await latest.current.ensurePaperImported(paper, options.signal);
        const imported = await readAvailable();
        if (imported) return imported;
      }
      throw new Error(`《${paper.title}》正文尚未就绪，请在阅读器完成解析后重试。`);
    },
  }), [repository]);
  return {
    ...boardFiles,
    listTrashedBoards: async () => {
      const boards: ObjectEnvelope[] = [];
      let cursor: string | undefined;
      do {
        const page = await repository.search("", cursor, undefined, "archived");
        boards.push(...page.objects.filter((object) => object.kind === "workspace.board"));
        cursor = page.cursor;
      } while (cursor);
      return boards;
    },
    extensions,
    agentAssets,
    compileBoardReport: async (options: Partial<import("../features/document-export/documentExport.types").ExportOptions>, signal?: AbortSignal) => { if (!board) throw new Error("请先选择白板。"); const generation = getAccountSessionGeneration(); const document = await compileBoardDocument(board, repository, { options, signal, assets: agentAssets, blockRegistry: extensions.snapshot.registry, active: () => generation === getAccountSessionGeneration() }); document.sessionGeneration = generation; return document; },
    exportBoardBundle: async () => { if (!board) throw new Error("请先选择白板。"); return createCanvasArchive(board, repository, agentAssets); },
    repository,
    port,
    opened,
    openLink,
    closeOpened: () => setOpened(undefined),
    captureQuickAsk: async (
      request: import("../features/pdf/pdfQuickAsk").PdfQuickAskRequest,
    ) => {
      if (!request.pageText.trim() || !request.abstractText.trim())
        throw new Error("当前页与摘要尚未就绪，请完成解析后重试。");
      const paper = latest.current
        .getPapers()
        .find((p) => p.id === request.paper.id);
      if (!paper || request.signal.aborted)
        throw new Error("来源不可用或提问已取消。");
      const hash = await documentHash(paper);
      const source = await repository.projectLegacy(`paper-${paper.id}`, {
        kind: "source.document",
        title: paper.title,
        content: {
          schema: "liteasy.source-document/v1",
          payload: {
            paperId: paper.id,
            literatureId: paper.literature?.literatureId,
            documentHash: hash,
            text: paper.title,
            availability: "local",
            legacyKey: paper.id,
            pages: [{ page: request.page, text: request.pageText }],
            abstractText: request.abstractText,
          },
        },
      });
      const sourceRef = refOf(source);
      const refs = await repository.captureFragment({
        operationId: crypto.randomUUID(),
        draft: {
          kind: "content.fragment",
          title: `${paper.title} · 第 ${request.page} 页`,
          sourceRefs: [sourceRef],
          content: {
            schema: "liteasy.fragment/v1",
            payload: {
              text: request.excerpt,
              partial: false,
              anchors: [
                {
                  type: "pdf",
                  sourceRef,
                  documentHash: hash,
                  page: request.page,
                  quote: { exact: request.excerpt, prefix: "", suffix: "" },
                  rects: [],
                  extractor: "liteasy.pdf-text/v1",
                  normalization: "liteasy.whitespace/v1",
                  precision: hash ? "exact" : "page",
                },
              ],
            },
          },
        },
      });
      return [
        ...refs,
        { ...sourceRef, selectorId: `page:${request.page}` },
        { ...sourceRef, selectorId: "abstract" },
      ];
    },
    importLegacyArtifacts: () =>
      perform(async () => {
        const results = (await latest.current.listLegacyArtifacts?.()) ?? [];
        for (const result of results) {
          if (
            result.version !== "liteasy.agent-artifact/v1" ||
            result.agent.status !== "completed"
          )
            continue;
          const sourceRefs: ObjectRef[] = [];
          for (const reference of result.papers) {
            const paper = latest.current
              .getPapers()
              .find((p) => p.id === reference.id);
            const source = await repository.projectLegacy(
              `paper-${reference.id}`,
              {
                kind: "source.document",
                title: paper?.title ?? reference.title,
                content: {
                  schema: "liteasy.source-document/v1",
                  payload: {
                    paperId: reference.id,
                    legacyKey: reference.id,
                    literatureId: paper?.literature?.literatureId,
                    documentHash: paper ? await documentHash(paper) : undefined,
                    text: paper?.title ?? reference.title,
                    availability: paper ? "local" : "unavailable",
                  },
                },
              },
            );
            sourceRefs.push(refOf(source));
          }
          await repository.projectLegacy(`artifact-${result.artifactId}`, {
            title: result.title,
            kind: "artifact.document",
            runId: result.agent.runId,
            sourceRefs,
            content: {
              schema: "liteasy.document/v1",
              payload: {
                legacyArtifactId: result.artifactId,
                blocks: [
                  {
                    blockId: `legacy-${result.artifactId}`,
                    type: "markdown",
                    text: result.answer,
                    sourceRefs,
                  },
                ],
              },
            },
          });
        }
      }),
    visible,
    setVisible: (next: boolean) => (next ? setVisible(true) : close()),
    objects,
    board,
    placements,
    tray,
    preview,
    answer,
    status,
    busy,
    setStatus,
    refresh,
    perform,
    resolveContext,
    ask,
    submit,
    addToTray,
    cancel: () => abortRef.current?.abort(),
    setTray: (
      update: import("react").SetStateAction<
        Array<{ ref: ContextRef; pinned: boolean }>
      >,
    ) => {
      setTray(update);
      setPreview(undefined);
    },
    contextTitle: (ref: ContextRef) =>
      "objectId" in ref
        ? (pendingFragments.get(ref.objectId)?.title ??
          objects.find((object) => object.objectId === ref.objectId)?.title ??
          "已保存内容")
        : ref.type === "setting"
          ? "设置说明"
          : "错误说明",
    previewContext: async () => {
      try {
        const snapshot: ContextSnapshot = {
          snapshotId: crypto.randomUUID(),
          scopeId: repository.scopeId,
          purpose: "预览",
          createdAt: new Date().toISOString(),
          entries: [],
          tokens: 0,
        };
        for (const item of tray) {
          const draft =
            "objectId" in item.ref
              ? pendingFragments.get(item.ref.objectId)
              : undefined;
          if (draft) {
            const text = draft.content.payload.text;
            const tokens = Math.ceil(new TextEncoder().encode(text).length / 3);
            snapshot.entries.push({
              ref: item.ref,
              title: draft.title,
              text,
              tokens,
              sha256: await hashText(text),
              origin: item.pinned ? "pinned" : "explicit",
              trustLabel: draft.content.payload.anchors.some(
                (anchor) => anchor.type === "text",
              )
                ? "derived"
                : "source",
              extractor: "liteasy.text/v1",
            });
            snapshot.tokens += tokens;
          } else {
            const resolved = await resolveContextSnapshot({
              repository,
              refs: [item.ref],
              purpose: "预览",
              persist: false,
              describeSetting: (key) =>
                describeObjectSetting(key, latest.current.getSettings()),
            });
            snapshot.entries.push(
              ...resolved.entries.map((entry) => ({
                ...entry,
                origin: item.pinned
                  ? ("pinned" as const)
                  : ("explicit" as const),
              })),
            );
            snapshot.tokens += resolved.tokens;
          }
        }
        if (snapshot.tokens > 6000)
          throw new Error("所选内容超出本轮预算，请移除部分内容或分段提问。");
        if (active()) setPreview(snapshot);
      } catch (e) {
        if (active()) setStatus((e as Error).message);
      }
    },
    selectBoard,
    focusPlacement,
    connect: (from: Placement, fromSide: BoardSide, to: Placement, toSide: BoardSide) =>
      perform(async () => {
        const current = await currentBoardFor(from);
        return repository.connectPlacements({ boardRef: refOf(current),
          from: { placementId: from.placementId, revision: from.revision, side: fromSide },
          to: { placementId: to.placementId, revision: to.revision, side: toSide },
          operationId: crypto.randomUUID() });
      }, true, true),
    removeConnection: (edgeId: string) => perform(async () => {
      const current = await currentBoardFor();
      return repository.removeConnection(refOf(current), edgeId);
    }, true, true),
    createBoard: (title: string, rethrow = false) =>
      perform(async () => {
        const object = await repository.create({
          title,
          kind: "workspace.board",
          content: { schema: "liteasy.board/v1", payload: { description: "" } },
        });
        boardRef.current = object;
      }, rethrow),
    createNote: (text: string, position?: Placement["position"]) =>
      perform(async () => {
        const board = await ensureBoard();
        return repository.createAndPlace({
          position,
          operationId: crypto.randomUUID(),
          boardRef: refOf(board),
          draft: {
            kind: "content.note",
            title: text.slice(0, 40) || "笔记",
            content: {
              schema: "liteasy.note/v1",
              payload: { text, origin: "user" },
            },
          },
        });
      }, false, true),
    place: (refs: ObjectRef[]) =>
      perform(async () => {
        const board = await ensureBoard();
        await repository.applyBoardPatch({
          boardRef: refOf(board),
          operationId: crypto.randomUUID(),
          add: refs,
        });
      }, false, true),
    removePlacement: (placementId: string) =>
      perform(async () => {
        const board = await ensureBoard();
        await repository.applyBoardPatch({
          boardRef: refOf(board),
          operationId: crypto.randomUUID(),
          remove: [placementId],
        });
      }, false, true),
    restoreLayout: (direction: "undo" | "redo") => perform(async () => {
      const board = await currentBoardFor();
      await repository.restoreBoardLayout(refOf(board), direction, crypto.randomUUID());
    }, true, true),
    move: (p: Placement, position: Placement["position"], selection?: string[]) => {
      if (p.position.x === position.x && p.position.y === position.y) return Promise.resolve();
      return perform(async () => {
        const board = await currentBoardFor(p);
        const current = await currentPlacement(p);
        const [binding, presentation, items] = await Promise.all([
          repository.getBoardFileBinding<BoardFileBinding>(board.objectId),
          repository.getBlockPresentation(board.objectId, p.placementId), repository.listPlacements(board.objectId),
        ]);
        const selected = new Set(selection?.includes(p.placementId) ? selection : [p.placementId]);
        const groups = items.filter((item) => selected.has(item.placementId) &&
          (binding?.document.nodes.find((node) => node.id === item.placementId)?.type === "group" || (item.placementId === p.placementId && presentation.value.group)));
        const moved = items.filter((item) => selected.has(item.placementId) || groups.some((group) =>
          item.position.x >= group.position.x && item.position.y >= group.position.y &&
          item.position.x + item.size.width <= group.position.x + group.size.width && item.position.y + item.size.height <= group.position.y + group.size.height));
        const dx = Math.max(position.x - p.position.x, -Math.min(...moved.map((item) => item.position.x)));
        const dy = Math.max(position.y - p.position.y, -Math.min(...moved.map((item) => item.position.y)));
        const written = await repository.applyBoardPatch({ boardRef: refOf(board), operationId: crypto.randomUUID(),
          move: moved.map((item) => ({ placementId: item.placementId, revision: item.placementId === p.placementId ? current.revision : item.revision,
            position: { x: item.position.x + dx, y: item.position.y + dy } })) });
        await rememberLayoutChange(moved, written[0].revision);
      }, true, true);
    },
    resize: (p: Placement, geometry: Pick<Placement, "position" | "size">) => {
      if (JSON.stringify({ position: p.position, size: p.size }) === JSON.stringify(geometry)) return Promise.resolve();
      return perform(async () => {
        const board = await currentBoardFor(p), current = await currentPlacement(p);
        const adjusted = { position: { x: current.position.x + geometry.position.x - p.position.x, y: current.position.y + geometry.position.y - p.position.y },
          size: { width: current.size.width + geometry.size.width - p.size.width, height: current.size.height + geometry.size.height - p.size.height } };
        const written = await repository.applyBoardPatch({ boardRef: refOf(board), operationId: crypto.randomUUID(), resize: [{ placementId: p.placementId, revision: current.revision, ...adjusted }] });
        await rememberLayoutChange([current], written[0].revision);
      }, true, true);
    },
    editPlacement: (p: Placement, text: string, structured?: import("../features/objects/visualBlock.types").StructuredBlock) =>
      perform(async () => {
        const board = await currentBoardFor(p);
        return repository.editPlacement({
          boardRef: refOf(board),
          placement: await currentPlacement(p),
          structured,
          text,
          operationId: crypto.randomUUID(),
        });
      }, true, true),
    drop: async (data: DataTransfer) => {
      const ticket = data.getData(PENDING_CAPTURE_MIME);
      const transfer = readObjectTransfer(data);
      const text = data.getData("text/plain");
      const file = Array.from(data.files ?? []).find((file) =>
        file.type.startsWith("image/"),
      );
      await perform(async () => {
        if (ticket) {
          const refs = await tickets.consume(ticket);
          const target = await ensureBoard();
          await repository.applyBoardPatch({
            boardRef: refOf(target), operationId: `${ticket}-place`, add: refs,
          });
          return;
        }
        const board = await ensureBoard();
        if (transfer) {
          const refs =
            transfer.mode === "copy"
              ? await Promise.all(
                  transfer.refs.map(async (ref, index) =>
                    refOf(
                      await repository.copy(
                        ref,
                        `${transfer.transferId}-copy-${index}`,
                      ),
                    ),
                  ),
                )
              : transfer.refs;
          await repository.applyBoardPatch({
            boardRef: refOf(board),
            operationId: transfer.transferId,
            add: refs,
          });
        } else if (file) {
          const asset = await stageImage(
            new Uint8Array(await file.arrayBuffer()),
            file.type,
          );
          await repository.createAndPlace({
            boardRef: refOf(board),
            operationId: crypto.randomUUID(),
            assets: [asset],
            draft: {
              kind: "content.note",
              title: file.name || "粘贴的图片",
              assets: [assetDescriptor(asset)],
              content: {
                schema: "liteasy.note/v1",
                payload: {
                  text: "",
                  origin: "external",
                  assetIds: [asset.assetId],
                },
              },
            },
          });
        } else if (text.trim()) {
          await repository.createAndPlace({
            boardRef: refOf(board),
            operationId: crypto.randomUUID(),
            draft: {
              kind: "content.note",
              title: text.slice(0, 40),
              content: {
                schema: "liteasy.note/v1",
                payload: { text, origin: "external" },
              },
            },
          });
        } else throw new Error("请拖入摘录或粘贴文字。");
      }, false, true);
    },
    saveAnswer: () =>
      perform(async () => {
        if (!answer || answer.run.status !== "completed")
          throw new Error("回答尚未完成。");
        const refs =
          answer.run.contextRefs?.filter(
            (ref): ref is ObjectRef => "objectId" in ref,
          ) ?? [];
        return repository.create(
          {
            title: answer.run.input.message.slice(0, 80),
            kind: "artifact.document",
            runId: answer.run.runId,
            contextSnapshotId: answer.run.contextSnapshotId,
            sourceRefs: refs,
            content: {
              schema: "liteasy.document/v1",
              payload: {
                blocks: [
                  {
                    blockId: `answer-${answer.run.runId}`,
                    type: "markdown",
                    text: answer.text,
                    sourceRefs: refs,
                  },
                ],
              },
            },
          },
          `save-answer-${answer.run.runId}`,
        );
      }),
    openSource,
  };
}
export type ObjectWorkbenchController = ReturnType<
  typeof useObjectWorkbenchController
>;
