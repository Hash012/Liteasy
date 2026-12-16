import type { ArtifactType } from "../artifacts/artifact.types";

export type GenerationCapability = {
  aliases: readonly string[];
  batch: boolean;
  command: string;
  defaultScale: string;
  detail: string;
  label: string;
  minimumSources: number;
  promptTask: ArtifactType;
  resultType: ArtifactType;
  sourceTypes: readonly ["paper"];
};

export const generationCapabilities = [
  { type: "thin_reading", label: "薄读", detail: "逐篇梳理研究问题、方法和结论", aliases: ["薄读", "深入阅读"], command: "/生成薄读", sourceTypes: ["paper"], minimumSources: 1, batch: true, promptTask: "thin_reading", resultType: "thin_reading", defaultScale: "每篇论文生成一份薄读" },
  { type: "tree", label: "生成提纲", detail: "围绕所选论文组织主题与论点", aliases: ["提纲", "文献树"], command: "/制作提纲", sourceTypes: ["paper"], minimumSources: 1, batch: false, promptTask: "tree", resultType: "tree", defaultScale: "30–60 个节点" },
  { type: "mindmap", label: "生成思维导图", detail: "串联概念、方法与证据", aliases: ["思维导图", "脑图"], command: "/生成思维导图", sourceTypes: ["paper"], minimumSources: 1, batch: false, promptTask: "mindmap", resultType: "mindmap", defaultScale: "3–5 层主要结构" },
  { type: "layered_graph", label: "生成关系图", detail: "展示研究主题、方法与证据之间的关系", aliases: ["关系图", "关联图"], command: "/生成分层关系图", sourceTypes: ["paper"], minimumSources: 1, batch: false, promptTask: "layered_graph", resultType: "layered_graph", defaultScale: "覆盖核心概念与证据" },
  { type: "comparison_table", label: "生成对比表", detail: "比较多篇论文的贡献与差异", aliases: ["对比表", "比较表"], command: "/生成对比表", sourceTypes: ["paper"], minimumSources: 2, batch: false, promptTask: "comparison_table", resultType: "comparison_table", defaultScale: "依据论文选择核心维度" },
  { type: "ppt", label: "生成 PPT", detail: "制作有文献依据的演示文稿", aliases: ["PPT", "幻灯片", "演示文稿"], command: "/制作PPT", sourceTypes: ["paper"], minimumSources: 1, batch: false, promptTask: "ppt", resultType: "ppt", defaultScale: "8–12 页" }
] satisfies readonly (GenerationCapability & { type: ArtifactType })[];

export function getGenerationCapability(type: ArtifactType) {
  return generationCapabilities.find((capability) => capability.type === type);
}

/** Detect an explicit request to create a saved artifact; questions and negations remain ordinary chat. */
export function recognizeGenerationCapability(message: string): ArtifactType | null {
  const text = message.trim();
  if (!text) return null;
  if (/^\/(?:薄读|文献树)(?:$|[\s，,。:：])/.test(text)) return text.startsWith("/薄读") ? "thin_reading" : "tree";
  if (/^thin[ _-]?reading$/i.test(text)) return "thin_reading";
  const command = generationCapabilities.find(({ command }) => {
    const value = command.slice(1);
    return text.startsWith(command) && (text.length === command.length || /^[\s，,。:：]/.test(text.slice(command.length))) ||
      text.startsWith(`/${value}`) && (text.length === value.length + 1 || /^[\s，,。:：]/.test(text.slice(value.length + 1)));
  });
  if (command) return command.type;
  // A selected slash command remains the task when its trailing text mentions other artifact types.
  const selectedInlineCommand = generationCapabilities.find(({ command }) => {
    const value = command.slice(1);
    return new RegExp(`(?:^|\\s)/?${value}(?:$|[\\s，,。:：])`).test(text);
  });
  if (selectedInlineCommand) return selectedInlineCommand.type;
  if (/^(?:请问|我想知道|你知道)?\s*(?:如何|怎么|怎样|how (?:do|can|to))|(?:PPT|幻灯片|演示文稿|大纲|提纲|slides?).{0,6}(?:是什么|怎么用|如何使用|的区别)/i.test(text)) return null;
  if (/(?:不要|不用|别|do not|don't).{0,16}(?:生成|制作|做|画|薄读|create|generate|draw)/i.test(text)) return null;
  if (/(?:审阅|分析|解释|总结).{0,8}(?:生成的|已有|这份|这个|所选|上面|刚才的)?薄读/.test(text) && !/(?:重新|继续)?生成(?:一份|一个|新的)?薄读/.test(text)) return null;
  if (/(?:薄读|thin[ _-]?reading).{0,5}(?:是什么|什么意思|怎么用|如何使用|的区别)/i.test(text)) return null;
  const explicit = /(?:生成|做|制作|画|绘制|create|generate|draw|整理成|总结成)/i.test(text);
  if (/薄读|thin[ _-]?read(?:ing)?|深入阅读/i.test(text) && /(?:帮我|请|为这篇|这篇|论文|生成|做|制作|进行|start|create|generate)/i.test(text) && !/(?:结合|解释|审阅|分析).{0,6}(?:这份|已有|生成的|薄读)/.test(text)) return "thin_reading";
  if (!explicit && !/^(?:请)?(?:帮我)?(?:总结|整理)(?:文献树|提纲|大纲)/.test(text)) return null;
  if (/关系图|分层图|obsidian|星图|关系网络/i.test(text)) return "layered_graph";
  if (/思维导图|脑图|mind\s?map/i.test(text)) return "mindmap";
  if (/ppt|powerpoint|slides?|演示文稿|幻灯片/i.test(text)) return "ppt";
  if (/对比表|对比矩阵|comparison table/i.test(text)) return "comparison_table";
  if (/薄读|thin[ _-]?read(?:ing)?|深入阅读/i.test(text)) return "thin_reading";
  if (/文献树|树状图|树形图|树形展开|提纲|大纲|outline/i.test(text)) return "tree";
  return null;
}
