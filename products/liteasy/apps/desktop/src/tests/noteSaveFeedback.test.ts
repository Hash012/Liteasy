import { expect, test } from "vitest";
import { noteSaveFeedback } from "../app/features/markdown/noteSaveFeedback";

test("a recovery draft, changed revision or failed write cannot claim that the note is saved", () => {
  const clean = { dirty: false, busy: false };
  const dirty = { ...clean, dirty: true };
  expect(noteSaveFeedback(clean)).toBe("已保存");
  expect(noteSaveFeedback({ ...clean, recovery: true })).toContain("待处理");
  expect(noteSaveFeedback({ ...clean, conflict: true })).toContain("版本已变化");
  expect(noteSaveFeedback({ ...dirty, busy: true })).toBe("正在保存…");
  expect(noteSaveFeedback({ ...dirty, failed: true })).toContain("草稿保留");
  expect(noteSaveFeedback({ ...dirty, autosave: true, paused: true })).toContain("已暂停");
  expect(noteSaveFeedback({ ...dirty, autosave: true })).toBe("等待自动保存…");
});
