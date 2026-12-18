import { z } from "zod";

const nonBlank = (maximum: number) => z.string().min(1).max(maximum).refine((value) => Boolean(value.trim()), "内容不能为空白");
const id = nonBlank(200);
const references = z.array(id).max(100);
const slideSchema = z.strictObject({
  id,
  title: nonBlank(240),
  markdown: nonBlank(12_000),
  notes: z.string().max(4_000),
  evidenceIds: references
});
export const slidesArtifactSchema = z.strictObject({
  version: z.literal("liteasy.authored-artifact/v1"),
  kind: z.literal("slides"),
  title: nonBlank(160),
  slides: z.array(slideSchema).min(1).max(40)
});
export const outlineArtifactSchema = z.strictObject({
  version: z.literal("liteasy.authored-artifact/v1"),
  kind: z.literal("outline"),
  title: nonBlank(160),
  nodes: z.array(z.strictObject({
    id,
    parentId: id.nullable(),
    label: nonBlank(1_000),
    evidenceIds: references
  })).min(1).max(1_200)
});
export const authoredArtifactSchema = z.discriminatedUnion("kind", [slidesArtifactSchema, outlineArtifactSchema]);
export type AuthoredArtifact = z.infer<typeof authoredArtifactSchema>;

/** Validate model and stored content before publishing it as an application file. */
export function parseAuthoredArtifact(value: unknown, allowedEvidenceIds?: ReadonlySet<string>): AuthoredArtifact {
  const artifact = authoredArtifactSchema.parse(value);
  const entries = artifact.kind === "slides" ? artifact.slides : artifact.nodes;
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  if (entriesById.size !== entries.length) throw new Error("生成内容包含重复节点，请重试。");
  for (const entry of entries) {
    if (allowedEvidenceIds && entry.evidenceIds.some((ref) => !allowedEvidenceIds.has(ref))) {
      throw new Error("生成内容引用了未提供的来源，请重试。");
    }
  }
  if (artifact.kind === "outline") {
    const parents = new Map(artifact.nodes.map((node) => [node.id, node.parentId]));
    for (const node of artifact.nodes) {
      const seen = new Set<string>([node.id]);
      let parent = node.parentId;
      while (parent !== null) {
        if (!parents.has(parent) || seen.has(parent) || seen.size >= 20) {
          throw new Error("生成的大纲层级无效或过深，请重试。");
        }
        seen.add(parent);
        parent = parents.get(parent)!;
      }
    }
  }
  return artifact;
}

/** Check generated graph labels before publishing paper knowledge. */
export function validateKnowledgeOutline(artifact: Extract<AuthoredArtifact, { kind: "outline" }>, source: string) {
  const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
  const normalizedSource = normalize(source);
  for (const node of artifact.nodes) {
    const label = normalize(node.label);
    if (!node.evidenceIds.length) throw new Error("节点缺少原文证据");
    if (label.length > 240) throw new Error("节点文字过长，请将知识拆分为简短节点");
    if (/你是\s*liteasy|liteasy\s*学术工作台|根据当前选中的.{0,30}篇论文.{0,30}生成|全文只使用\s*markdown|节点标题写清|证据\s*id\s*只|交付前检查|只返回符合.{0,30}json|(?:you are|your task is)\s+(?:an?\s+)?(?:liteasy|assistant|agent)/i.test(label)) {
      throw new Error("节点包含任务指令");
    }
    if (/provided proper attribution is provided.{0,100}grants permission|copyright\s*©|all rights reserved|版权所有|未经.{0,20}(?:许可|授权).{0,20}(?:转载|复制)/i.test(label)) {
      throw new Error("节点包含版权声明");
    }
    if (label.length >= 80 && normalizedSource.includes(label)) {
      throw new Error("节点包含过长的原文摘录");
    }
  }
}

export function authoredArtifactMarkdown(artifact: AuthoredArtifact, referenceLabel?: (ids: readonly string[]) => string, options: { includeTitle?: boolean } = {}): string {
  const title = options.includeTitle === false ? [] : [`# ${artifact.title}`];
  if (artifact.kind === "slides") {
    return [...title, ...artifact.slides.map((slide) =>
      `## ${slide.title}\n\n${slide.markdown}${slide.notes ? `\n\n### 演讲备注\n\n${slide.notes}` : ""}${slide.evidenceIds.length && referenceLabel ? `\n\n**出处：** ${referenceLabel(slide.evidenceIds)}` : ""}`
    )].join("\n\n---\n\n");
  }
  const children = new Map<string | null, typeof artifact.nodes>();
  for (const node of artifact.nodes) {
    let siblings = children.get(node.parentId);
    if (!siblings) {
      siblings = [];
      children.set(node.parentId, siblings);
    }
    siblings.push(node);
  }
  const lines = title.length ? [...title, ""] : [];
  const visit = (parent: string | null, depth: number) => {
    for (const node of children.get(parent) ?? []) {
      lines.push(`${"  ".repeat(depth)}- ${node.label}${node.evidenceIds.length && referenceLabel ? `（出处：${referenceLabel(node.evidenceIds)}）` : ""}`);
      visit(node.id, depth + 1);
    }
  };
  visit(null, 0);
  return lines.join("\n");
}
