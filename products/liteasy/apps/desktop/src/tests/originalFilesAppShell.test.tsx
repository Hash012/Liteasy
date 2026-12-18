import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppShell } from "../app/layout/AppShell";
import type { OriginalFileDescriptor } from "../app/features/original-files/originalFileService";
import type { Paper } from "../app/features/workspace/workspace.types";
import type { LocalLibrarySnapshot } from "../app/features/library/localLibrary.types";
import { createDefaultDockLayout, openDockItem } from "../app/features/dock/dockLayout";
import { saveDockLayout } from "../app/features/dock/dockLayout.storage";

// Only native transport and the PDF canvas are substitutes. AppShell, the open
// controller, content identities, reader resolution, and Dock lifecycle are real.
const agentScope = vi.hoisted(() => ({ papers: () => [] as Paper[] }));
vi.mock("../app/controllers/agent/useAssistantAgentController", async (load) => {
  const actual = await load<typeof import("../app/controllers/agent/useAssistantAgentController")>();
  return { ...actual, useAssistantAgentController(input: Parameters<typeof actual.useAssistantAgentController>[0]) {
    agentScope.papers = input.getAllPapers ?? (() => []);
    return actual.useAssistantAgentController(input);
  } };
});
const native = vi.hoisted(() => ({
  choose: vi.fn(), read: vi.fn(), release: vi.fn(), drain: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(),
  pending: [] as OriginalFileDescriptor[],
  wake: undefined as (() => void) | undefined
}));
vi.mock("../app/features/original-files/originalFileService", async (importOriginal) => ({
  ...await importOriginal<typeof import("../app/features/original-files/originalFileService")>(),
  isOriginalFileOpenAvailable: () => true,
  createOriginalFileService: () => native
}));
vi.mock("../app/features/pdf/PdfReader", () => ({
  PdfReader: ({ selectedPapers }: { selectedPapers: Paper[] }) => <section
    aria-label="原文件 PDF 阅读器替身"
    data-source-path={selectedPapers[0]?.sourcePath}
    data-paper-id={selectedPapers[0]?.id}
  >{selectedPapers[0]?.title}</section>
}));

const emptyLibrary = {
  entries: [], folders: [], trashEntries: [], libraryId: "original-wiring-library", revision: 1, rootPath: "/synthetic/library"
};
const loadLibrary = async () => emptyLibrary;
const original = (name: string): OriginalFileDescriptor => ({
  id: `grant-${name}`, path: `/synthetic/originals/${name}.pdf`, fileName: `${name}.pdf`,
  format: "pdf", sizeBytes: 40, modifiedUnixMs: 1000
});

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  native.pending = [];
  native.wake = undefined;
  native.choose.mockResolvedValue(null);
  native.read.mockImplementation(async (file: OriginalFileDescriptor) => new TextEncoder().encode(`%PDF-1.7\nSynthetic ${file.fileName}`));
  native.release.mockResolvedValue(undefined);
  native.drain.mockImplementation(async () => ({ files: native.pending.splice(0), errors: [] }));
  native.subscribe.mockImplementation(async (wake: () => void) => {
    native.wake = wake;
    return native.unsubscribe;
  });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("Local wiring test has no network transport", { status: 503 })));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function startWorkbench() {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={loadLibrary} />);
  await user.click(screen.getByRole("button", { name: "跳过，进入本地阅读器" }));
  await user.click(screen.getByRole("button", { name: "文献库", exact: true }));
  const library = await screen.findByRole("region", { name: "本地文献库" });
  // This fails on the pre-integration AppShell: no controller subscribes or drains.
  await waitFor(() => expect(native.subscribe).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(native.drain).toHaveBeenCalledTimes(1));
  return { user, library };
}

async function deliver(...files: OriginalFileDescriptor[]) {
  native.pending.push(...files);
  act(() => native.wake!());
  await screen.findByRole("tab", { name: files.at(-1)!.fileName.replace(/\.pdf$/, "") });
}

test("opens a queued original over another center view, retains its non-library tab, and releases it on single close", async () => {
  const { user, library } = await startWorkbench();
  await user.click(screen.getByRole("button", { name: "设置与帮助", exact: true }));
  expect(screen.getByRole("region", { name: "应用设置" })).toBeVisible();
  const file = original("Outside manual");

  await deliver(file);

  const tab = screen.getByRole("tab", { name: "Outside manual", exact: true });
  expect(tab).toHaveAttribute("aria-selected", "true");
  const reader = await screen.findByRole("region", { name: "原文件 PDF 阅读器替身" });
  expect(reader).toBeVisible();
  expect(reader).toHaveAttribute("data-source-path", file.path);
  expect(reader.getAttribute("data-paper-id")).toMatch(/^paper-[a-f0-9]{64}$/);
  expect(within(library).getByText("本地文献库为空")).toBeInTheDocument();
  expect(within(library).queryByRole("button", { name: "Outside manual", exact: true })).not.toBeInTheDocument();
  expect(agentScope.papers().map(paper => paper.id)).toContain(reader.getAttribute("data-paper-id"));
  expect(native.release).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "关闭 Outside manual", exact: true }));

  await waitFor(() => expect(native.release).toHaveBeenCalledWith(file));
  expect(screen.queryByRole("tab", { name: "Outside manual", exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "原文件 PDF 阅读器替身" })).not.toBeInTheDocument();
  expect(agentScope.papers().map(paper => paper.sourcePath)).not.toContain(file.path);
  expect(emptyLibrary.entries).toEqual([]);
});

test("closing the main region releases every original grant without importing or deleting library entries", async () => {
  const { user, library } = await startWorkbench();
  const first = original("First original");
  const second = original("Second original");
  await deliver(first, second);
  expect(screen.getByRole("tab", { name: "First original", exact: true })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Second original", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(native.read.mock.calls.map(([file]) => file.id)).toEqual([first.id, second.id]);
  expect(native.release).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "主内容区面板选项", exact: true }));
  await user.click(await screen.findByRole("menuitem", { name: "关闭面板", exact: true }));

  await waitFor(() => expect(native.release).toHaveBeenCalledTimes(2));
  expect(native.release.mock.calls.map(([file]) => file.id).sort()).toEqual([first.id, second.id].sort());
  expect(screen.queryByRole("tab", { name: "First original", exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Second original", exact: true })).not.toBeInTheDocument();
  expect(within(library).getByText("本地文献库为空")).toBeInTheDocument();
  expect(emptyLibrary.entries).toEqual([]);
});

test("retains a cold queued PDF while a saved local workbench and its library finish restoring in StrictMode", async () => {
  localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
  localStorage.setItem("liteasy.local-literature.v1", JSON.stringify({ "papers.local_mode": true, "profile.local_enabled": false }));
  saveDockLayout(openDockItem(createDefaultDockLayout(), "document-reader"));
  const file = original("Cold original");
  native.pending.push(file);
  let finishLibrary!: (value: typeof emptyLibrary) => void;
  const library = new Promise<typeof emptyLibrary>((resolve) => { finishLibrary = resolve; });
  let finishRead!: (value: Uint8Array) => void;
  native.read.mockImplementationOnce(() => new Promise<Uint8Array>((resolve) => { finishRead = resolve; }));

  render(<StrictMode><AppShell initialPapers={[]} localLibraryLoader={() => library} /></StrictMode>);
  expect(screen.queryByRole("dialog", { name: "轻量登录面板" })).not.toBeInTheDocument();
  await waitFor(() => expect(native.read).toHaveBeenCalledWith(file));
  // Library restoration and the queued original complete in the same task. A
  // cleanup based on a previous empty render must not erase this new open ID.
  await act(async () => {
    finishLibrary(emptyLibrary);
    await Promise.resolve();
    finishRead(new TextEncoder().encode("%PDF-1.7\nCold original"));
  });

  const tab = await screen.findByRole("tab", { name: "Cold original", exact: true });
  expect(tab).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("region", { name: "原文件 PDF 阅读器替身" })).toHaveAttribute("data-source-path", file.path);
  await userEvent.click(screen.getByRole("button", { name: "文献库", exact: true }));
  expect(screen.getByRole("region", { name: "本地文献库" })).toHaveTextContent("本地文献库为空");
  expect(native.drain).toHaveBeenCalledTimes(1);
  expect(native.read).toHaveBeenCalledTimes(1);
  expect(native.release).not.toHaveBeenCalled();
  expect(native.pending).toEqual([]);
});


test("does not let an earlier empty cleanup erase an original that finishes between commit and passive effects", async () => {
  localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
  localStorage.setItem("liteasy.local-literature.v1", JSON.stringify({ "papers.local_mode": true, "profile.local_enabled": false }));
  saveDockLayout(openDockItem(createDefaultDockLayout(), "document-reader"));
  const file = original("Concurrent cold original");
  native.pending.push(file);
  const bytes = new TextEncoder().encode("%PDF-1.7\nConcurrent cold original");
  const digestOriginal = crypto.subtle.digest.bind(crypto.subtle);
  const contentHash = await digestOriginal("SHA-256", bytes);
  let finishDigest: ((value: ArrayBuffer) => void) | undefined;
  const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(() => new Promise((resolve) => { finishDigest = resolve; }));
  native.read.mockResolvedValue(bytes);
  let finishLibrary!: (value: LocalLibrarySnapshot) => void;
  const library = new Promise<LocalLibrarySnapshot>((resolve) => { finishLibrary = resolve; });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  // act() flushes passive effects eagerly and hides this production ordering.
  // Use the public concurrent root and Profiler commit callback for this case.
  const runtime = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const actEnvironment = runtime.IS_REACT_ACT_ENVIRONMENT;
  runtime.IS_REACT_ACT_ENVIRONMENT = false;
  let restoring = false;
  let releasedAtLibraryCommit = false;
  try {
    root.render(<StrictMode><Profiler id="native-open-order" onRender={() => {
      // Release the native open only after the library marker commits, before
      // that render's passive pruning effect consumes its captured snapshot.
      if (restoring && finishDigest && screen.queryByRole("button", { name: "Library marker", exact: true })) {
        const finish = finishDigest;
        finishDigest = undefined;
        releasedAtLibraryCommit = true;
        finish(contentHash);
      }
    }}><AppShell initialPapers={[]} localLibraryLoader={() => library} /></Profiler></StrictMode>);
    await vi.waitFor(() => expect(finishDigest).toBeTypeOf("function"));
    screen.getByRole("button", { name: "文献库", exact: true }).click();
    await vi.waitFor(() => expect(screen.getByRole("region", { name: "本地文献库" })).toBeVisible());
    restoring = true;
    finishLibrary({ ...emptyLibrary, entries: [{ id: "library-marker", title: "Library marker", path: "/synthetic/library/marker.pdf", relativePath: "marker.pdf", contentHash: "a".repeat(64) }] });
    await vi.waitFor(() => expect(releasedAtLibraryCommit).toBe(true));
    await vi.waitFor(() => expect(screen.getByRole("tab", { name: "Concurrent cold original", exact: true })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("region", { name: "原文件 PDF 阅读器替身" })).toHaveAttribute("data-source-path", file.path);
    expect(native.release).not.toHaveBeenCalled();
  } finally {
    root.unmount();
    host.remove();
    digest.mockRestore();
    runtime.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  }
});
