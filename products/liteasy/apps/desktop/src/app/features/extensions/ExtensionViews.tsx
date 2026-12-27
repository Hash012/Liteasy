import { OperationFailureNotice, operationFailureSummary } from "../local-diagnostics/OperationFailureNotice";
import { redactDiagnostic } from "../context/objectContext";
import { ActionButton as Button, DisclosureSection, OptionPicker } from "../../shared/ui/productPrimitives";
import { useEffect, useRef, useState } from "react";
import { WorkbenchPageHeader, WorkbenchEmptyState } from "../workbench/WorkbenchPage";
import { Input, Spinner, Menu, MenuTrigger, MenuPopover, MenuList, MenuItem } from "@fluentui/react-components";
import { AddRegular, ArrowDownloadRegular, ArrowUploadRegular, PuzzlePieceRegular } from "@fluentui/react-icons";
import { useExtensionWorkbench } from "./extensionWorkbenchContext";
import { validateExtensionPackage, type ValidatedExtension } from "./extensionPackage";
import type { ExtensionInstallation } from "./extensionPackageStore";
import { paperLensPackage } from "./paperLensPackage";
import { ComponentTreeView } from "../visual-blocks/ComponentTreeView";
import { validateComponentTree } from "../visual-blocks/blockRegistry";
import { VisualBlockBase } from "../visual-blocks/VisualBlockBase";
import { type JsonObject } from "./extensionSchema";
import "./extensionWorkbench.css";

export function downloadExtensionJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExtensionLibrary() {
  const host = useExtensionWorkbench();
  const [items, setItems] = useState<Array<{ state: ExtensionInstallation; pkg?: ValidatedExtension; error?: string }>>([]);
  const [versions, setVersions] = useState<Record<string, string[]>>({});
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const load = async () => {
    if (!host) return;
    const current = ++generation.current;
    setLoading(true); setLoadError("");
    try {
    const states = await host.packages.store.list();
    const results = await Promise.all(states.map(async (state) => { try { return { state, pkg: await host.packages.store.get(state.id, state.version) }; } catch (e) { return { state, error: String(e) }; } }));
    const versions = Object.fromEntries(await Promise.all(states.map(async (state) => [state.id, await host.packages.store.versions(state.id)])));
    if (current === generation.current) { setItems(results); setVersions(versions); }
    } catch (error) { if (current === generation.current) setLoadError(error instanceof Error ? error.message : String(error)); }
    finally { if (current === generation.current) setLoading(false); }
  };
  useEffect(() => { setItems([]); setVersions({}); }, [host?.packages.store]);
  useEffect(() => { void load(); return () => { generation.current++; }; }, [host?.packages.store, host?.packages.snapshot]);
  if (!host) return <p role="status">正在加载扩展…</p>;
  async function run(action: () => Promise<unknown>) { setBusy(true); setMessage(""); setActionError(""); try { await action(); await load(); } catch (error) { setActionError(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); } }
  const filtered = items.filter((item) => [item.pkg?.manifest.name, item.state.id, ...item.pkg?.manifest.contributes.views.map((view) => view.title) ?? [], ...item.pkg?.manifest.contributes.commands.map((command) => command.title) ?? []].join(" ").toLowerCase().includes(query.toLowerCase()));
  return <section className="extension-page" aria-label="扩展" aria-busy={loading}>
    <WorkbenchPageHeader title="扩展" description="把常用的阅读与研究步骤保存下来，下次继续使用。" actions={<><Button appearance="subtle" icon={<AddRegular />} onClick={host.openStudio}>制作扩展</Button><Button appearance="subtle" onClick={host.openRuns}>运行记录</Button></>} />
    <div className="extension-toolbar"><Input aria-label="搜索扩展" placeholder="搜索扩展、页面或命令" value={query} onChange={(_, data) => setQuery(data.value)} /><Button icon={<ArrowUploadRegular />} disabled={busy} onClick={() => file.current?.click()}>导入本地包</Button><Button disabled={busy} onClick={() => void run(async () => { const previous = items.find((item) => item.state.id === "plugin.paper-lens"); await host.packages.store.install(await paperLensPackage(), previous?.state.revision ?? null, []); })}>添加论文比较板</Button></div>
    <input hidden ref={file} type="file" accept=".json" onChange={(event) => { const selected = event.target.files?.[0]; event.target.value = ""; if (selected) void run(async () => {
      if (selected.size > 24 * 1024 * 1024) throw new Error("包文件超过 24 MB。");
      const pkg = await validateExtensionPackage(JSON.parse(await selected.text()));
      const previous = (await host.packages.store.list()).find((item) => item.id === pkg.manifest.id);
      await host.packages.store.install(pkg.bundle, previous?.revision ?? null, []);
      setMessage("已导入。检查能力说明后启用。");
    }); }} />
    {message ? <p role="status">{message}</p> : null}
    <OperationFailureNotice error={actionError || host.error} fallback="扩展操作未完成，请重试或恢复到先前版本。" />
    <div className="extension-library-grid">{filtered.map(({ state, pkg, error }) => <article className="extension-library-card" key={state.id}>
      <h2>{pkg?.manifest.name ?? "不可用扩展"}</h2><p>{state.enabled ? "已启用" : "已停用"}</p>
      {pkg?.manifest.permissions.length ? <DisclosureSection key={`${state.id}:${state.enabled}`} defaultOpen={!state.enabled} title="请求的能力"><ul>{pkg.manifest.permissions.map((permission, i) => <li key={i}>{permission.capability} · {permission.scopeRef}</li>)}</ul><p>实际执行时还需绑定本轮资料、保存位置和模型连接。</p></DisclosureSection> : <p>声明式组件与本地组合。</p>}
      <OperationFailureNotice error={error} fallback="扩展内容暂时无法使用，可重新打开或切换版本。" />
      <div className="extension-toolbar"><Button disabled={busy || !!error} onClick={() => void run(() => host.packages.store.enable(state.id, !state.enabled, state.revision))}>{state.enabled ? "停用" : "启用"}</Button>
        {state.enabled && pkg?.manifest.contributes.views[0] ? <Button onClick={() => void run(() => host.openView(state.id, pkg.manifest.contributes.views[0].id))}>{pkg.manifest.contributes.views[0].title}</Button> : null}
      </div>
      <DisclosureSection title="管理与版本"><p>版本 {state.version}</p><Button disabled={!pkg} icon={<ArrowDownloadRegular />} onClick={() => pkg && downloadExtensionJson(`${state.id}-${state.version}.liteasy-extension.json`, pkg.bundle)}>导出</Button><Button disabled={busy} onClick={() => { if (window.confirm("卸载此扩展？已创建的笔记、白板和版本记录仍保留。")) void run(() => host.packages.store.uninstall(state.id, state.revision)); }}>卸载</Button>
        {host.studio ? <Button disabled={busy || !!error} onClick={() => void run(async () => { const draft = await host.studio!.drafts.fork(host.packages.store, state.id, state.version); setMessage(`已创建“${draft.title}”，可在制作工作台选择并修改；当前版本仍可使用。`); host.openStudio(); })}>创建修复草稿</Button> : null}
        <p>修复草稿会使用新版本号；旧版保留，可随时切回。切换版本后请核对并启用。</p>
        {(versions[state.id]?.length ?? 0) > 1 ? <OptionPicker aria-label={`切换 ${pkg?.manifest.name ?? "不可用扩展"} 的版本`} value={state.version} disabled={busy} onValueChange={(value) => void run(() => host.packages.store.rollback(state.id, value, state.revision))} options={versions[state.id].map(version => ({ value: version, label: version }))} /> : null}
      </DisclosureSection>
      {state.enabled && pkg && (pkg.manifest.contributes.views.length > 1 || pkg.manifest.contributes.commands.length) ? <Menu><MenuTrigger disableButtonEnhancement><Button size="small">更多扩展入口</Button></MenuTrigger><MenuPopover><MenuList>{pkg.manifest.contributes.views.slice(1).map(view => <MenuItem key={view.id} onClick={() => void run(() => host.openView(state.id, view.id))}>{view.title}</MenuItem>)}{pkg.manifest.contributes.commands.map(command => <MenuItem key={command.id} onClick={() => void run(() => host.invoke(state.id, command.id))}>{command.title}</MenuItem>)}</MenuList></MenuPopover></Menu> : null}
    </article>)}</div>
    {loading ? <Spinner label="正在加载扩展" /> : loadError ? <WorkbenchEmptyState error icon={<PuzzlePieceRegular />} title="扩展列表未能载入" description={operationFailureSummary(loadError, "请重试读取扩展列表。")} actions={<><Button onClick={() => void load()}>重试</Button><DisclosureSection title="技术详情"><pre>{redactDiagnostic(loadError)}</pre></DisclosureSection></>} /> : !items.length ? <WorkbenchEmptyState icon={<PuzzlePieceRegular />} title="还没有添加扩展" description="导入自己的扩展，或添加内置的论文比较板，了解如何组织资料与研究成果。" actions={<Button appearance="primary" icon={<ArrowUploadRegular />} onClick={() => file.current?.click()}>导入扩展</Button>} /> : !filtered.length ? <WorkbenchEmptyState icon={<PuzzlePieceRegular />} title="没有匹配的扩展" description="" actions={<Button onClick={() => setQuery("")}>清除筛选</Button>} /> : null}
    <DisclosureSection title="恢复与数据"><p>停用或卸载保留已创建的笔记、白板、配置和版本记录。</p><Button disabled={busy} onClick={() => void run(() => host.packages.store.disableAll())}>停用所有第三方扩展</Button></DisclosureSection>
  </section>;
}

export function ExtensionViewHost({ dockId, onManage }: { dockId: string; onManage?: () => void }) {
  const host = useExtensionWorkbench();
  const instance = host?.views.find((view) => view.dockId === dockId);
  const pkg = host?.packages.snapshot.packages.find((item) => item.manifest.id === instance?.extensionId);
  const definition = pkg?.manifest.contributes.views.find((view) => view.id === instance?.viewId);
  const [settings, setSettings] = useState<JsonObject>({});
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState<"copying" | "copied" | "failed">();
  const scroll = useRef<HTMLElement>(null);
  useEffect(() => {
    let alive = true; setError(""); setSettings({});
    const load = () => { if (host && pkg) void Promise.all(pkg.manifest.contributes.settings.map(async (group) => [group.id, (await host.workspace.readConfiguration(pkg.manifest.id, group.id, pkg.settings[group.id])).effective] as const)).then((groups) => { if (alive) setSettings(Object.fromEntries(groups)); }).catch((e) => { if (alive) setError(String(e)); }); };
    load(); const dispose = host?.workspace.subscribeConfiguration(load);
    return () => { alive = false; dispose?.(); };
  }, [host?.workspace, pkg]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = Number(instance?.hostState?.scrollTop) || 0; }, [instance?.dockId]);
  const recovery = <div className="extension-toolbar">
    {onManage ? <Button appearance="primary" onClick={onManage}>管理扩展</Button> : null}
    {instance ? <Button onClick={() => downloadExtensionJson("page-state.json", instance)}>导出页面记录</Button> : null}
  </div>;
  if (!host || !instance || !pkg || !definition) return <section className="extension-page" aria-label={instance?.title ?? "扩展页面"}>
    <h1>{instance?.title ?? "扩展页面"}</h1>
    <p>此页面所属扩展尚未启用或已卸载，原记录仍保留。</p>
    {recovery}
  </section>;
  let tree;
  try { tree = validateComponentTree(JSON.parse(pkg.bundle.files[definition.entry.path])); } catch (e) {
    return <section className="extension-page" aria-label={instance.title}>
      <h1>{instance.title}</h1>
      <OperationFailureNotice error={e} fallback="扩展页面内容无法读取，可重新导入或切换版本。" />
      {recovery}
    </section>;
  }
  const copyLink = async () => {
    if (copyStatus === "copying") return;
    setCopyStatus("copying");
    try {
      await navigator.clipboard.writeText(`liteasy://extensions/${instance.extensionId}/views/${instance.viewId}?instance=${instance.instanceId}`);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  };
  const saveState = async () => {
    try {
      const current = await host.workspace.getView(dockId);
      if (!current) return;
      const hostState = { scrollTop: Math.round(scroll.current?.scrollTop ?? 0) };
      if (current.hostState?.scrollTop === hostState.scrollTop) return;
      const { revision, updatedAt: _updatedAt, ...value } = current;
      await host.workspace.saveView({ ...value, hostState }, revision); await host.refreshViews();
    } catch (e) { setError(String(e)); }
  };
  return <section className="extension-page" ref={scroll} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) void saveState(); }}>
    <header><div><h1>{definition.title}</h1><small>来自 {pkg.manifest.name}</small></div><Button disabled={copyStatus === "copying"} onClick={() => void copyLink()}>复制页面链接</Button></header>
    {copyStatus === "copied" ? <p role="status">页面链接已复制。</p> : null}
    {copyStatus === "failed" ? <p role="alert">未能复制页面链接，请检查剪贴板权限后重试。</p> : null}
    <OperationFailureNotice error={error} fallback="扩展内容暂时无法使用，可重新打开或切换版本。" />
    <VisualBlockBase identity={dockId} fallback="页面内容暂不可用，可从扩展重新打开。"><ComponentTreeView tree={tree} data={{ ...instance.args, settings, state: instance.state }} openPath={host.openLink} /></VisualBlockBase>
    {pkg.manifest.contributes.commands.length ? <Menu><MenuTrigger disableButtonEnhancement><Button>扩展命令</Button></MenuTrigger><MenuPopover><MenuList>{pkg.manifest.contributes.commands.map((command) => <MenuItem key={command.id} onClick={() => void host.invoke(pkg.manifest.id, command.id).catch((e) => setError(String(e)))}>{command.title}</MenuItem>)}</MenuList></MenuPopover></Menu> : null}
  </section>;
}
