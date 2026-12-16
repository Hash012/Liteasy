import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { AdminApiClient } from "../api";
import { ProviderConnectionsView } from "../ProviderConnectionsView";

test("saves a write-only retrieval key and clears the field", async () => {
  const user = userEvent.setup();
  let configured = false;
  const mutateProvider = vi.fn(async () => {
    configured = true;
    return { saved: true };
  });
  const api = {
    providerConfiguration: vi.fn(async () => ({
      available: true, chatModels: [], connections: [], retrieval: { configured, revision: configured ? 1 : 0 }
    })),
    mutateProvider
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="retrieval" refreshKey={0} writable />);
  const input = await screen.findByLabelText("新 API Key");
  expect(input).toHaveAttribute("type", "password");
  await user.type(input, "fixture-retrieval-key");
  await user.type(screen.getByLabelText("操作原因"), "配置 Semantic Scholar 检索");
  await user.click(screen.getByRole("button", { name: "保存 API Key" }));
  expect(await screen.findByText("已配置。移除后将使用无密钥请求。")).toBeInTheDocument();
  expect(screen.getByLabelText("新 API Key")).toHaveValue("");
  expect(mutateProvider).toHaveBeenCalledWith(expect.objectContaining({
    action: "credential_set", reference: "retrieval:semantic-scholar", apiKey: "fixture-retrieval-key", expectedRevision: 0
  }));
});

test("only permits deletion of inactive models and routes", async () => {
  const user = userEvent.setup();
  const mutateProvider = vi.fn(async () => ({ saved: true }));
  const deleteVisualizationProviderRoute = vi.fn(async () => ({ deleted: true }));
  const api = {
    providerConfiguration: vi.fn(async () => ({ available: true, connections: [], retrieval: { configured: false, revision: 0 },
      chatModels: [{ id: "active", model: "active", enabled: true, tested: true, revision: 1 },
        { id: "inactive", model: "inactive", enabled: false, tested: true, revision: 2 }] })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [
      { routeId: "enabled-route", enabled: true, operations: [], revision: 1 },
      { routeId: "disabled-route", enabled: false, operations: [], revision: 2 }
    ] })), mutateProvider, deleteVisualizationProviderRoute
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  const active = (await screen.findByText("active")).closest("tr")!;
  const inactive = screen.getByText("inactive").closest("tr")!;
  expect(within(active).getByRole("button", { name: "删除" })).toBeDisabled();
  await user.click(within(inactive).getByRole("button", { name: "删除" }));
  const modelForm = screen.getByText("确认删除此模型。").closest("form")!;
  await user.type(within(modelForm).getByLabelText("操作原因"), "删除不再使用的模型");
  await user.click(within(modelForm).getByRole("button", { name: "确认删除" }));
  expect(mutateProvider).toHaveBeenCalledWith(expect.objectContaining({ action: "chat_delete", id: "inactive", expectedRevision: 2 }));
  expect(screen.getByRole("button", { name: "删除 enabled-route" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "删除 disabled-route" }));
  const routeForm = screen.getByText("确认删除路由 disabled-route。").closest("form")!;
  await user.type(within(routeForm).getByLabelText("操作原因"), "删除不再使用的路由");
  await user.click(within(routeForm).getByRole("button", { name: "确认删除" }));
  expect(deleteVisualizationProviderRoute).toHaveBeenCalledWith(expect.objectContaining({ routeId: "disabled-route", expectedRevision: 2 }));
});

test("saves a per-model reasoning effort with the current revision and an audit reason", async () => {
  const user = userEvent.setup();
  const mutateProvider = vi.fn(async () => ({ saved: true }));
  const api = {
    providerConfiguration: vi.fn(async () => ({ available: true, connections: [], retrieval: { configured: false, revision: 0 },
      chatModels: [{ id: "active", model: "gpt-6.1-terra", enabled: true, tested: true, revision: 4, reasoningEffort: "high" }] })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [] })),
    mutateProvider
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  await user.selectOptions(await screen.findByRole("combobox", { name: "gpt-6.1-terra 推理强度" }), "medium");
  const form = screen.getByText("确认将此模型推理强度设为 medium。").closest("form")!;
  await user.type(within(form).getByLabelText("操作原因"), "调整模型推理强度");
  await user.click(within(form).getByRole("button", { name: "保存推理强度" }));
  expect(mutateProvider).toHaveBeenCalledWith(expect.objectContaining({
    action: "chat_reasoning_set", id: "active", expectedRevision: 4, reasoningEffort: "medium", reason: "调整模型推理强度"
  }));
});

test("uses a saved connection when configuring the image route", async () => {
  const user = userEvent.setup();
  const saveVisualizationProviderRoute = vi.fn(async ({ route }) => ({ route }));
  const api = {
    providerConfiguration: vi.fn(async () => ({
      available: true, retrieval: { configured: false, revision: 0 }, chatModels: [],
      connections: [{ name: "AI supplier", origin: "https://supplier.example", baseUrl: "https://supplier.example/v1", reference: "viz-secret:supplier", revision: 1, configured: true, purpose: "image" }]
    })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [] })),
    saveVisualizationProviderRoute
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  const routes = (await screen.findByRole("heading", { name: "可视化模型路由" })).closest("section")!;
  const form = within(routes);
  await user.click(form.getByRole("button", { name: "新增路由" }));
  expect(form.getByRole("combobox", { name: /用途/ })).toHaveValue("image_generation");
  await user.selectOptions(form.getByLabelText("服务商连接"), "viz-secret:supplier https://supplier.example");
  const routeId = form.getByLabelText("路由 ID");
  await user.type(routeId, "内测4");
  expect(routeId).toBeInvalid();
  await user.clear(routeId);
  await user.type(routeId, "image-route");
  expect(routeId).toBeValid();
  await user.type(form.getByLabelText("模型 ID"), "image-model");
  expect(form.getByText(/科学示意图 · 图片生成/)).toBeVisible();
  expect(form.queryByRole("checkbox", { name: /电路图/ })).toBeNull();
  await user.type(form.getByLabelText("操作原因"), "配置图片生成测试路由");
  await user.click(form.getByRole("button", { name: "保存路由" }));
  expect(saveVisualizationProviderRoute).toHaveBeenCalledWith(expect.objectContaining({
    expectedRevision: 0,
    route: expect.objectContaining({
      enabled: false, endpoint: "https://supplier.example/v1/images/generations",
      secretRef: "viz-secret:supplier", operations: ["image_generation", "validation"], modalities: ["raster_illustration"], timeoutMs: 240000
    })
  }));
});

test("saves independent LLM and image connection forms", async () => {
  const user = userEvent.setup();
  const mutateProvider = vi.fn(async () => ({ saved: true }));
  const api = {
    providerConfiguration: vi.fn(async () => ({ available: true, connections: [], chatModels: [], retrieval: { configured: false, revision: 0 } })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [] })), mutateProvider
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  const imageForm = (await screen.findByRole("heading", { name: "新增图片生成连接" })).nextElementSibling as HTMLElement;
  const llmForm = screen.getByRole("heading", { name: "新增对话与结构化生成连接" }).nextElementSibling as HTMLElement;
  for (const [form, name, key] of [[llmForm, "LLM", "llm-key"], [imageForm, "Image", "image-key"]] as const) {
    await user.type(within(form).getByLabelText("连接名称"), name);
    await user.type(within(form).getByLabelText("API 基础地址"), "https://supplier.example/v1");
    await user.type(within(form).getByLabelText("API Key"), key);
    await user.type(within(form).getByLabelText("操作原因"), "配置服务商连接测试");
    await user.click(within(form).getByRole("button", { name: name === "LLM" ? "保存对话连接" : "保存图片连接" }));
  }
  expect(mutateProvider).toHaveBeenCalledWith(expect.objectContaining({ purpose: "llm", apiKey: "llm-key" }));
  expect(mutateProvider).toHaveBeenCalledWith(expect.objectContaining({ purpose: "image", apiKey: "image-key" }));
});

test("displays each structured route contract result and highlights failures", async () => {
  const user = userEvent.setup();
  const api = {
    listVisualizationProviderRoutes: vi.fn(async () => ({
      routes: [{
        routeId: "test-route", revision: 3, enabled: false, operations: ["structured_generation", "validation"],
        modalities: ["semantic_graph", "physics_process"]
      }]
    })),
    providerConfiguration: vi.fn(async () => ({
      available: true, retrieval: { configured: false, revision: 0 }, chatModels: [], connections: []
    })),
    testVisualizationProviderRoute: vi.fn(async () => ({
      probe: { checks: [
        { modality: "semantic_graph", version: 2, passed: true },
        { modality: "physics_process", version: 2, passed: false, code: "visualization_provider_contract_invalid" }
      ] }
    }))
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  await user.click(await screen.findByRole("button", { name: "测试 test-route" }));
  const routeSection = screen.getByRole("heading", { name: "可视化模型路由" }).closest("section")!;
  await user.type(within(routeSection).getByLabelText("操作原因"), "验证已配置的结构化路由");
  await user.click(screen.getByRole("button", { name: "运行路由测试" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("semantic_graph 生成契约通过。physics_process 失败");
  expect(api.testVisualizationProviderRoute).toHaveBeenCalledWith({
    routeId: "test-route", expectedRevision: 3, reason: "验证已配置的结构化路由"
  });
});
