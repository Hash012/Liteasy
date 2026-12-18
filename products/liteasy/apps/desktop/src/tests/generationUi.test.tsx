import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ArtifactTaskPanel } from "../app/features/artifacts/ArtifactTaskPanel";
import { GenerationConfirmationCard } from "../app/features/assistant/GenerationConfirmationCard";
import type { ArtifactTask } from "../app/features/artifacts/artifact.types";

test("generation confirmation separates the request from extra requirements and blocks insufficient sources", () => {
  const confirm = vi.fn();
  render(<FluentProvider theme={webLightTheme}><GenerationConfirmationCard type="comparison_table" sources={["Finance.pdf"]}
    input="生成两篇论文的对比表，重点看研究方法" requirements="生成两篇论文的对比表，重点看研究方法，限定为金融论文" onCancel={() => {}} onConfirm={confirm} /></FluentProvider>);
  expect(screen.getByText("请使用 @ 添加至少 2 份资料。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "生成对比表" })).toBeDisabled();
  expect(screen.getByText("原请求").nextElementSibling).toHaveTextContent("生成两篇论文的对比表，重点看研究方法");
  fireEvent.click(screen.getByRole("button", { name: "生成对比表" }));
  expect(confirm).not.toHaveBeenCalled();
});

test("task panel renders an empty state and task controls grouped by status", () => {
  const { rerender } = render(<FluentProvider theme={webLightTheme}><ArtifactTaskPanel tasks={[]} /></FluentProvider>);
  expect(screen.getByText(/生成任务会显示在这里/)).toBeInTheDocument();
  const running: ArtifactTask = { id: "task-1", type: "tree", status: "running", stage: "retrieving_evidence", progress: 0, message: "正在整理章节证据", sourcePaperIds: ["paper-1"] };
  const cancel = vi.fn(), open = vi.fn();
  rerender(<FluentProvider theme={webLightTheme}><ArtifactTaskPanel tasks={[running]} onCancel={cancel} onOpenTask={open} onOpenConversation={open} /></FluentProvider>);
  expect(screen.getByRole("region", { name: "进行中" })).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(cancel).toHaveBeenCalledWith("task-1");
  fireEvent.click(screen.getByRole("button", { name: "返回发起对话" }));
  expect(open).toHaveBeenCalledWith("task-1");
});

test("task panel names reader-only variable tasks", () => {
  const task: ArtifactTask = { id: "variables", type: "paper_variables", status: "running", stage: "retrieving_evidence", progress: 0, message: "正在整理变量" };
  render(<FluentProvider theme={webLightTheme}><ArtifactTaskPanel tasks={[task]} /></FluentProvider>);
  expect(screen.getByText(/变量总览 ·/)).toBeInTheDocument();
  expect(screen.queryByText(/paper_variables/)).not.toBeInTheDocument();
});
