import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button, Field, Input, Select, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { AdminApiError, type AdminApiClient } from "./api";
import type { ProviderConfiguration, ProviderConnection, ProviderMutation } from "./types";
import { VisualizationRoutesView } from "./VisualizationRoutesView";
import { ConnectionOptions, connectionValue, ProviderReason, providerError } from "./providerForms";

const retrievalReference = "retrieval:semantic-scholar";

export function ProviderConnectionsView({ api, mode, writable, refreshKey }: {
  api: AdminApiClient;
  mode: "models" | "retrieval";
  writable: boolean;
  refreshKey: number;
}) {
  const [configuration, setConfiguration] = useState<ProviderConfiguration>();
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<ProviderConnection>();
  const [chatAction, setChatAction] = useState<{
    model: ProviderConfiguration["chatModels"][number];
    action: "chat_test" | "chat_enable" | "chat_disable" | "chat_delete" | "chat_reasoning_set";
  }>();
  const pending = useRef<{ details: ProviderMutation; reason: string; key: string }>();
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await api.providerConfiguration(signal);
      if (!signal?.aborted) {
        setConfiguration(data);
        setLoadError("");
      }
    } catch (error) {
      if (!signal?.aborted) setLoadError(providerError(error));
    }
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshKey]);

  async function submit(
    event: FormEvent<HTMLFormElement>,
    mutation: (data: FormData, submitter: string) => ProviderMutation | undefined,
    finish?: () => void
  ) {
    event.preventDefault();
    if (!writable || busy) return;
    const form = event.currentTarget;
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const data = new FormData(form);
    const details = mutation(data, button?.value ?? "");
    if (!details) return;
    const reason = String(data.get("reason") ?? "").trim();
    if (reason.length < 8 || reason.length > 1000) {
      setNotice({ error: true, text: "原因须为 8–1,000 字符。" });
      return;
    }
    if (!pending.current || pending.current.reason !== reason || JSON.stringify(pending.current.details) !== JSON.stringify(details)) {
      pending.current = { details, reason, key: "provider-config:" + crypto.randomUUID() };
    }

    setBusy(true);
    setNotice(undefined);
    try {
      const result = await api.mutateProvider({ ...details, reason, idempotencyKey: pending.current.key });
      pending.current = undefined;
      form.reset();
      finish?.();
      if (typeof result.passed === "boolean") {
        setNotice(result.passed ? { text: "测试通过，可以启用模型。" } : {
          error: true, text: "测试未通过。请检查密钥、模型 ID，以及输入 token 计数、普通响应和流式用量。"
        });
      } else {
        setNotice({ text: "已保存。" });
      }
      await load();
    } catch (error) {
      if (error instanceof AdminApiError && error.status < 500) {
        pending.current = undefined;
        if (error.code === "provider_revision_conflict") {
          finish?.();
          await load();
        }
      }
      setNotice({ error: true, text: providerError(error) });
    } finally {
      setBusy(false);
    }
  }

  if (loadError && !configuration) return <p role="alert">{loadError}</p>;
  if (!configuration) return <Spinner size="small" label="正在读取服务接入配置" />;
  const { available, connections, chatModels, retrieval } = configuration;
  const disabled = !writable || busy;
  const feedback = <>
    {loadError && <p role="alert">{loadError}</p>}
    {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
  </>;

  function credentialForm(reference: string, revision: number, configured: boolean) {
    const minimum = reference === retrievalReference ? 8 : 1;
    return <form className="admin-form admin-form-horizontal admin-form-inline-actions" key={reference + revision}
      onSubmit={(event) => void submit(event, (data, action) => ({
        action: "credential_set", reference, expectedRevision: revision,
        apiKey: action === "delete" ? null : String(data.get("apiKey") ?? "").trim()
      }), () => setTarget(undefined))}>
      <Field label="新 API Key" hint={"输入 " + minimum + "–4,096 字符"} required>
        <Input aria-label="新 API Key" type="password" name="apiKey" autoComplete="off" maxLength={4096} minLength={minimum} required disabled={disabled} />
      </Field>
      <ProviderReason disabled={disabled} />
      <div className="admin-form-actions">
        <Button type="submit" appearance="primary" disabled={disabled}>保存 API Key</Button>
        {configured && <Button type="submit" value="delete" formNoValidate disabled={disabled}>移除 API Key</Button>}
        {mode === "models" && <Button disabled={busy} onClick={() => { pending.current = undefined; setTarget(undefined); }}>取消</Button>}
      </div>
    </form>;
  }

  if (mode === "retrieval") return <section className="admin-section">
    <h2>Semantic Scholar API Key</h2>
    {feedback}
    {available ? <>
      <p>{retrieval.configured ? "已配置。移除后将使用无密钥请求。" : "当前使用无密钥请求。"}</p>
      {credentialForm(retrievalReference, retrieval.revision, retrieval.configured)}
    </> : <p>服务器尚未启用后台密钥管理。</p>}
  </section>;

  return <div className="admin-view">
    {feedback}
    <section className="admin-section">
      <h2>服务商连接</h2>
      {!available ? <p>服务器尚未启用后台密钥管理。</p> : <>
        {connections.length > 0 && <div className="admin-table-wrap"><Table size="small">
          <TableHeader><TableRow>
          <TableHeaderCell>名称</TableHeaderCell><TableHeaderCell>用途</TableHeaderCell><TableHeaderCell>API 基础地址</TableHeaderCell>
            <TableHeaderCell>密钥</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>{connections.map((item) => <TableRow key={connectionValue(item)}>
            <TableCell>{item.name}</TableCell><TableCell>{item.purpose === "image" ? "图片生成" : "对话与结构化生成"}</TableCell><TableCell>{item.baseUrl}</TableCell>
            <TableCell>{item.configured ? "已配置" : "未配置"}</TableCell>
            <TableCell><Button appearance="subtle" disabled={disabled} onClick={() => setTarget(item)}>
              管理密钥
            </Button></TableCell>
          </TableRow>)}</TableBody>
        </Table></div>}
        {target && <>
          <h3>{target.name} 的 API Key</h3>
          <p>保存或移除后，使用这把密钥的所有模型和路由会在下一次请求时生效。</p>
          {credentialForm(target.reference, target.revision, target.configured)}
        </>}
        {(["llm", "image"] as const).map((purpose) => <div key={purpose}>
        <h3>{purpose === "llm" ? "新增对话与结构化生成连接" : "新增图片生成连接"}</h3>
        <form className="admin-form admin-form-horizontal admin-form-inline-actions" onSubmit={(event) => void submit(event, (data) => ({
          action: "connection_create", name: String(data.get("name")).trim(),
          baseUrl: String(data.get("baseUrl")).trim(), apiKey: String(data.get("apiKey")).trim(), purpose
        }))}>
          <Field label="连接名称" required><Input aria-label="连接名称" name="name" required maxLength={120} disabled={disabled} /></Field>
          <Field label="API 基础地址" hint="公网 HTTPS 地址，包含服务商要求的版本路径" required>
            <Input type="url" aria-label="API 基础地址" name="baseUrl" required maxLength={2048} disabled={disabled} />
          </Field>
          <Field label="API Key" required>
            <Input aria-label="API Key" name="apiKey" type="password" autoComplete="off" maxLength={4096} required disabled={disabled} />
          </Field>
          <ProviderReason disabled={disabled} />
          <Button type="submit" appearance="primary" disabled={disabled}>{purpose === "llm" ? "保存对话连接" : "保存图片连接"}</Button>
        </form>
        </div>)}
      </>}
    </section>

    {available && <section className="admin-section">
      <h2>云端对话模型</h2>
      {chatModels.length === 0 && <p>尚未配置模型。</p>}
      {chatModels.length > 0 && <div className="admin-table-wrap"><Table size="small">
        <TableHeader><TableRow>
          <TableHeaderCell>模型</TableHeaderCell><TableHeaderCell>连接</TableHeaderCell>
          <TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>推理强度</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell>
        </TableRow></TableHeader>
        <TableBody>{chatModels.map((model) => <TableRow key={model.id}>
          <TableCell>{model.model}</TableCell>
          <TableCell>{connections.find((item) => connectionValue(item) === connectionValue(model))?.name ?? "—"}</TableCell>
          <TableCell>{model.enabled ? "当前使用" : "停用"} · {model.tested ? "已通过测试" : "待测试"}</TableCell>
          <TableCell><Select aria-label={`${model.model} 推理强度`} value={model.reasoningEffort} disabled={disabled}
            onChange={(event) => {
              const reasoningEffort = event.currentTarget.value as "low" | "medium" | "high";
              if (reasoningEffort !== model.reasoningEffort) setChatAction({ model: { ...model, reasoningEffort }, action: "chat_reasoning_set" });
            }}>
            <option value="low">low</option><option value="medium">medium</option><option value="high">high</option>
          </Select></TableCell>
          <TableCell><div className="admin-row-actions">
            <Button appearance="subtle" disabled={disabled} onClick={() => setChatAction({ model, action: "chat_test" })}>测试</Button>
            <Button appearance="subtle" disabled={disabled || (!model.enabled && !model.tested)}
              onClick={() => setChatAction({ model, action: model.enabled ? "chat_disable" : "chat_enable" })}>
              {model.enabled ? "停用" : "设为当前模型"}
            </Button>
            <Button appearance="subtle" disabled={disabled || model.enabled} onClick={() => setChatAction({ model, action: "chat_delete" })}>删除</Button>
          </div></TableCell>
        </TableRow>)}</TableBody>
      </Table></div>}
      {chatAction && <form className="admin-form" key={chatAction.model.id + chatAction.action}
        onSubmit={(event) => void submit(event, () => chatAction.action === "chat_reasoning_set"
          ? { action: chatAction.action, id: chatAction.model.id, expectedRevision: chatAction.model.revision, reasoningEffort: chatAction.model.reasoningEffort }
          : { action: chatAction.action, id: chatAction.model.id, expectedRevision: chatAction.model.revision }, () => setChatAction(undefined))}>
        <p>{chatAction.action === "chat_test" ? "测试会发送真实的供应商请求，可能产生费用。" : chatAction.action === "chat_delete" ? "确认删除此模型。" : chatAction.action === "chat_reasoning_set" ? `确认将此模型推理强度设为 ${chatAction.model.reasoningEffort}。` : "确认更改云端对话使用的模型。"}</p>
        <ProviderReason disabled={disabled} />
        <div className="admin-form-actions">
          <Button type="submit" appearance="primary" disabled={disabled}>{chatAction.action === "chat_test" ? "运行测试" : chatAction.action === "chat_delete" ? "确认删除" : chatAction.action === "chat_reasoning_set" ? "保存推理强度" : "确认切换"}</Button>
          <Button disabled={busy} onClick={() => { pending.current = undefined; setChatAction(undefined); }}>取消</Button>
        </div>
      </form>}
      <h3>新增对话模型</h3>
      <form className="admin-form admin-form-horizontal" onSubmit={(event) => void submit(event, (data) => {
        const connection = connections.find((item) => item.purpose === "llm" && connectionValue(item) === data.get("connection"));
        return connection && { action: "chat_create", reference: connection.reference, origin: connection.origin,
          model: String(data.get("model")).trim(), reasoningEffort: "high" as const };
      })}>
        <Field label="服务商连接" required><Select aria-label="服务商连接" name="connection" required disabled={disabled}>
          <ConnectionOptions connections={connections.filter((item) => item.purpose === "llm")} />
        </Select></Field>
        <Field label="模型 ID" required><Input aria-label="模型 ID" name="model" maxLength={200} required disabled={disabled} /></Field>
        <ProviderReason disabled={disabled} />
        <Button type="submit" appearance="primary" disabled={disabled}>保存候选模型</Button>
      </form>
    </section>}
    <VisualizationRoutesView api={api} connections={connections} managed={available} writable={writable} refreshKey={refreshKey} />
  </div>;
}
