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

test("uses a saved connection when configuring the image route", async () => {
  const user = userEvent.setup();
  const saveVisualizationProviderRoute = vi.fn(async ({ route }) => ({ route }));
  const api = {
    providerConfiguration: vi.fn(async () => ({
      available: true, retrieval: { configured: false, revision: 0 }, chatModels: [],
      connections: [{ name: "AI supplier", origin: "https://supplier.example", baseUrl: "https://supplier.example/v1", reference: "viz-secret:supplier", revision: 1, configured: true }]
    })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [] })),
    saveVisualizationProviderRoute
  } as unknown as AdminApiClient;
  render(<ProviderConnectionsView api={api} mode="models" refreshKey={0} writable />);
  const routes = (await screen.findByRole("heading", { name: "可视化模型路由" })).closest("section")!;
  const form = within(routes);
  await user.click(form.getByRole("button", { name: "新增路由" }));
  await user.selectOptions(form.getByLabelText("服务商连接"), "viz-secret:supplier https://supplier.example");
  await user.selectOptions(form.getByRole("combobox", { name: /用途/ }), "image_generation");
  await user.type(form.getByLabelText("路由 ID"), "image-route");
  await user.type(form.getByLabelText("模型 ID"), "image-model");
  const modalities = form.getByRole("textbox", { name: /模态（逗号分隔）/ });
  await user.clear(modalities);
  await user.type(modalities, "raster_illustration");
  await user.type(form.getByLabelText("操作原因"), "配置图片生成测试路由");
  await user.click(form.getByRole("button", { name: "保存路由" }));
  expect(saveVisualizationProviderRoute).toHaveBeenCalledWith(expect.objectContaining({
    expectedRevision: 0,
    route: expect.objectContaining({
      enabled: false, endpoint: "https://supplier.example/v1/images/generations",
      secretRef: "viz-secret:supplier", operations: ["image_generation", "validation"], modalities: ["raster_illustration"]
    })
  }));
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
