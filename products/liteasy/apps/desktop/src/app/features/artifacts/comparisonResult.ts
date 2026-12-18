import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

const parser = unified().use(remarkParse).use(remarkGfm);
export const invalidComparison = "未能验证文献对比表，已隐藏原始回答。请重新生成。";

// Only a populated top-level table may cross the artifact boundary. Never
// promote fenced examples, instructions, or surrounding conversation to content.
export function comparisonResult(answer: string, paperCount = 2) {
  if (/工具与产品规则|生成系统提示词|目标产物模态|Agent核心上下文|^\s*(?:#+\s*)?输出格式(?:\s*$|[:：])|runtime action|<user-supplement>|输出\s*`?comparison_table|证据矩阵：|并行分析子任务记录/imu.test(answer)) return null;
  const tables = parser.parse(answer).children.filter(node => node.type === "table");
  const table = tables[0];
  if (tables.length !== 1 || !table.position || table.children.length < 2) return null;
  const width = table.children[0].children.length;
  if (width !== Math.max(2, paperCount) + 1 || table.children.some((row, index) =>
    row.children.length !== width || row.children.some((cell, column) => {
      if (!index && !column) return false;
      return !cell.children.length || cell.children.every(child => child.type === "text" && !child.value.trim());
    })
  )) return null;
  return answer.slice(table.position.start.offset, table.position.end.offset).trim();
}
