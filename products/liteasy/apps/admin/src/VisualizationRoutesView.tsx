import { diagramNames } from "./visualizationLabels";
import { useEffect, useState, type FormEvent } from "react";
import {
  Button, Field, Input, Select, Switch, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import type { AdminApiClient } from "./api";
import type { ProviderConnection, VisualizationModality, VisualizationProviderRoute, VisualizationProviderRouteMutation } from "./types";
import { ConnectionOptions, connectionValue, ProviderReason, providerError } from "./providerForms";

function emptyRoute(): VisualizationProviderRouteMutation {
  return {
    circuitFailures: 0, circuitOpenUntil: null, circuitState: "closed",
    dataClasses: ["paper"], enabled: false, endpoint: "", maxConcurrency: 1,
    modalities: ["semantic_graph"], model: "", operations: ["structured_generation", "validation"],
    priority: 100, providerId: "openai-compatible", region: "global", revision: 1,
    routeId: "", secretRef: "", timeoutMs: 120000
  };
}

function routeMutation({ updatedAt: _updatedAt, updatedBy: _updatedBy, ...route }: VisualizationProviderRoute) {
  return route;
}

function originOf(endpoint: string) {
  try { return new URL(endpoint).origin; } catch { return ""; }
}

export function VisualizationRoutesView({ api, connections, managed, writable, refreshKey }: {
  api: AdminApiClient;
  connections: ProviderConnection[];
  managed: boolean;
  writable: boolean;
  refreshKey: number;
}) {
  const [routes, setRoutes] = useState<VisualizationProviderRoute[]>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [draft, setDraft] = useState<{ route: VisualizationProviderRouteMutation; revision: number }>();
  const [probe, setProbe] = useState<VisualizationProviderRoute>();
  const [remove, setRemove] = useState<{ route: VisualizationProviderRoute; key: string; reason?: string }>();
  const [operation, setOperation] = useState("structured_generation");

  useEffect(() => {
    let active = true;
    void api.listVisualizationProviderRoutes().then(({ routes }) => {
      if (active) setRoutes(routes);
    }).catch((error) => { if (active) setStatus({ text: providerError(error), error: true }); });
    return () => { active = false; };
  }, [api, refreshKey]);

  async function run(task: () => Promise<string | { text: string; error?: boolean }>) {
    if (busy || !writable) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const result = await task();
      setStatus(typeof result === "string" ? { text: result } : result);
    } catch (error) {
      setStatus({ text: providerError(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function save(route: VisualizationProviderRouteMutation, expectedRevision: number, reason: string) {
    const result = await api.saveVisualizationProviderRoute({ expectedRevision, reason, route });
    setRoutes((current) => {
      const items = current ?? [];
      if (!items.some((item) => item.routeId === route.routeId)) return [...items, result.route];
      return items.map((item) => item.routeId === route.routeId ? result.route : item);
    });
    setDraft(undefined);
    return "路由已保存。";
  }

  function submitRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const list = (key: string) => value(key).split(",").map((item) => item.trim()).filter(Boolean);
    const operation = value("operation");
    const operations: VisualizationProviderRouteMutation["operations"] = operation === "image_generation"
      ? ["image_generation", "validation"]
      : operation === "validation" ? ["validation"] : ["structured_generation", "validation"];
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(value("routeId"))) {
      setStatus({ text: "路由 ID 只能使用英文字母、数字、点、下划线、冒号和短横线。", error: true });
      return;
    }
    if (operation !== "image_generation" && /^(?:[^/]+\/)?gpt-image(?:-|$)/i.test(value("model"))) {
      setStatus({ text: "该模型用于图片生成，请切换用途并选择图片生成连接。", error: true });
      return;
    }
    const purpose = operation === "image_generation" ? "image" : "llm";
    const connection = connections.find((item) => item.purpose === purpose && connectionValue(item) === value("connection"));
    if (managed && !connection) return;
    const suffix = operation === "image_generation" ? "/images/generations" : "/responses";
    if (operation !== "image_generation" && !data.has("modalities")) {
      setStatus({ text: "请至少选择一种图形能力。", error: true });
      return;
    }
    const route: VisualizationProviderRouteMutation = {
      ...draft.route,
      endpoint: value("endpoint") || (connection ? connection.baseUrl + suffix : ""),
      secretRef: connection?.reference ?? value("secretRef"),
      routeId: draft.revision ? draft.route.routeId : value("routeId"),
      providerId: value("providerId"),
      model: value("model"),
      operations,
      modalities: operation === "image_generation" ? ["raster_illustration"] : data.getAll("modalities") as VisualizationModality[],
      dataClasses: list("dataClasses"),
      region: value("region"),
      priority: Number(value("priority")),
      maxConcurrency: Number(value("maxConcurrency")),
      timeoutMs: Number(value("timeoutMs"))
    };
    void run(() => save(route, draft.revision, value("reason")));
  }

  function submitProbe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!probe) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    void run(async () => {
      const result = await api.testVisualizationProviderRoute({ routeId: probe.routeId, expectedRevision: probe.revision, reason });
      setProbe(undefined);
      const checks = result.probe?.checks;
      if (checks?.length) {
        return {
          text: checks.map(({ modality, passed, code }) =>
            `${modality} ${passed ? "生成契约通过" : `失败（${code ?? "未知原因"}）`}`).join("。"),
          error: checks.some(({ passed }) => !passed)
        };
      }
      return probe.operations.includes("image_generation") ? "图片生成接口测试通过。" : "结构化接口连通性测试通过。";
    });
  }

  const disabled = busy || !writable;
  const hasLanguage = connections.some((item) => item.configured && item.purpose === "llm");
  const hasImage = connections.some((item) => item.configured && item.purpose === "image");
  const selectedConnection = draft && connections.find((item) => item.reference === draft.route.secretRef &&
    item.origin === originOf(draft.route.endpoint));
  return <section className="admin-section">
    <h2>可视化模型路由</h2>
    {status && <p role={status.error ? "alert" : "status"}>{status.text}</p>}
    {routes?.length === 0 && <p>尚未配置路由。</p>}
    {!!routes?.length && <div className="admin-table-wrap"><Table size="small">
      <TableHeader><TableRow>
        <TableHeaderCell>路由</TableHeaderCell><TableHeaderCell>用途</TableHeaderCell>
        <TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell>
      </TableRow></TableHeader>
      <TableBody>{routes.map((route) => <TableRow key={route.routeId}>
        <TableCell>{route.routeId}</TableCell>
        <TableCell>{route.operations.includes("image_generation") ? "图片生成" : "结构化生成"}</TableCell>
        <TableCell><Switch aria-label={route.routeId + " 路由状态"} checked={route.enabled} disabled={disabled}
          label={route.enabled ? "启用" : "停用"} onChange={(_, data) => void run(() =>
            save({ ...routeMutation(route), enabled: data.checked }, route.revision,
              data.checked ? "管理员启用已测试的可视化路由" : "管理员停用可视化路由"))} />
          {managed && !connections.some((item) => item.reference === route.secretRef && item.configured &&
            item.purpose === (route.operations.includes("image_generation") ? "image" : "llm") &&
            item.origin === originOf(route.endpoint)) && <div>缺少匹配的连接或密钥</div>}
        </TableCell>
        <TableCell><div className="admin-row-actions">
          <Button appearance="subtle" disabled={disabled || (managed && route.enabled)}
            onClick={() => {
              setRemove(undefined);
              setProbe(undefined);
              setOperation(route.operations.includes("image_generation") ? "image_generation" : route.operations.includes("structured_generation") ? "structured_generation" : "validation");
              setDraft({ route: routeMutation(route), revision: route.revision });
            }}>编辑</Button>
          <Button appearance="subtle" disabled={disabled || (!managed && !route.enabled)}
            aria-label={"测试 " + route.routeId} onClick={() => { setRemove(undefined); setDraft(undefined); setProbe(route); }}>测试</Button>
          <Button appearance="subtle" disabled={disabled || route.enabled} aria-label={"删除 " + route.routeId}
            onClick={() => { setDraft(undefined); setProbe(undefined); setRemove({ route, key: crypto.randomUUID() }); }}>删除</Button>
        </div></TableCell>
      </TableRow>)}</TableBody>
    </Table></div>}
    <Button disabled={disabled || (managed && !hasLanguage && !hasImage)} onClick={() => {
      setProbe(undefined);
      setRemove(undefined);
      setOperation(managed && !hasLanguage && hasImage ? "image_generation" : "structured_generation");
      setDraft({ route: emptyRoute(), revision: 0 });
    }}>新增路由</Button>
    {managed && !hasLanguage && <p>请先保存对话与结构化生成连接，用于生成图形结构和科学示意图的绘图方案。</p>}
    {managed && !hasImage && <p>科学示意图还需要单独保存图片生成连接。</p>}
    {managed && <p>保存并测试路由后再启用。修改已启用的路由前请先停用。</p>}
    {remove && <form className="admin-form" onSubmit={(event) => {
      event.preventDefault();
      const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
      const key = remove.reason === undefined || remove.reason === reason ? remove.key : crypto.randomUUID();
      setRemove({ ...remove, key, reason });
      void run(async () => {
        await api.deleteVisualizationProviderRoute({ routeId: remove.route.routeId, expectedRevision: remove.route.revision, reason, idempotencyKey: key });
        setRoutes((current) => current?.filter((item) => item.routeId !== remove.route.routeId));
        setRemove(undefined);
        return "路由已删除。";
      });
    }}>
      <p>确认删除路由 {remove.route.routeId}。</p><ProviderReason disabled={disabled} />
      <div className="admin-form-actions"><Button type="submit" appearance="primary" disabled={disabled}>确认删除</Button>
        <Button disabled={busy} onClick={() => setRemove(undefined)}>取消</Button></div>
    </form>}
    {probe && <form className="admin-form" onSubmit={submitProbe} key={probe.routeId}>
      <p>测试会发送真实的供应商请求，可能产生费用。</p>
      <ProviderReason disabled={disabled} />
      <div className="admin-form-actions">
        <Button type="submit" appearance="primary" disabled={disabled}>运行路由测试</Button>
        <Button disabled={busy} onClick={() => setProbe(undefined)}>取消</Button>
      </div>
    </form>}
    {draft && <form className="admin-form admin-form-horizontal" key={draft.route.routeId} onSubmit={submitRoute}>
      <Field label="路由 ID" required hint="1–120 个字符，可用英文字母、数字、点、下划线、冒号和短横线，如 image-4。">
        <Input aria-label="路由 ID" name="routeId" defaultValue={draft.route.routeId} readOnly={draft.revision > 0}
          pattern={"[A-Za-z0-9._:\\-]+"} title="请使用英文字母、数字、点、下划线、冒号和短横线" maxLength={120} required disabled={disabled} />
      </Field>
      <Field label="接口协议" required><Select name="providerId" defaultValue={draft.route.providerId} disabled={disabled}>
        <option value="openai">OpenAI</option><option value="openai-compatible">OpenAI 兼容接口</option>
      </Select></Field>
      <Field label="用途" required><Select name="operation" value={operation}
        onChange={(event) => setOperation(event.currentTarget.value)}
        disabled={disabled}>
        <option value="structured_generation">结构化生成</option>
        <option value="image_generation">图片生成</option>
        <option value="validation">仅验证接口</option>
      </Select></Field>
      {managed ? <Field label="服务商连接" required>
        <Select key={operation} aria-label="服务商连接" name="connection" defaultValue={selectedConnection && selectedConnection.purpose === (operation === "image_generation" ? "image" : "llm") ? connectionValue(selectedConnection) : ""} required disabled={disabled}>
          <ConnectionOptions connections={connections.filter((item) => item.purpose === (operation === "image_generation" ? "image" : "llm"))} />
        </Select>
      </Field> : <Field label="密钥引用" required>
        <Input aria-label="密钥引用" name="secretRef" defaultValue={draft.route.secretRef} required disabled={disabled} />
      </Field>}
      <Field label="完整接口地址" required={!managed} hint={managed ? "留空时按连接地址和用途生成。手动填写时必须与连接同源。" : undefined}>
        <Input type="url" aria-label="完整接口地址" name="endpoint" key={operation} defaultValue={draft.route.operations.includes("image_generation") === (operation === "image_generation") ? draft.route.endpoint : ""} maxLength={2048} required={!managed} disabled={disabled} />
      </Field>
      <Field label="模型 ID" required><Input aria-label="模型 ID" name="model" defaultValue={draft.route.model} maxLength={160} required disabled={disabled} /></Field>
      {operation === "image_generation" ? <p>科学示意图 · 图片生成。还需在结构化路由中勾选科学示意图以生成绘图方案。</p> :
        <fieldset disabled={disabled}><legend>图形能力</legend>
          {Object.entries(diagramNames).map(([id, label]) => <label key={id} style={{ display: "block" }}>
            <input type="checkbox" name="modalities" value={id} defaultChecked={draft.route.modalities.includes(id as VisualizationModality)} /> {label}
          </label>)}
        </fieldset>}
      <Field label="数据类别（逗号分隔）" required><Input name="dataClasses" defaultValue={draft.route.dataClasses.join(",")} required disabled={disabled} /></Field>
      <Field label="区域" required><Input name="region" defaultValue={draft.route.region} maxLength={80} required disabled={disabled} /></Field>
      <Field label="优先级" required><Input name="priority" type="number" min={0} max={2147483647} defaultValue={String(draft.route.priority)} required disabled={disabled} /></Field>
      <Field label="最大并发" required><Input name="maxConcurrency" type="number" min={1} max={2147483647} defaultValue={String(draft.route.maxConcurrency)} required disabled={disabled} /></Field>
      <Field label="超时（毫秒）" required><Input key={operation} name="timeoutMs" type="number" min={100} max={300000}
        defaultValue={String(draft.revision && draft.route.operations.includes("image_generation") === (operation === "image_generation") ? draft.route.timeoutMs : operation === "image_generation" ? 240000 : 120000)} required disabled={disabled} /></Field>
      <ProviderReason disabled={disabled} />
      <div className="admin-form-actions">
        <Button appearance="primary" type="submit" disabled={disabled}>保存路由</Button>
        <Button disabled={busy} onClick={() => setDraft(undefined)}>取消</Button>
      </div>
    </form>}
  </section>;
}
