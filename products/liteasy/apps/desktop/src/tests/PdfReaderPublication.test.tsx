import { pdfAnnotationAction, editExpandedPdfAnnotationNote } from "./fixtures/renderWithPdfAnnotations";
import { renderWithPdfAnnotations } from "./fixtures/renderWithPdfAnnotations";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import {
  collectPdfLiteratureHints,
  PdfReader
} from "../app/features/pdf/PdfReader";
import {
  pdfAnnotationStorageKey,
  loadPdfAnnotations,
  savePdfAnnotations,
  type PdfAnnotationPublication,
  type PdfAnnotationV2
} from "../app/features/pdf/pdfAnnotationStorage";
import { resolvePaperIdentity } from "../app/features/paper-identity/paperIdentity";
import type { Paper } from "../app/features/workspace/workspace.types";
import type { PublicationActorBinding } from "../app/features/forum/publicationActorBinding";

const paper: Paper = {
  doi: "10.1000/reader",
  id: "paper-publication",
  sourcePath: "/papers/publication.pdf",
  title: "Direct Annotation Publication"
};

function publicationAnnotation(
  publication: PdfAnnotationPublication = {
    desiredVisibility: "private",
    state: "not_published"
  }
): PdfAnnotationV2 {
  return {
    createdAt: "2026-08-10T00:00:00.000Z",
    excerpt: "Publication evidence",
    id: "annotation-1",
    kind: "note",
    note: "Initial note",
    page: 1,
    paperIdentity: resolvePaperIdentity(paper),
    publication,
    rects: [{ height: 2, left: 20, top: 20, width: 30 }],
    revision: 1,
    text: "注释",
    updatedAt: "2026-08-10T00:00:00.000Z"
  };
}

function renderStoredAnnotation(
  annotation: PdfAnnotationV2,
  onChangeAnnotationPublication = vi.fn(async ({ operation }: { operation: string }) => ({
    desiredVisibility: operation === "retract" ? "private" as const : "public" as const,
    ...(operation === "retract" ? {} : { remoteAnnotationId: "remote-1", remoteRevision: 2 }),
    state: operation === "retract" ? "not_published" as const : "published" as const
  })),
  loadLiteratureHints?: typeof collectPdfLiteratureHints
) {
  savePdfAnnotations(pdfAnnotationStorageKey(paper), [annotation]);
  renderWithPdfAnnotations(
    <PdfReader
      loadLiteratureHints={loadLiteratureHints}
      onChangeAnnotationPublication={onChangeAnnotationPublication}
      selectedPapers={[paper]}
      zoom={100}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: `展开批注：${annotation.excerpt}` }));
  return onChangeAnnotationPublication;
}

function publicationToggle(excerpt = "Publication evidence", kind = "注释", page = 1) {
  return pdfAnnotationAction(excerpt, /^(公开到论坛|从论坛撤回)$/, kind);
}

function makeRect() {
  return {
    bottom: 240,
    height: 20,
    left: 180,
    right: 340,
    toJSON: () => ({}),
    top: 220,
    width: 160,
    x: 180,
    y: 220
  } as DOMRect;
}

function selectPdfText(text: string) {
  const textLayer = document.querySelector(".pdf-text-layer");
  if (!textLayer) throw new Error("Expected PDF text layer");
  const span = document.createElement("span");
  span.textContent = text;
  textLayer.append(span);
  const rect = makeRect();
  vi.spyOn(window, "getSelection").mockReturnValue({
    getRangeAt: () => ({
      commonAncestorContainer: span.firstChild!,
      getBoundingClientRect: () => rect,
      getClientRects: () => ({ 0: rect, item: () => rect, length: 1 }),
    }) as unknown as Range,
    rangeCount: 1,
    removeAllRanges: vi.fn(),
    toString: () => text
  } as unknown as Selection);
  fireEvent.mouseUp(screen.getByLabelText("PDF 页面滚动区"));
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

test.each(["高亮", "划线"])("creates %s privately by default", async (command) => {
  const onChangeAnnotationPublication = vi.fn();
  renderWithPdfAnnotations(
    <PdfReader
      onChangeAnnotationPublication={onChangeAnnotationPublication}
      selectedPapers={[paper]}
      zoom={100}
    />
  );

  expect(screen.queryByRole("button", { name: "发到论坛" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "立即同步" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "批注选项" }));
  expect(screen.getByRole("checkbox", { name: "新批注自动公开到论坛" })).not.toBeChecked();
  selectPdfText(`private ${command}`);
  await userEvent.click(within(screen.getByLabelText("选中文本批注菜单")).getByRole("button", { name: command }));

  expect(publicationToggle(`private ${command}`, command)).toHaveTextContent("公开到论坛");
  expect(onChangeAnnotationPublication).not.toHaveBeenCalled();
  await waitFor(() => expect(window.localStorage.getItem(pdfAnnotationStorageKey(paper)!))
    .toContain('"desiredVisibility":"private"'));
});

test("does not auto-publish a duplicate selection that was not saved locally", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn(async () => ({
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-duplicate",
    remoteRevision: 1,
    state: "published" as const
  }));
  renderWithPdfAnnotations(
    <PdfReader
      onChangeAnnotationPublication={onChange}
      selectedPapers={[paper]}
      zoom={100}
    />
  );
  await user.click(screen.getByRole("button", { name: "批注选项" }));
  await user.click(screen.getByRole("checkbox", { name: "新批注自动公开到论坛" }));
  selectPdfText("first duplicate candidate");
  await user.click(within(screen.getByLabelText("选中文本批注菜单")).getByRole("button", { name: "高亮" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  selectPdfText("first duplicate candidate");
  await user.click(within(screen.getByLabelText("选中文本批注菜单")).getByRole("button", { name: "高亮" }));

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(onChange).toHaveBeenCalledTimes(1);
});

test("publishes one annotation from its context menu and exposes pending then confirmed truth", async () => {
  let finish!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(() => new Promise<PdfAnnotationPublication>((resolve) => {
    finish = resolve;
  }));
  renderStoredAnnotation(publicationAnnotation(), onChange);

  const toggle = publicationToggle();
  await userEvent.click(toggle);
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "publish", paper }));
  expect(screen.getByRole("status", { name: "正在公开到论坛" })).toBeInTheDocument();

  finish({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-1",
    remoteRevision: 2,
    state: "published"
  });
  expect(await screen.findByRole("status", { name: "已公开到论坛" })).toBeInTheDocument();
});

test("persists the prepared publication envelope from the real reader before returning to the dispatcher", async () => {
  const binding = { endpoint: "https://community.example.invalid", issuer: "https://identity.example.invalid",
    subject: "synthetic-a", scopeId: "synthetic-a", scopeType: "user" as const, sessionGeneration: "runtime:1" };
  let stored: PdfAnnotationV2[] = [];
  const onChange = vi.fn(async (input: import("../app/features/pdf/PdfReader").PdfAnnotationPublicationChange) => {
    expect(input.newPublication).toBe(true);
    const { createUpsertOperation } = await import("../app/features/pdf/pdfAnnotationIntuechoSync");
    const pendingOperation = createUpsertOperation(input.annotation, { literatureId: "literature-1" });
    await input.onPreparedPublication?.({ actorBinding: binding, desiredVisibility: "public", state: "pending_create", pendingOperation, outcome: "unknown" });
    stored = loadPdfAnnotations(pdfAnnotationStorageKey(paper)) as PdfAnnotationV2[];
    expect(stored[0].publication).toMatchObject({ actorBinding: binding, pendingOperation, outcome: "unknown" });
    return { actorBinding: binding, desiredVisibility: "public" as const, state: "published" as const, remoteAnnotationId: "remote-1", remoteRevision: 1 };
  });
  renderStoredAnnotation(publicationAnnotation(), onChange);
  await userEvent.click(publicationToggle());
  await waitFor(() => expect(stored).toHaveLength(1));
  expect(await screen.findByRole("status", { name: "已公开到论坛" })).toBeInTheDocument();
});

test("shows an unknown withdrawal without asserting that a lost response left it public", async () => {
  const onChange = renderStoredAnnotation(publicationAnnotation({ desiredVisibility: "private", state: "failed", outcome: "unknown",
    actorBinding: { endpoint: "https://community.example.invalid", issuer: "https://identity.example.invalid",
      subject: "synthetic-a", scopeId: "synthetic-a", scopeType: "user", sessionGeneration: "runtime:1" },
    remoteAnnotationId: "remote-1", remoteRevision: 2, lastError: "撤回结果待核实。connection lost" }));
  expect(await screen.findByRole("status", { name: "撤回结果待核实：connection lost" })).toBeInTheDocument();
  await userEvent.click(pdfAnnotationAction("Publication evidence", "重试撤回"));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "retract", resumePublication: true })));
});

test("can publish again after a confirmed withdrawal that retains the remote ID", async () => {
  const onChange = renderStoredAnnotation(publicationAnnotation({
    desiredVisibility: "private", state: "not_published", remoteAnnotationId: "remote-1", remoteRevision: 2
  }));
  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "update", resumePublication: true })));
});

test("requeues a current publish revision when note editing races literature hint collection", async () => {
  let finishHints!: (value: Awaited<ReturnType<typeof collectPdfLiteratureHints>>) => void;
  const loadLiteratureHints = vi.fn()
    .mockImplementationOnce(() => new Promise<Awaited<ReturnType<typeof collectPdfLiteratureHints>>>((resolve) => {
      finishHints = resolve;
    }))
    .mockResolvedValue({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });
  const onChange = vi.fn(async ({ annotation, operation }: {
    annotation: PdfAnnotationV2;
    operation: string;
  }) => ({
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-publish-race",
    remoteRevision: annotation.revision,
    state: operation === "retract" ? "not_published" as const : "published" as const
  }));
  renderStoredAnnotation(publicationAnnotation(), onChange, loadLiteratureHints);

  await userEvent.click(publicationToggle());
  await waitFor(() => expect(loadLiteratureHints).toHaveBeenCalledTimes(1));
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  editExpandedPdfAnnotationNote();
  fireEvent.change(screen.getByRole("textbox", { name: "补充批注笔记" }), {
    target: { value: "Edited during publish hint collection" }
  });
  await userEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  finishHints({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    newPublication: true,
    annotation: expect.objectContaining({
      note: "Edited during publish hint collection",
      revision: 3
    }),
    operation: "publish"
  }));
});

test("requeues the latest update revision when a second edit races hint collection", async () => {
  let finishFirstHints!: (value: Awaited<ReturnType<typeof collectPdfLiteratureHints>>) => void;
  const loadLiteratureHints = vi.fn()
    .mockImplementationOnce(() => new Promise<Awaited<ReturnType<typeof collectPdfLiteratureHints>>>((resolve) => {
      finishFirstHints = resolve;
    }))
    .mockResolvedValue({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });
  const onChange = vi.fn(async ({ annotation }: { annotation: PdfAnnotationV2 }) => ({
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-update-race",
    remoteRevision: annotation.revision,
    state: "published" as const
  }));
  renderStoredAnnotation(publicationAnnotation({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-update-race",
    remoteRevision: 3,
    state: "published"
  }), onChange, loadLiteratureHints);

  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  editExpandedPdfAnnotationNote();
  fireEvent.change(screen.getByRole("textbox", { name: "补充批注笔记" }), {
    target: { value: "First edit" }
  });
  await userEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  await waitFor(() => expect(loadLiteratureHints).toHaveBeenCalledTimes(1));
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  editExpandedPdfAnnotationNote();
  fireEvent.change(screen.getByRole("textbox", { name: "补充批注笔记" }), {
    target: { value: "Second edit wins" }
  });
  await userEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  finishFirstHints({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({ note: "Second edit wins", revision: 3 }),
    operation: "update"
  }));
});

test.each([
  ["pending_create", "publish"],
  ["pending_update", "update"],
  ["pending_retract", "retract"]
] as const)("replays %s after restart without changing its revision", async (state, operation) => {
  const publication: PdfAnnotationPublication = state === "pending_create"
    ? { desiredVisibility: "public", state }
    : {
        desiredVisibility: state === "pending_retract" ? "private" : "public",
        remoteAnnotationId: "remote-restart",
        remoteRevision: 4,
        state
      };
  const stored = { ...publicationAnnotation(publication), revision: 8 };
  const onChange = vi.fn(async () => state === "pending_retract" ? {
    desiredVisibility: "private" as const,
    remoteAnnotationId: "remote-restart",
    remoteRevision: 5,
    state: "not_published" as const
  } : {
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-restart",
    remoteRevision: 5,
    state: "published" as const
  });

  renderStoredAnnotation(stored, onChange);

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({ id: stored.id, revision: 8 }),
    operation
  })));
});

test("replays a restart-durable unknown create outcome through the reader", async () => {
  const pendingCreateOperation = {
    annotationId: "annotation-1",
    body: "Exact body before restart",
    literatureId: "literature-before-restart",
    operation: "upsert" as const,
    queueKey: "paper-publication:annotation-1",
    revision: 6,
    sourcePassage: {
      anchorHash: "pdf:paper-publication:1:before-restart",
      excerpt: "Publication evidence",
      page: 1,
      rects: [{ height: 2, left: 20, top: 20, width: 30 }]
    },
    updatedAt: "2026-08-10T00:00:00.000Z"
  };
  const stored = {
    ...publicationAnnotation({
      desiredVisibility: "public",
      lastError: "论坛发布响应丢失。",
      pendingCreateOperation,
      state: "failed"
    }),
    revision: 6
  };
  const onChange = vi.fn(async () => ({
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-recovered",
    remoteRevision: 2,
    state: "published" as const
  }));

  renderStoredAnnotation(stored, onChange);

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({
      publication: expect.objectContaining({ pendingCreateOperation }),
      revision: 6
    }),
    operation: "publish",
    restartReplay: true
  })));
});

test("waits for the matching forum session and saves a recovered operation after hydration", async () => {
  const actor: PublicationActorBinding = {
    endpoint: "https://community.example.invalid", issuer: "https://identity.example.invalid",
    subject: "owner", scopeType: "user", scopeId: "owner", sessionGeneration: "runtime:1"
  };
  const publication: PdfAnnotationPublication = { actorBinding: actor, desiredVisibility: "public", state: "pending_create" };
  savePdfAnnotations(pdfAnnotationStorageKey(paper), [publicationAnnotation(publication)]);
  const persisted = vi.fn();
  const onChange = vi.fn(async ({ onPreparedPublication }: Parameters<NonNullable<
    React.ComponentProps<typeof PdfReader>["onChangeAnnotationPublication"]
  >>[0]) => {
    await onPreparedPublication?.(publication);
    persisted();
    return publication;
  });
  const reader = (publicationActor: PublicationActorBinding | null, currentPaper = paper) =>
    <PdfReader publicationActor={publicationActor} onChangeAnnotationPublication={onChange} selectedPapers={[currentPaper]} zoom={100} />;
  const view = renderWithPdfAnnotations(reader(null));
  await screen.findByRole("button", { name: "展开批注：Publication evidence" });
  view.rerender(reader({ ...actor, sessionGeneration: "another-runtime:1" }));
  expect(onChange).not.toHaveBeenCalled();
  view.rerender(reader(actor, { ...paper, title: "Updated metadata" }));
  await waitFor(() => expect(persisted).toHaveBeenCalledOnce());
  expect(onChange).toHaveBeenCalledOnce();
});

test("restarts a requested retract after an unknown create outcome through the reader", async () => {
  const pendingCreateOperation = {
    annotationId: "annotation-1",
    body: "Exact body before restart",
    literatureId: "literature-before-restart",
    operation: "upsert" as const,
    queueKey: "paper-publication:annotation-1",
    revision: 6,
    sourcePassage: {
      anchorHash: "pdf:paper-publication:1:before-restart",
      excerpt: "Publication evidence",
      page: 1,
      rects: [{ height: 2, left: 20, top: 20, width: 30 }]
    },
    updatedAt: "2026-08-10T00:00:00.000Z"
  };
  const stored = {
    ...publicationAnnotation({
      desiredVisibility: "private",
      lastError: "撤回未完成，论坛发布状态未知。",
      pendingCreateOperation,
      state: "failed"
    }),
    revision: 7
  };
  const onChange = vi.fn(async () => ({
    desiredVisibility: "private" as const,
    remoteAnnotationId: "remote-recovered",
    remoteRevision: 3,
    state: "not_published" as const
  }));

  renderStoredAnnotation(stored, onChange);

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({
      publication: expect.objectContaining({ pendingCreateOperation }),
      revision: 7
    }),
    operation: "retract",
    restartReplay: true
  })));
});

test("re-reads a restart replay revision after hint collection and sends only the current pending edit", async () => {
  const stored = {
    ...publicationAnnotation({
      desiredVisibility: "public",
      remoteAnnotationId: "remote-restart",
      remoteRevision: 4,
      state: "pending_update"
    }),
    revision: 8
  };
  const onChange = vi.fn(async () => ({
    desiredVisibility: "public" as const,
    remoteAnnotationId: "remote-restart",
    remoteRevision: 5,
    state: "published" as const
  }));
  let finishHints!: (value: Awaited<ReturnType<typeof collectPdfLiteratureHints>>) => void;
  const loadLiteratureHints = vi.fn()
    .mockImplementationOnce(() => new Promise<Awaited<ReturnType<typeof collectPdfLiteratureHints>>>((resolve) => {
      finishHints = resolve;
    }))
    .mockResolvedValue({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });

  savePdfAnnotations(pdfAnnotationStorageKey(paper), [stored]);
  renderWithPdfAnnotations(
    <PdfReader
      loadLiteratureHints={loadLiteratureHints}
      onChangeAnnotationPublication={onChange}
      selectedPapers={[paper]}
      zoom={100}
    />
  );
  await waitFor(() => expect(loadLiteratureHints).toHaveBeenCalledTimes(1));
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  editExpandedPdfAnnotationNote();
  fireEvent.change(screen.getByRole("textbox", { name: "补充批注笔记" }), {
    target: { value: "Edited during restart hint collection" }
  });
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  finishHints({ identifiers: [{ kind: "doi", value: "10.1000/reader" }] });

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({
      note: "Edited during restart hint collection",
      revision: 9
    }),
    operation: "update",
    restartReplay: true
  }));
  expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({
    annotation: expect.objectContaining({ revision: 8 })
  }));
});

test("keeps same-excerpt publication menus scoped to their entries and announces each status", async () => {
  const note = publicationAnnotation();
  const highlight: PdfAnnotationV2 = {
    ...publicationAnnotation(),
    color: "yellow",
    id: "annotation-2",
    kind: "highlight",
    text: "高亮"
  };
  savePdfAnnotations(pdfAnnotationStorageKey(paper), [note, highlight]);
  renderWithPdfAnnotations(<PdfReader selectedPapers={[paper]} zoom={100} />);

  const user = userEvent.setup();
  const summaries = screen.getAllByRole("button", { name: "展开批注：Publication evidence" });
  let previous: HTMLElement | undefined;
  for (const kind of ["注释", "高亮"]) {
    const summary = summaries.find(button => within(button).queryByRole("img", { name: kind }))!;
    expect(summary).toHaveAttribute("aria-description", `${kind}，第 1 页，未公开到论坛`);
    await user.pointer({ keys: "[MouseRight]", target: summary });
    if (previous) await waitFor(() => expect(previous).not.toBeInTheDocument());
    const menu = await screen.findByRole("menu", { name: "批注信息：Publication evidence" });
    expect(within(menu).getByRole("menuitem", { name: "公开到论坛" })).toBeVisible();
    expect(within(menu).getByText("未公开到论坛")).toBeVisible();
    previous = menu;
  }
  expect(screen.getByLabelText("批注检索结果")).toHaveTextContent("2 / 2 条批注");
});

test("collects bounded bibliographic hints without reading or forwarding PDF bytes and full text", async () => {
  const getData = vi.fn(async () => new Uint8Array([1, 2, 3]));
  const hints = await collectPdfLiteratureHints(
    paper,
    {
      getData,
      getMetadata: vi.fn(async () => ({
        info: { Author: "Ada Lovelace", CreationDate: "D:20240101", Title: "Embedded title" },
        metadata: { get: vi.fn(() => undefined) }
      }))
    },
    `DOI: 10.1000/first-page\n${"private full text ".repeat(3_000)}`
  );

  expect(getData).not.toHaveBeenCalled();
  expect(hints).toEqual(expect.objectContaining({
    authors: ["Ada Lovelace"],
    identifiers: [{ kind: "doi", value: "10.1000/reader" }],
    title: "Embedded title",
    year: 2024
  }));
  expect(JSON.stringify(hints)).not.toContain("private full text");
});

test("keeps the prior forum copy visible when a published note update fails", async () => {
  const onChange = vi.fn(async () => ({
    desiredVisibility: "public" as const,
    lastError: "network unavailable",
    remoteAnnotationId: "remote-1",
    remoteRevision: 4,
    state: "failed" as const
  }));
  renderStoredAnnotation(publicationAnnotation({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-1",
    remoteRevision: 4,
    state: "published"
  }), onChange);

  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  editExpandedPdfAnnotationNote();
  fireEvent.change(screen.getByRole("textbox", { name: "补充批注笔记" }), {
    target: { value: "Updated public note" }
  });
  await userEvent.click(screen.getByRole("button", { name: "保存笔记" }));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "update" })));
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  expect(await screen.findByRole("status", { name: /更新失败，论坛仍保留上一版本.*network unavailable/u })).toBeInTheDocument();
});

test("shows failed retract truth and refuses to delete the linked local annotation", async () => {
  const onChange = vi.fn(async () => ({
    desiredVisibility: "private" as const,
    lastError: "撤回未完成，论坛仍公开。timeout",
    remoteAnnotationId: "remote-1",
    remoteRevision: 4,
    state: "failed" as const
  }));
  renderStoredAnnotation(publicationAnnotation({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-1",
    remoteRevision: 4,
    state: "published"
  }), onChange);

  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "retract" })));
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  expect(await screen.findByRole("status", { name: /撤回失败，论坛仍公开/u })).toBeInTheDocument();
  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
});

test("deletes a published local annotation only after retract is confirmed", async () => {
  const onChange = vi.fn(async () => ({
    desiredVisibility: "private" as const,
    remoteAnnotationId: "remote-1",
    remoteRevision: 5,
    state: "not_published" as const
  }));
  renderStoredAnnotation(publicationAnnotation({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-1",
    remoteRevision: 4,
    state: "published"
  }), onChange);

  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ operation: "retract" })));
  await waitFor(() => expect(screen.queryByText("Publication evidence")).not.toBeInTheDocument());
});

test("recovers an unknown failed create before deleting the local annotation", async () => {
  const durableCreate = {
    annotationId: "annotation-1",
    body: "Initial note",
    literatureId: "literature-unknown-create",
    operation: "upsert" as const,
    queueKey: "paper-publication:annotation-1",
    revision: 2,
    sourcePassage: {
      anchorHash: "pdf:paper-publication:1:unknown-create",
      excerpt: "Publication evidence",
      page: 1,
      rects: [{ height: 2, left: 20, top: 20, width: 30 }]
    },
    updatedAt: "2026-08-10T00:00:01.000Z"
  };
  const onChange = vi.fn(async ({ operation }: { operation: string }) => operation === "publish" ? {
    desiredVisibility: "public" as const,
    lastError: "create receipt missing",
    pendingCreateOperation: durableCreate,
    state: "failed" as const
  } : {
    desiredVisibility: "private" as const,
    remoteAnnotationId: "remote-recovered-during-delete",
    remoteRevision: 3,
    state: "not_published" as const
  });
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  expect(await screen.findByRole("status", { name: /create receipt missing/u })).toBeInTheDocument();
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  expect(onChange).toHaveBeenNthCalledWith(2, expect.objectContaining({
    annotation: expect.objectContaining({
      publication: expect.objectContaining({
        desiredVisibility: "private",
        pendingCreateOperation: durableCreate,
        state: "pending_retract"
      })
    }),
    operation: "retract"
  }));
  await waitFor(() => expect(screen.queryByText("Publication evidence")).not.toBeInTheDocument());
});

test("retains an unknown failed create when deletion recovery cannot confirm retract", async () => {
  const durableCreate = {
    annotationId: "annotation-1",
    body: "Initial note",
    literatureId: "literature-unknown-create",
    operation: "upsert" as const,
    queueKey: "paper-publication:annotation-1",
    revision: 2,
    sourcePassage: {
      anchorHash: "pdf:paper-publication:1:unknown-create",
      excerpt: "Publication evidence",
      page: 1,
      rects: [{ height: 2, left: 20, top: 20, width: 30 }]
    },
    updatedAt: "2026-08-10T00:00:01.000Z"
  };
  const onChange = vi.fn(async ({ operation }: { operation: string }) => operation === "publish" ? {
    desiredVisibility: "public" as const,
    lastError: "create receipt missing",
    pendingCreateOperation: durableCreate,
    state: "failed" as const
  } : {
    desiredVisibility: "private" as const,
    lastError: "撤回未完成，论坛发布状态未知。recovery unavailable",
    pendingCreateOperation: durableCreate,
    state: "failed" as const
  });
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  expect(await screen.findByRole("status", { name: /create receipt missing/u })).toBeInTheDocument();
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  expect(await screen.findByRole("status", { name: /recovery unavailable/u })).toBeInTheDocument();
  expect(onChange).toHaveBeenNthCalledWith(2, expect.objectContaining({
    annotation: expect.objectContaining({
      publication: expect.objectContaining({ pendingCreateOperation: durableCreate })
    }),
    operation: "retract"
  }));
});

test("cancels a queued create before it starts", () => {
  const onChange = renderStoredAnnotation(publicationAnnotation());
  const toggle = publicationToggle();

  fireEvent.click(toggle);
  fireEvent.click(publicationToggle());

  return waitFor(() => expect(onChange).not.toHaveBeenCalled());
});

test("queues an exact retract when visibility is disabled after create starts", async () => {
  let finishCreate!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(({ operation }) => operation === "publish"
    ? new Promise<PdfAnnotationPublication>((resolve) => { finishCreate = resolve; })
    : Promise.resolve({
        desiredVisibility: "private" as const,
        remoteAnnotationId: "remote-1",
        remoteRevision: 3,
        state: "not_published" as const
      }));
  renderStoredAnnotation(publicationAnnotation(), onChange);
  const toggle = publicationToggle();

  await userEvent.click(toggle);
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  await userEvent.click(publicationToggle());
  expect(onChange).toHaveBeenNthCalledWith(2, expect.objectContaining({ operation: "retract" }));
  finishCreate({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-1",
    remoteRevision: 2,
    state: "published"
  });
  expect(await screen.findByRole("status", { name: "未公开到论坛" })).toBeInTheDocument();
});

test("deletes a pending create before transport without publishing it", async () => {
  const onChange = renderStoredAnnotation(publicationAnnotation());
  const toggle = publicationToggle();

  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: /展开批注：/u }));
  fireEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(screen.queryByText("Publication evidence")).not.toBeInTheDocument());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(onChange).not.toHaveBeenCalled();
});

test("waits for an in-flight create and retracts that exact annotation before deleting it", async () => {
  let finishCreate!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(({ operation }) => operation === "publish"
    ? new Promise<PdfAnnotationPublication>((resolve) => { finishCreate = resolve; })
    : Promise.resolve({
        desiredVisibility: "private" as const,
        remoteAnnotationId: "remote-created-during-delete",
        remoteRevision: 3,
        state: "not_published" as const
      }));
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  const createInput = onChange.mock.calls[0][0];
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
  expect(onChange).toHaveBeenCalledTimes(1);
  finishCreate({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-created-during-delete",
    remoteRevision: 2,
    state: "published"
  });

  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  expect(onChange).toHaveBeenNthCalledWith(2, expect.objectContaining({
    annotation: expect.objectContaining({
      id: createInput.annotation.id,
      publication: expect.objectContaining({
        remoteAnnotationId: "remote-created-during-delete",
        remoteRevision: 2
      })
    }),
    operation: "retract",
    paper: createInput.paper
  }));
  await waitFor(() => expect(screen.queryByText("Publication evidence")).not.toBeInTheDocument());
});

test("retains local truth when create recovery cannot confirm the remote outcome", async () => {
  let finishCreate!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(({ operation }) => operation === "publish"
    ? new Promise<PdfAnnotationPublication>((resolve) => { finishCreate = resolve; })
    : Promise.resolve({
        desiredVisibility: "private" as const,
        lastError: "撤回未完成，论坛发布状态未知。create recovery failed",
        state: "failed" as const
      }));
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));
  finishCreate({
    desiredVisibility: "public",
    lastError: "create receipt missing",
    state: "failed"
  });

  expect(await screen.findByText("Publication evidence")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  expect(await screen.findByRole("status", { name: /create recovery failed/u })).toBeInTheDocument();
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(onChange).toHaveBeenNthCalledWith(2, expect.objectContaining({
    annotation: expect.objectContaining({ id: "annotation-1" }),
    operation: "retract"
  }));
});

test("reuses a queued retract and deletes only after it confirms not published", async () => {
  let finishCreate!: (publication: PdfAnnotationPublication) => void;
  let finishRetract!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(({ operation }) => new Promise<PdfAnnotationPublication>((resolve) => {
    if (operation === "publish") finishCreate = resolve;
    else finishRetract = resolve;
  }));
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
  expect(onChange).toHaveBeenCalledTimes(2);
  finishCreate({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-created-before-queued-retract",
    remoteRevision: 2,
    state: "published"
  });
  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
  finishRetract({
    desiredVisibility: "private",
    remoteAnnotationId: "remote-created-before-queued-retract",
    remoteRevision: 3,
    state: "not_published"
  });

  await waitFor(() => expect(screen.queryByText("Publication evidence")).not.toBeInTheDocument());
  expect(onChange).toHaveBeenCalledTimes(2);
});

test("retains local truth when the queued retract outcome remains unknown", async () => {
  let finishCreate!: (publication: PdfAnnotationPublication) => void;
  let finishRetract!: (publication: PdfAnnotationPublication) => void;
  const onChange = vi.fn(({ operation }) => new Promise<PdfAnnotationPublication>((resolve) => {
    if (operation === "publish") finishCreate = resolve;
    else finishRetract = resolve;
  }));
  renderStoredAnnotation(publicationAnnotation(), onChange);

  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  await userEvent.click(publicationToggle());
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  await userEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  await userEvent.click(pdfAnnotationAction("Publication evidence", "删除批注"));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));

  expect(screen.getByText("Publication evidence")).toBeInTheDocument();
  finishCreate({
    desiredVisibility: "public",
    remoteAnnotationId: "remote-with-unknown-retract",
    remoteRevision: 2,
    state: "published"
  });
  finishRetract({
    desiredVisibility: "private",
    lastError: "撤回未完成，论坛发布状态未知。recovery unavailable",
    state: "failed"
  });

  expect(await screen.findByText("Publication evidence")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /展开批注：/u }));
  expect(await screen.findByRole("status", { name: /recovery unavailable/u })).toBeInTheDocument();
  expect(onChange).toHaveBeenCalledTimes(2);
});
