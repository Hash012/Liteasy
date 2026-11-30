import { agentContextLimit, withModelContextBudget } from "../app/features/context/modelContextBudget";
import { createSettingsStore } from "../app/features/settings/settings.store";

afterEach(() => localStorage.clear());

test("rejects oversized requests before a provider call and accounts for schemas and images", async () => {
  const generateAnswer = vi.fn();
  const report = vi.fn();
  const gateway = withModelContextBudget({ generateAnswer }, 4096, report);
  await expect(gateway.generateAnswer({ model: "test", provider: "test", prompt: "x".repeat(10000) }))
    .rejects.toThrow("上下文预算");
  await expect(gateway.generateAnswer({ model: "test", provider: "test", prompt: "brief",
    outputFormat: { name: "large", strict: true, schema: { description: "x".repeat(10000) } } })).rejects.toThrow("上下文预算");
  await expect(gateway.generateAnswer({ model: "test", provider: "test", prompt: "brief",
    images: Array.from({ length: 3 }, () => ({ label: "figure", mediaType: "image/png", base64: "AAAAAAAAAAAAAAAA" })) })).rejects.toThrow("上下文预算");
  expect(generateAnswer).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ maxTokens: 4096, estimated: true }));
});

test.each([undefined, "-1", "32768", "131072", "262144"])("defaults to 258,000 for the missing or unsupported preference %s", (preference) => {
  if (preference !== undefined) {
    localStorage.setItem("liteasy.model-connection.v1", JSON.stringify({ "assistant.context_window": preference }));
  }
  expect(createSettingsStore().getState()["assistant.context_window"]).toBe("258000");
});

test.each(["65536", "127000", "258000", "372000"])("persists the selected context limit %s and applies it to the runtime budget", (value) => {
  createSettingsStore().apply({ intent: "update_setting", target: "assistant.context_window", value });
  const settings = createSettingsStore().getState();
  expect(settings["assistant.context_window"]).toBe(value);
  expect(agentContextLimit(settings["assistant.context_window"])).toBe(Number(value));
});

test("rejects non-preset setting updates and defaults invalid runtime budgets", () => {
  const store = createSettingsStore();
  expect(() => store.apply({ intent: "update_setting", target: "assistant.context_window", value: "131072" })).toThrow();
  expect(agentContextLimit("NaN")).toBe(258_000);
  expect(agentContextLimit("372001")).toBe(258_000);
});
