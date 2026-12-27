import type { ObjectEnvelope, ObjectRef } from "../objects/object.types";
import type { NoteFileSnapshot } from "../note-files/noteFileService";
import type { Paper } from "../workspace/workspace.types";
import type { PdfAnnotationV2 } from "../pdf/pdfAnnotationStorage";

/** Targets contain identity only. Original bodies and publication state stay with their owner. */
export type NotesTarget =
  | { kind: "object"; ref: ObjectRef; followLatest?: boolean }
  | { kind: "pdf-annotation"; paperId: string; annotationId: string }
  | { kind: "artifact-annotation"; artifactId: string; annotationId: string }
  | { kind: "external-file"; mountId: string; path: string };
export type NotesFolder = {
  folderId: string;
  parentId: string;
  name: string;
  system?: boolean;
  external?: { mountId: string; path: string };
};
export type NotesReference = {
  entryId: string;
  folderId: string;
  target: NotesTarget;
  createdAt: string;
  home?: boolean;
};
export type NotesItem = {
  titleOrigin?: "user" | "source-metadata" | "derived-body" | "legacy-unknown";
  repeatedBodyBlock?: { start: number; end: number };
  boardMemberships?: Array<{ boardRef: ObjectRef; boardTitle: string; placementId: string; placementRevision: string; memberRef: ObjectRef }>;
  boardMembers?: Array<{ placementId: string; placementRevision: string; memberRef: ObjectRef; title: string; text: string }>;
  memberHits?: Array<{ placementId: string; title: string }>;
  paperIdentity?: { id: string; title: string };
  page?: number;
  labels?: import("./noteLabels").NoteLabel[];
  paperAnchors?: import("../paper-anchors/paperAnchorEntity").PaperAnchorEntity[];
  key: string;
  target: NotesTarget;
  title: string;
  text: string;
  source: string;
  defaultFolderId: string;
  updatedAt: string;
  editable: boolean;
  unavailable?: boolean;
  automaticallyListed?: boolean;
  object?: ObjectEnvelope;
  paper?: Paper;
  annotation?: PdfAnnotationV2;
  artifactId?: string;
  nodeId?: string;
  entryId?: string;
  file?: NoteFileSnapshot;
};
export type NotesViewModel = {
  getCitationPapers?(): readonly Paper[];
  scopeId?: string;
  boardTrash?: import("../boards/BoardTrashDialog").BoardTrashActions;
  folders: NotesFolder[];
  folderId: string;
  items: NotesItem[];
  treeItems?: { folderId: string; item: NotesItem }[];
  fileTrash?: boolean;
  resolveBoardFile?(item: NotesItem): Promise<ObjectEnvelope>;
  availableItems?: ReadonlyMap<string, NotesItem>;
  renameNote?(item: NotesItem, title: string): Promise<void>;
  query: string;
  busy: boolean;
  error: string;
  sourceWarning?: string;
  selected?: NotesItem;
  setLabel?(item: NotesItem, label: import("./noteLabels").NoteLabel, enabled: boolean): Promise<void>;
  selectFolder(folderId: string): void;
  selectItem(item: NotesItem): void;
  search(query: string): void;
  refresh(): Promise<void>;
  connectFolder(): Promise<void>;
  importFiles(files?: File[]): Promise<void>;
  createFolder(name: string, parentId?: string): Promise<void>;
  updateFolder?(folderId: string, parentId: string, name: string): Promise<void>;
  removeFolder(): Promise<void>;
  trashFolder?(folderId: string, checkOpenNote: (ids: string[]) => void): Promise<{ archivedIds: string[]; folderIds: Set<string> }>;
  createNote(text: string, title?: string, destination?: string): Promise<NotesItem | void>;
  editNote(item: NotesItem, text: string, title?: string): Promise<NotesItem | void>;
  collect(item: NotesItem, folderId: string): Promise<void>;
  readSavedNote?(item: NotesItem): Promise<NotesItem>;
  pasteNote?(item: NotesItem): Promise<void>;
  listTrash?(): Promise<NotesItem[]>;
  setTrashed?(item: NotesItem, trashed: boolean, destination?: string): Promise<void>;
  removeReference(item: NotesItem): Promise<void>;
  openSource(item: NotesItem): void;
  openBoardMember?(item: NotesItem, placementId: string): void;
  drag(item: NotesItem, data: DataTransfer): void;
  drop(data: DataTransfer, folderId: string): Promise<void>;
};
export const NOTES_ROOT = "root";
export const NOTES_EXTERN = "extern";
export const NOTES_EXTERN_LABEL = "外部笔记";
export const DEFAULT_NOTES_FOLDERS: NotesFolder[] = [
  { folderId: "default", parentId: NOTES_ROOT, name: "笔记", system: true },
  ...[["note", "个人笔记"], ["paper", "论文笔记"], ["artifact", "产物笔记"]].map(([id, name]) => ({
    folderId: `default/${id}`,
    parentId: "default",
    name,
    system: true,
  })),
  { folderId: NOTES_EXTERN, parentId: NOTES_ROOT, name: NOTES_EXTERN_LABEL, system: true },
  { folderId: "default/board", parentId: NOTES_ROOT, name: "白板", system: true },
];
export function noteIconKey(item: NotesItem): string {
  return item.object ? `object:${item.object.objectId}` : item.key;
}

export function notesTargetKey(target: NotesTarget): string {
  return target.kind === "object"
    ? `object:${target.ref.objectId}:${target.followLatest ? "latest" : target.ref.revision}:${target.ref.selectorId ?? ""}`
    : target.kind === "pdf-annotation"
      ? `pdf:${target.paperId}:${target.annotationId}`
      : target.kind === "artifact-annotation"
        ? `artifact-annotation:${target.artifactId}:${target.annotationId}`
        : `external-file:${target.mountId}:${target.path}`;
}
