import { afterEach, expect, test, vi } from "vitest";
import { buildRecommendationContext } from "../app/features/recommendations/recommendationContext";
import { defaultRecommendationPreferences } from "../app/features/recommendations/recommendationPreferences";
import type { AgentAssetService } from "../app/features/resource-filesystem/agentAssetService";
import type { Paper } from "../app/features/workspace/workspace.types";
const notes = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock("../app/features/notes/pdfNotesSource", () => ({ loadPdfNotes: notes }));
afterEach(() => notes.mockReset().mockResolvedValue([]));
const options = () => ({ scope: "local", papers: [] as Paper[], preferences: defaultRecommendationPreferences, signal: new AbortController().signal });

test("reads only selected Markdown/ebook/Canvas content, preserving revisions and privacy", async () => {
  const stat = vi.fn(async (path: string) => ({ path, title: "Research", kind: path.includes("board") ? "board" : "note", revision: "r2" }));
  const read = vi.fn(async (path: string) => ({ asset: await stat(path), text: path.includes("board") ? JSON.stringify({ nodes: [{ text: "episodic memory" }, { x: 200, y: 300 }], edges: [{ label: "retrieval" }] }) : "# Retrieval\nDetails about database transactions." }));
  const assets = { stat, read, search: vi.fn() } as unknown as AgentAssetService;
  const context = await buildRecommendationContext({ ...options(), preferences: { ...defaultRecommendationPreferences, signals: { ...defaultRecommendationPreferences.signals, notes: true } }, assets, selected: [{ path: "note" }, { path: "ebook" }, { path: "board" }] });
  expect(read).toHaveBeenCalledTimes(3); expect(assets.search).not.toHaveBeenCalled();
  expect(context.views).toHaveLength(3); expect(context.views.every((view) => view.private && view.revision === "r2")).toBe(true);
  expect(context.views[2].text).toContain("episodic memory\nretrieval"); expect(context.views[2].text).not.toContain("200");
  expect(context.documents.map((doc) => doc.id)).toEqual(["note", "ebook", "board"]);
});

test("user questions outrank a bare highlight; deleted annotations and disabled profile disappear", async () => {
  const annotation = { id: "a1", excerpt: "transaction ordering", updatedAt: "r1", note: "How is serializable snapshot isolation guaranteed?", quickAsk: { answer: "MODEL ANSWER MUST NOT BE A PREFERENCE" } };
  notes.mockResolvedValue([{ title: "Question", paper: { id: "paper-1" }, annotation }, { title: "Question duplicate", paper: { id: "paper-1" }, annotation }]);
  const assets = { read: vi.fn(async () => ({ asset: { revision: "content-r1" }, text: "MODEL ANSWER MUST NOT BE A PREFERENCE", userContext: { text: `${annotation.note}\n引用：${annotation.excerpt}`, representationId: "annotation-user-context/v1" } })) } as unknown as AgentAssetService;
  const input = { ...options(), preferences: { ...defaultRecommendationPreferences, signals: { ...defaultRecommendationPreferences.signals, annotations: true } }, assets, profile: { topics: ["database"], methods: [], datasets: [], languages: ["polite"] } };
  const context = await buildRecommendationContext(input);
  expect(context.views.filter((view) => view.kind === "annotation")).toHaveLength(1);
  expect(context.views[0]).toMatchObject({ provenance: "user-note", private: true, importance: 1, revision: "content-r1", representation: "user-context" });
  expect(context.views[0].text).not.toContain("MODEL ANSWER"); expect(context.views.some((view) => view.text === "polite")).toBe(false);
  notes.mockResolvedValue([]);
  const removed = await buildRecommendationContext({ ...input, preferences: { ...input.preferences, useProfile: false } });
  expect(removed.views).toEqual([]);
});

test("paper project notes require their own notes signal and stay private", async () => {
  const projectNote = { projectId: "project-1", paperId: "paper-1" };
  const projects = {
    listProjects: vi.fn().mockResolvedValue([{ projectId: "project-1", paperId: "paper-1" }]),
    listAssets: vi.fn().mockResolvedValue([{ kind: "note", title: "Private project note", ref: { objectId: "note-1", revision: "n1" } }]),
  };
  const assets = { read: vi.fn(async () => ({ asset: { revision: "n1", kind: "note" }, text: "PRIVATE project research question" })) } as unknown as AgentAssetService;
  const paper = { id: "paper-1", title: "Database systems" } as Paper;
  const base = { ...options(), papers: [paper], projects: projects as never, assets, preferences: { ...defaultRecommendationPreferences,
    useAnnotations: true, signals: { ...defaultRecommendationPreferences.signals, annotations: false, notes: false } } };
  const withoutNotesConsent = await buildRecommendationContext(base);
  expect(withoutNotesConsent.views.map(view => view.id)).toEqual(["paper:paper-1"]);
  expect(assets.read).not.toHaveBeenCalled();
  const withNotesConsent = await buildRecommendationContext({ ...base, preferences: { ...base.preferences, signals: { ...base.preferences.signals, notes: true } } });
  expect(withNotesConsent.views).toContainEqual(expect.objectContaining({ title: "Private project note", text: "PRIVATE project research question", private: true, provenance: "user-note" }));
});
