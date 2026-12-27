import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { QuickAskSurface } from "../app/features/pdf/QuickAskSurface";

const props = {
  open: true, page: 1, excerpt: "原文", width: 360, instruction: "解释", taskPicker: null,
  primaryAction: "解释选段", phase: "saved", ready: true, busy: false, error: "",
  text: "第一份答案", attemptId: "one", onInstruction: vi.fn(), onStop: vi.fn(),
  onClose: vi.fn(), onSubmit: vi.fn(), onRetrySave: vi.fn(), onDiscard: vi.fn(), onSavePreset: vi.fn()
} as const;

function clipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>();
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  return writeText;
}
const copy = () => screen.getByRole("button", { name: "复制回答" });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("copy confirms a completed write for 1.2s and keeps focus on the same control", async () => {
  vi.useFakeTimers();
  const write = clipboard();
  let finish!: () => void;
  write.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<QuickAskSurface {...props} />);
  const button = copy();
  button.focus();
  await act(async () => { fireEvent.click(button); });
  expect(write).toHaveBeenCalledWith(props.text);
  expect(copy()).toBe(button);
  await act(async () => finish());
  expect(button).toHaveAccessibleName("已复制");
  expect(button).toHaveFocus();
  act(() => { vi.advanceTimersByTime(1200); });
  expect(copy()).toBe(button);
});

test("out-of-order writes respect the latest failure and retry", async () => {
  const write = clipboard();
  let late!: () => void;
  write.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
  render(<QuickAskSurface {...props} />);
  await act(async () => { fireEvent.click(copy()); fireEvent.click(copy()); });
  await act(async () => late());
  expect(screen.getByRole("alert")).toHaveTextContent("复制失败");
  await act(async () => { fireEvent.click(copy()); });
  expect(screen.getByRole("button", { name: "已复制" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("discard copy feedback on streamed text, regeneration with identical text and close", async () => {
  const write = clipboard().mockResolvedValue(undefined);
  const ui = render(<QuickAskSurface {...props} />);
  await act(async () => { fireEvent.click(copy()); });
  ui.rerender(<QuickAskSurface {...props} text="后续分片" />);
  expect(copy()).toBeEnabled();
  let late!: () => void;
  write.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  await act(async () => { fireEvent.click(copy()); });
  ui.rerender(<QuickAskSurface {...props} text="后续分片" attemptId="two" />);
  await act(async () => late());
  expect(copy()).toBeEnabled();
  await act(async () => { fireEvent.click(copy()); });
  ui.rerender(<QuickAskSurface {...props} open={false} text="后续分片" attemptId="two" />);
  ui.rerender(<QuickAskSurface {...props} text="后续分片" attemptId="two" />);
  expect(copy()).toBeEnabled();
});

test("the keyboard action retries a failed save without regenerating a finished answer", () => {
  render(<QuickAskSurface {...props} phase="save_failed" error="disk full" />);
  const control = screen.getByRole("button", { name: "问题与选段" });
  fireEvent.keyDown(control, { ctrlKey: true, key: "Enter", repeat: true });
  fireEvent.keyDown(control, { ctrlKey: true, key: "Enter", isComposing: true });
  fireEvent.keyDown(control, { metaKey: true, key: "Enter" });
  expect(props.onRetrySave).toHaveBeenCalledTimes(1);
  expect(props.onSubmit).not.toHaveBeenCalled();
});
