import { isMacKeyboard } from "../workbench/workbenchCommands";

export function noteSaveFeedback(state: {
  dirty: boolean;
  busy: boolean;
  conflict?: boolean;
  recovery?: boolean;
  failed?: boolean;
  paused?: boolean;
  autosave?: boolean;
  shortcut?: boolean;
}) {
  if (state.recovery) return "有草稿待处理";
  if (state.conflict) return "版本已变化，草稿保留";
  if (state.busy) return state.dirty ? "正在保存…" : "正在处理…";
  if (state.failed) return state.dirty ? "保存失败 · 草稿保留" : "请检查当前文件";
  if (!state.dirty) return "已保存";
  if (state.paused) return "自动保存已暂停 · 草稿保留";
  if (state.autosave) return "等待自动保存…";
  return state.shortcut ? `未保存 · ${isMacKeyboard() ? "⌘" : "Ctrl"}+S 保存` : "未保存";
}
