import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, onTestFinished, test, vi } from "vitest";
import { mockFocusLayout } from "./fixtures/mockFocusLayout";
import { AssistantSessionController as AssistantPane } from "../app/controllers/assistant/AssistantSessionController";
import { getGenerationPrompt } from "../app/features/ai-prompts/generationPrompts";
import type { AssistantContextToken } from "../app/features/assistant/assistant.types";
import { ObjectWorkbenchContext, type ObjectWorkbenchPort } from "../app/features/objects/objectWorkbenchPort";
import { ASSET_CONTEXT_MIME } from "../app/features/object-transfer/assetContextTransfer";
import { createAgentApplicationService } from "../app/controllers/agent/agentApplicationService";
import { createFrontendAgentClient } from "../app/features/agent-api/frontendAgentClient";

const note: AssistantContextToken = { id: "note", label: "CicN", kind: "object", prompt: "", detail: "已固定版本",
  contextRefs: [{ objectId: "cicn", revision: "v1" }] };

function setup(resolve = vi.fn(async () => note)) {
  const api = createAgentApplicationService({ supportsObjectContext: true, resolveContext: () => ({}),
    executeCommand: () => ({ events: [], settingsChanged: false }), executeKnowledge: async () => ({ message: "已处理。" }) });
  const submit = vi.spyOn(api, "submitTurn");
  const generate = vi.fn(() => "已启动生成。");
  const attachment = { ref: note.contextRefs![0], refs: note.contextRefs, title: note.label, kind: "content.note" };
  const port = { scopeId: "local", resolveLiteasyPath: vi.fn(async () => [attachment]),
    receiveContextDrop: vi.fn(async () => [attachment]) } as unknown as ObjectWorkbenchPort;
  const view = render(<ObjectWorkbenchContext.Provider value={port}>
    <AssistantPane agentClient={createFrontendAgentClient(api)} onGenerateArtifact={generate}
      contextSuggestions={[{ id: "note", label: "CicN", trigger: "@", resolveToken: resolve },
        { id: "paper", label: "Cicada", trigger: "@", token: { ...note, id: "paper", label: "Cicada", contextRefs: [{ objectId: "cicada", revision: "v1" }] } }]}
      selectedSetStatus={{ importedCount: 0, selectedCount: 0, selectionLocked: false }} />
  </ObjectWorkbenchContext.Provider>);
  const input = screen.getByPlaceholderText("输入你的问题或命令") as HTMLTextAreaElement;
  return { ...view, input, submit, generate, user: userEvent.setup() };
}

function placeCaret(input: HTMLTextAreaElement, value: string, caret: number) {
  fireEvent.change(input, { target: { value } });
  input.focus();
  input.setSelectionRange(caret, caret);
  fireEvent.select(input);
}

async function selectNoteInBrowser(user: ReturnType<typeof userEvent.setup>) {
  // Tabster needs layout to focus a child and keep the open dialog accessible in jsdom.
  onTestFinished(mockFocusLayout());
  await user.click(screen.getByRole("button", { name: "添加上下文" }));
  const dialog = await screen.findByRole("dialog", { name: "上下文资产浏览器" });
  const browser = within(dialog);
  await user.click(await browser.findByRole("checkbox", { name: "选择 CicN" }));
  return browser;
}

test.each(["mention", "browser", "path", "drop"])("%s inserts the name in prose and sends the same text with pinned context", async (source) => {
  const { input, user, submit, container } = setup();
  placeCaret(input, source === "mention" ? "往 @CicN 里面写入 hello" : "往 里面写入 hello", source === "mention" ? 7 : 2);
  if (source === "mention") await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  else if (source === "browser") {
    const browser = await selectNoteInBrowser(user);
    await user.click(browser.getByRole("button", { name: "添加所选（1）" }));
  } else if (source === "path") fireEvent.paste(input, { clipboardData: { getData: () => "liteasy://objects/cicn?scope=local" } });
  else fireEvent.drop(input, { dataTransfer: { types: [ASSET_CONTEXT_MIME], getData: (type: string) => type === ASSET_CONTEXT_MIME ? "asset" : "" } });
  await waitFor(() => expect(input).toHaveValue("往 CicN 里面写入 hello"));
  expect(container.querySelector(".assistant-input-highlight .assistant-inline-context")).toHaveTextContent("CicN");
  if (source === "browser") await user.click(screen.getAllByRole("button", { name: "返回对话" })[0]);
  await user.click(await screen.findByRole("button", { name: "发送" }));
  await screen.findByText("已处理。");
  expect(submit.mock.calls[0][0]).toMatchObject({ input: { message: "往 CicN 里面写入 hello" }, contextRefs: note.contextRefs });
  expect(container.querySelector(".assistant-user-message-content strong.assistant-inline-context")).toHaveTextContent("CicN");
  await user.click(screen.getByRole("button", { name: "编辑消息" }));
  expect(input).toHaveValue("往 CicN 里面写入 hello");
  expect(screen.queryByLabelText("已添加到对话上下文")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "预览上下文：CicN" }));
  expect(screen.getByRole("button", { name: "移除上下文：CicN" })).toBeInTheDocument();
});

test("batch additions preserve order at the original caret and do not duplicate attachments", async () => {
  const { input, user } = setup();
  placeCaret(input, "比较 的内容", 3);
  const browser = await selectNoteInBrowser(user);
  await user.click(browser.getByRole("checkbox", { name: "选择 Cicada" }));
  await user.click(browser.getByRole("button", { name: "添加所选（2）" }));
  await waitFor(() => expect(input).toHaveValue("比较 CicN Cicada 的内容"));
  // The picker remains modal for batch additions; the composer is deliberately
  // hidden from the accessibility tree until the user returns to the chat.
  await user.click(screen.getAllByRole("button", { name: "返回对话" })[0]);
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^预览上下文：/ })).toHaveLength(2));
  expect(screen.queryByLabelText("已添加到对话上下文")).not.toBeInTheDocument();
});

test("resolving a mention retains text typed while waiting and inserts nothing on failure", async () => {
  let finish!: (token: AssistantContextToken) => void;
  const resolve = vi.fn(() => new Promise<AssistantContextToken>((done) => { finish = done; }));
  const { input, user } = setup(resolve);
  placeCaret(input, "往 @CicN 里面写入", 7);
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  fireEvent.change(input, { target: { value: "请往 @CicN 里面写入 hello" } });
  await act(async () => { finish(note); });
  expect(input).toHaveValue("请往 CicN 里面写入 hello");
  await user.click(screen.getByRole("button", { name: "预览上下文：CicN" }));
  expect(input).toHaveValue("请往 CicN 里面写入 hello");
  await user.click(screen.getByRole("button", { name: "移除上下文：CicN" }));
  expect(input).toHaveValue("请往  里面写入 hello");
  await user.click(input);
  await user.keyboard("{Control>}z{/Control}");
  expect(input).toHaveValue("请往 CicN 里面写入 hello");
  expect(screen.getByRole("button", { name: "预览上下文：CicN" })).toBeInTheDocument();
  await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(input).toHaveValue("请往  里面写入 hello");
  resolve.mockRejectedValueOnce(new Error("资源读取失败"));
  placeCaret(input, "往 @CicN 里面写入", 7);
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  await screen.findByText("资源读取失败");
  expect(input).toHaveValue("往 @CicN 里面写入");
  expect(screen.queryByRole("button", { name: "移除上下文：CicN" })).not.toBeInTheDocument();
});

test("a pending context addition never inserts its name into a different session", async () => {
  let finish!: (token: AssistantContextToken) => void;
  const { input, user } = setup(vi.fn(() => new Promise<AssistantContextToken>((done) => { finish = done; })));
  placeCaret(input, "往 @CicN 里面写入", 7);
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  await user.click(screen.getByRole("button", { name: "新建", exact: true }));
  await user.type(input, "另一段对话");
  await act(async () => { finish(note); });
  expect(input).toHaveValue("另一段对话");
  expect(screen.queryByRole("button", { name: "移除上下文：CicN" })).not.toBeInTheDocument();
});

test("a context name containing 薄读 never becomes a generation command, but explicit generation still works", async () => {
  const { input, user, submit, generate } = setup(vi.fn(async () => ({ ...note, label: "注意力薄读" })));
  await user.type(input, "@CicN");
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  await waitFor(() => expect(input).toHaveValue("注意力薄读 "));
  await user.type(input, "请解释核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("已处理。");
  expect(submit.mock.calls[0][0]).toMatchObject({ input: { message: "注意力薄读 请解释核心方法" } });
  expect(generate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "编辑消息" }));
  input.setSelectionRange(input.value.length, input.value.length);
  await user.keyboard(" 生成 PPT");
  await user.click(screen.getByRole("button", { name: "更新并发送" }));
  await user.click(await screen.findByRole("button", { name: "生成 PPT" }));
  await waitFor(() => expect(generate).toHaveBeenCalledWith("ppt", undefined, expect.stringContaining("注意力薄读 请解释核心方法 生成 PPT"), note.contextRefs, getGenerationPrompt("ppt"), expect.objectContaining({ kind: "conversation_action", parentConversationId: expect.any(String), triggerMessageId: expect.any(String) })));
});

test("adjacent resources remain separate tags and native paths only appear in normalized tooltips", async () => {
  const path = String.raw`\\?\D:\LiteasyData\AgentMem\Larimar.pdf`;
  const { input, user, container } = setup(vi.fn(async () => ({ ...note, detail: path })));
  await user.type(input, "@CicN");
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  await waitFor(() => expect(input).toHaveValue("CicN "));
  await user.type(input, "@Cicada");
  await user.click(screen.getByRole("button", { name: /^@ Cicada/ }));
  expect(container.querySelectorAll(".assistant-input-highlight .assistant-inline-context")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "预览上下文：CicN" }));
  expect(screen.getByLabelText("上下文预览")).toHaveTextContent(String.raw`D:\LiteasyData\AgentMem\Larimar.pdf`);
  await user.click(input);
  await user.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("已处理。");
  expect(container.querySelectorAll(".assistant-message-token")).toHaveLength(0);
  const tags = container.querySelectorAll(".assistant-user-message-content .assistant-inline-context");
  expect(tags).toHaveLength(2);
  expect(tags[0]).toHaveTextContent(/^CicN$/);
  expect(tags[0]).toHaveAttribute("title", `CicN\n${String.raw`D:\LiteasyData\AgentMem\Larimar.pdf`}`);
  expect(tags[0]).toHaveAttribute("aria-label", "CicN");
  expect(tags[1]).toHaveTextContent(/^Cicada$/);
  expect(container.querySelector(".assistant-messages")).not.toHaveTextContent("LiteasyData");
});

test("a follow-up preserves the last context reading until its own request reports usage", async () => {
  let finish!: () => void;
  let count = 0;
  let history: unknown;
  const api = createAgentApplicationService({ executeCommand: () => ({ events: [], settingsChanged: false }),
    executeKnowledge: async (input) => {
      if (++count === 2) {
        history = input.conversationHistory;
        await new Promise<void>((resolve) => { finish = resolve; });
      }
      input.reportContextUsage?.({ usedTokens: count === 1 ? 16384 : 8192, maxTokens: 32768, estimated: true,
        history: { totalTurns: count - 1, includedTurns: count - 1, compactedTurns: 0 } });
      return { message: count === 1 ? "实验编号是 73" : "仍然保留编号 73" };
    } });
  const view = render(<AssistantPane agentClient={createFrontendAgentClient(api)} selectedSetStatus={{ importedCount: 0, selectedCount: 0, selectionLocked: false }} />);
  const user = userEvent.setup(), input = screen.getByPlaceholderText("输入你的问题或命令");
  await user.type(input, "记住实验编号 73"); await user.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("实验编号是 73");
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "16384");
  await user.type(input, "再说一遍"); await user.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  expect(history).toEqual([{ user: expect.stringContaining("记住实验编号 73"), assistant: "实验编号是 73" }]);
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "16384");
  await act(async () => finish());
  await screen.findByText("仍然保留编号 73");
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "8192");
  await user.hover(screen.getByRole("meter"));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("完整载入 1 轮");
  view.unmount(); api.dispose();
});


test("removing repeated mentions keeps the intervening resource and undo restores both", async () => {
  const { input, user, submit } = setup();
  for (const label of ["CicN", "Cicada", "CicN"]) {
    await user.type(input, `@${label}`);
    await user.click(screen.getByRole("button", { name: new RegExp(`^@ ${label}`) }));
  }
  expect(input).toHaveValue("CicN Cicada CicN ");
  await user.click(screen.getAllByRole("button", { name: "预览上下文：CicN" })[0]);
  await user.click(screen.getByRole("button", { name: "移除上下文：CicN" }));
  expect(input).toHaveValue(" Cicada  ");
  expect(screen.getByRole("button", { name: "预览上下文：Cicada" })).toBeInTheDocument();
  await user.click(input);
  await user.keyboard("{Control>}z{/Control}");
  expect(input).toHaveValue("CicN Cicada CicN ");
  await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("已处理。");
  expect(submit.mock.calls[0][0]).toMatchObject({ contextRefs: [{ objectId: "cicada", revision: "v1" }] });
});

test("sending trims whitespace without losing reference identity or restoring a previous draft on undo", async () => {
  const { input, user, container, submit, generate } = setup(vi.fn(async () => ({ ...note, label: "注意力薄读" })));
  await user.type(input, "  @CicN");
  await user.click(screen.getByRole("button", { name: /^@ CicN/ }));
  await user.type(input, "请解释核心方法  ");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("已处理。");
  expect(generate).not.toHaveBeenCalled();
  expect(submit.mock.calls[0][0]).toMatchObject({ contextRefs: note.contextRefs });
  expect(container.querySelector(".assistant-user-message-content .assistant-inline-context")).toHaveTextContent("注意力薄读");
  await user.click(input);
  await user.keyboard("{Control>}z{/Control}");
  expect(input).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "编辑消息" }));
  await user.click(input);
  await user.keyboard("{Control>}z{/Control}");
  expect(input).toHaveValue("注意力薄读 请解释核心方法");
});
